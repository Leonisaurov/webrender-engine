import type { DomNode } from './nodes';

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
}

const observers = new Map<number, ObserverState>();
let nextObserverId = 1;
let deliveryQueued = false;

function scheduleDelivery(): void {
  if (deliveryQueued) return;
  deliveryQueued = true;
  Promise.resolve().then(() => {
    deliveryQueued = false;
    const pending = [...observers.entries()];
    for (const [id, observer] of pending) {
      if (observers.get(id) !== observer || observer.records.length === 0) continue;
      const records = observer.records.splice(0);
      try { observer.callback(records); } catch (error) { console.error('[aurora-dom] MutationObserver callback:', error); }
    }
    if ([...observers.values()].some(observer => observer.records.length > 0)) scheduleDelivery();
  });
}

export function createMutationObserver(
  callback: (records: MutationRecordSnapshot[]) => void,
  options: { internal?: boolean } = {},
): number {
  const id = nextObserverId++;
  observers.set(id, { callback, registrations: new Map(), records: [], internal: options.internal === true });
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
  observer.records.length = 0;
}

export function destroyMutationObserver(id: number): void {
  observers.delete(id);
}

export function takeMutationRecords(id: number): MutationRecordSnapshot[] {
  const observer = observers.get(id);
  return observer ? observer.records.splice(0) : [];
}

export function hasMutationObservers(): boolean {
  for (const observer of observers.values()) {
    if (!observer.internal && observer.registrations.size > 0) return true;
  }
  return false;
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
  }
  if ([...observers.values()].some(observer => observer.records.length > 0)) scheduleDelivery();
}
