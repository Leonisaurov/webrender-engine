import type { DomNode } from './nodes';
import { enqueuePlatformMicrotask } from '../scheduler';

export interface MutationOptions {
  childList?: boolean;
  attributes?: boolean;
  characterData?: boolean;
  subtree?: boolean;
  attributeOldValue?: boolean;
  characterDataOldValue?: boolean;
  attributeFilter?: string[];
}

export interface MutationRecordData {
  type: 'childList' | 'attributes' | 'characterData';
  target: DomNode;
  addedNodes?: DomNode[];
  removedNodes?: DomNode[];
  previousSibling?: DomNode | null;
  nextSibling?: DomNode | null;
  attributeName?: string | null;
  attributeNamespace?: string | null;
  oldValue?: string | null;
}

export interface MutationRecordSnapshot extends MutationRecordData {
  addedNodes: DomNode[];
  removedNodes: DomNode[];
  previousSibling: DomNode | null;
  nextSibling: DomNode | null;
  attributeName: string | null;
  attributeNamespace: string | null;
  oldValue: string | null;
}

interface Registration {
  target: DomNode;
  options: MutationOptions;
}

interface ObserverState {
  callback: (records: MutationRecordSnapshot[]) => void;
  registrations: Map<DomNode, Registration>;
  records: MutationRecordSnapshot[];
  internal: boolean;
  maxQueuedRecords: number;
  queueBudget?: MutationRecordQueueBudget;
  onOverflow?: () => void;
  enqueueMicrotask: (callback: () => void, onDiscard?: () => void) => void;
  deliveryQueued: boolean;
  overflowed: boolean;
}

export interface MutationRecordQueueBudget {
  readonly maxQueuedRecords: number;
  queuedRecords: number;
}

const observers = new Map<number, ObserverState>();
let nextObserverId = 1;

function scheduleDelivery(): void {
  for (const [id, observer] of observers) {
    if (observer.deliveryQueued || (observer.records.length === 0 && !observer.overflowed)) continue;
    observer.deliveryQueued = true;
    observer.enqueueMicrotask(() => {
      observer.deliveryQueued = false;
      if (observers.get(id) !== observer) return;
      const records = takeQueuedRecords(observer);
      const overflowed = observer.overflowed;
      observer.overflowed = false;
      if (records.length > 0) {
        try { observer.callback(records); } catch (error) { console.error('[aurora-dom] MutationObserver callback:', error); }
      }
      if (overflowed) {
        try { observer.onOverflow?.(); } catch (error) { console.error('[aurora-dom] MutationObserver overflow callback:', error); }
      }
      if (observer.records.length > 0 || observer.overflowed) scheduleDelivery();
    }, () => { observer.deliveryQueued = false; });
  }
}

function takeQueuedRecords(observer: ObserverState): MutationRecordSnapshot[] {
  const records = observer.records.splice(0);
  if (observer.queueBudget) {
    observer.queueBudget.queuedRecords = Math.max(0, observer.queueBudget.queuedRecords - records.length);
  }
  return records;
}

function reportOverflow(observer: ObserverState): void {
  if (!observer.overflowed) return;
  observer.overflowed = false;
  try { observer.onOverflow?.(); } catch (error) { console.error('[aurora-dom] MutationObserver overflow callback:', error); }
}

export function createMutationObserver(
  callback: (records: MutationRecordSnapshot[]) => void,
  options: {
    internal?: boolean;
    maxQueuedRecords?: number;
    queueBudget?: MutationRecordQueueBudget;
    onOverflow?: () => void;
    enqueueMicrotask?: (callback: () => void, onDiscard?: () => void) => void;
  } = {},
): number {
  const id = nextObserverId++;
  observers.set(id, {
    callback,
    registrations: new Map(),
    records: [],
    internal: options.internal === true,
    maxQueuedRecords: options.maxQueuedRecords === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(0, Math.trunc(options.maxQueuedRecords)),
    queueBudget: options.queueBudget,
    onOverflow: options.onOverflow,
    enqueueMicrotask: options.enqueueMicrotask ?? enqueuePlatformMicrotask,
    deliveryQueued: false,
    overflowed: false,
  });
  return id;
}

export function observeMutations(id: number, target: DomNode, options: MutationOptions): boolean {
  const observer = observers.get(id);
  if (!observer) return false;
  observer.registrations.set(target, { target, options: { ...options, attributeFilter: options.attributeFilter ? [...options.attributeFilter] : undefined } });
  return true;
}

export function disconnectMutationObserver(id: number): void {
  const observer = observers.get(id);
  if (!observer) return;
  observer.registrations.clear();
  takeQueuedRecords(observer);
  reportOverflow(observer);
}

export function destroyMutationObserver(id: number): void {
  const observer = observers.get(id);
  if (!observer) return;
  takeQueuedRecords(observer);
  observer.overflowed = false;
  observers.delete(id);
}

export function takeMutationRecords(id: number): MutationRecordSnapshot[] {
  const observer = observers.get(id);
  if (!observer) return [];
  const records = takeQueuedRecords(observer);
  reportOverflow(observer);
  return records;
}

export function hasMutationObservers(): boolean {
  for (const observer of observers.values()) {
    if (!observer.internal && observer.registrations.size > 0) return true;
  }
  return false;
}

/** Qualification ownership for one observer handle; not exposed to page guests. */
export function mutationObserverOwnership(id: number): { activeRegistrations: number; queuedRecords: number; deliveryQueued: boolean } {
  const observer = observers.get(id);
  return observer
    ? { activeRegistrations: observer.registrations.size, queuedRecords: observer.records.length, deliveryQueued: observer.deliveryQueued }
    : { activeRegistrations: 0, queuedRecords: 0, deliveryQueued: false };
}

function matchesTarget(registration: Registration, target: DomNode): boolean {
  return registration.target === target || (!!registration.options.subtree && registration.target.contains(target));
}

/** Queue one DOM mutation for all interested observers, coalescing by observer. */
export function queueMutationRecord(record: MutationRecordData): void {
  if (observers.size === 0) return;
  for (const observer of observers.values()) {
    const matchingOptions: MutationOptions[] = [];
    for (const registration of observer.registrations.values()) {
      if (!matchesTarget(registration, record.target)) continue;
      const options = registration.options;
      if (record.type === 'childList' && options.childList) matchingOptions.push(options);
      else if (record.type === 'attributes' && options.attributes &&
          (!options.attributeFilter || !record.attributeName || options.attributeFilter.includes(record.attributeName))) matchingOptions.push(options);
      else if (record.type === 'characterData' && options.characterData) matchingOptions.push(options);
    }
    if (matchingOptions.length === 0) continue;
    if (observer.records.length >= observer.maxQueuedRecords ||
        (observer.queueBudget && observer.queueBudget.queuedRecords >= observer.queueBudget.maxQueuedRecords)) {
      observer.overflowed = true;
      continue;
    }
    observer.records.push({
      type: record.type,
      target: record.target,
      addedNodes: record.addedNodes ? [...record.addedNodes] : [],
      removedNodes: record.removedNodes ? [...record.removedNodes] : [],
      previousSibling: record.previousSibling ?? null,
      nextSibling: record.nextSibling ?? null,
      attributeName: record.attributeName ?? null,
      attributeNamespace: record.attributeNamespace ?? null,
      oldValue: record.type === 'attributes'
        ? (matchingOptions.some(options => options.attributeOldValue) ? record.oldValue ?? null : null)
        : record.type === 'characterData'
          ? (matchingOptions.some(options => options.characterDataOldValue) ? record.oldValue ?? null : null)
          : null,
    });
    if (observer.queueBudget) observer.queueBudget.queuedRecords++;
  }
  if ([...observers.values()].some(observer => observer.records.length > 0 || observer.overflowed)) scheduleDelivery();
}
