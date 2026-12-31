import {
  ClassList, Document, DocumentFragment, DomNode, Element,
  measureUtf8BytesAtMost, prepareElementChildNodes, type ValidityStateSnapshot,
} from '../dom/nodes';
import { MAX_DOM_TRAVERSAL_NODES } from '../dom/limits';
import {
  createSelectorMatchBudget, MAX_DOM_SELECTOR_LENGTH, MAX_DOM_SELECTOR_MATCH_WORK,
  MAX_DOM_SELECTOR_RESULTS,
} from '../css/matcher';
import { InlineStyleDeclaration } from '../css/styledecl';
import { EngineEvent, EngineHashChangeEvent, EnginePopStateEvent } from '../events/events';
import { StorageArea } from '../scripting/storage';
import {
  formDataEntryByteLength,
  MAX_FORM_DATA_BYTES,
  MAX_FORM_DATA_ENTRIES,
  type FormDataEntry,
} from '../scripting/form-data';
import {
  disconnectMutationObserver,
  observeMutations,
  takeMutationRecords,
  type MutationOptions,
  type MutationRecordSnapshot,
} from '../dom/mutation';
import {testHostRegex,replaceHostRegex} from '../scripting/host-regex-profile';
import { AURORA_WEB_IDL, type WebIDLInterface } from '../scripting/web-idl';
import type { LuaValue } from './vendor/seis-tonos/luaValues';
import { ClientRectGeometry, createGeometryBudgetContext, DEFAULT_GEOMETRY_BUDGET, type ClientRect, type GeometryBudget } from '../layout/client-rects';
type DOMRectReadOnlySnapshot = ClientRect & { x?: number; y?: number; top?: number; right?: number; bottom?: number; left?: number };
import { innerTextFor } from '../layout/inner-text';
import {LuaGLContext,LuaGLResource,type LuaGLArg} from './webgl';
import {LuaGPUHandle} from './webgpu';
import { LuaCanvas2DContext, LuaCanvasGradient, LuaCanvasImageData, LuaCanvasPixelData, LuaCanvasMatrix, type LuaCanvas2DState } from './canvas2d';
import { LuaBase64LoopResult, type Base64LoopProfile } from './base64-loop';
import { LuaAudioContext,LuaAudioNode,LuaAudioParam,LuaAudioBuffer,LuaAudioCompletionEvent,type LuaAudioState } from './audio';
import { LuaMediaSource, LuaSourceBuffer, LuaSourceBufferList, LuaMediaTimeRanges, type LuaMediaStreamState } from './media-streams';
import { LuaTextTrackList, LuaTextTrack, LuaTextTrackCueList, LuaTextTrackCue, type LuaTextTrackState } from './text-tracks';
import { CANVAS_METHODS, CANVAS_PROPS } from '../graphics/lua-canvas2d-profile';
import { notifyDocumentCanvasAttribute } from '../graphics/canvas2d';

export interface LuaBindingContext {
  engine: any;
  canvas2d: LuaCanvas2DState;
  textTracks: LuaTextTrackState;
  mediaStreams: LuaMediaStreamState;
  audio: LuaAudioState;
  geometryBudget: GeometryBudget;
  windowFacade: LuaWindowFacade;
  hostToLua(value: unknown): LuaValue;
  luaToHost(value: LuaValue, type: string): unknown;
  addEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void;
  removeEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void;
  dispatchEvent(target: DomNode, event: EngineEvent): boolean;
  dispatchMediaQueryEvent(target: LuaMediaQueryListFacade, event: EngineEvent): boolean;
  setMediaQueryOnChange(target: LuaMediaQueryListFacade, callback: LuaValue | null): void;
  queueDialogCloseEvent(target: Element): void;
  dispatchWindowEvent(event: EngineEvent, targetWindow?: boolean): boolean;
  scheduleTimeout(callback: LuaValue, delay: number): number;
  scheduleInterval(callback: LuaValue, delay: number): number;
  scheduleMicrotask(callback: LuaValue): void;
  clearTimer(id: number): void;
  scheduleRaf(callback: LuaValue): number;
  cancelRaf(id: number): void;
  writeConsole(level: 'log' | 'info' | 'warn' | 'error', values: LuaValue[]): void;
  locationFacade: LuaLocationFacade;
  performanceFacade: LuaPerformanceFacade;
}

export interface LuaWindowFacade {
  readonly __auroraLuaWindow: true;
}

export interface LuaConsoleFacade {
  readonly __auroraLuaConsole: true;
}

export class LuaLocationFacade {
  readonly __auroraLuaLocation = true;
  constructor(readonly engine: any) {}
}

class LuaMediaErrorFacade {
  constructor(readonly code:number,readonly message:string) {}
}
const luaMediaErrors=new WeakMap<object,LuaMediaErrorFacade>();

export class LuaPerformanceFacade {
  constructor(readonly now: () => number) {}
}

export class LuaMediaQueryListFacade {
  readonly __auroraLuaMediaQueryList = true;
  onchange: LuaValue | null = null;

  constructor(readonly media: string, lastMatches: boolean) {
    this.lastMatches = lastMatches;
  }

  lastMatches: boolean;
}

export class LuaMediaQueryListEvent extends EngineEvent {
  constructor(readonly media: string, readonly matches: boolean) {
    super('change', { bubbles: false, cancelable: false });
  }
}

export class LuaURLFacade {
  readonly searchParams: LuaURLSearchParamsFacade;

  constructor(readonly url: URL) {
    this.searchParams = new LuaURLSearchParamsFacade(url.searchParams);
  }
}

export class LuaURLSearchParamsFacade {
  constructor(readonly params: URLSearchParams) {}
}

export const MAX_LUA_FORM_DATA_ENTRIES = MAX_FORM_DATA_ENTRIES;
export const MAX_LUA_FORM_DATA_BYTES = MAX_FORM_DATA_BYTES;
export const MAX_LUA_HOST_SEQUENCE_LENGTH = MAX_DOM_SELECTOR_RESULTS;
const MAX_LUA_DOM_TRAVERSAL_NODES = MAX_DOM_TRAVERSAL_NODES;
const MAX_LUA_HOST_STRING_BYTES = 5 * 1024 * 1024;
function boundedLuaSelector(value: unknown): string {
  const selector = String(value ?? '');
  if (selector.length > MAX_DOM_SELECTOR_LENGTH) {
    throw new Error(`Lua CSS selector exceeds the ${MAX_DOM_SELECTOR_LENGTH}-character limit`);
  }
  return selector;
}

function boundedElementChildren(node: DomNode): Element[] {
  const result: Element[] = [];
  const children = node.childNodes;
  for (let index = 0; index < children.length; index++) {
    if (index >= MAX_LUA_DOM_TRAVERSAL_NODES) {
      throw new Error(`DOM traversal exceeds the ${MAX_LUA_DOM_TRAVERSAL_NODES}-node limit`);
    }
    const child = children[index];
    if (child.nodeType !== 1) continue;
    if (result.length >= MAX_LUA_HOST_SEQUENCE_LENGTH) {
      throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
    }
    result.push(child as Element);
  }
  return result;
}

function boundedElementChild(node: DomNode, fromEnd: boolean): Element | null {
  const children = node.childNodes;
  let index = fromEnd ? children.length - 1 : 0;
  let visited = 0;
  while (index >= 0 && index < children.length) {
    if (visited >= MAX_LUA_DOM_TRAVERSAL_NODES) {
      throw new Error(`DOM traversal exceeds the ${MAX_LUA_DOM_TRAVERSAL_NODES}-node limit`);
    }
    visited++;
    const child = children[index];
    if (child.nodeType === 1) return child as Element;
    index += fromEnd ? -1 : 1;
  }
  return null;
}

function boundedSearchParamsGetAll(params: URLSearchParams, name: string): string[] {
  let count = 0;
  params.forEach((_value, key) => {
    if (key === name && ++count > MAX_LUA_HOST_SEQUENCE_LENGTH) {
      throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
    }
  });
  return params.getAll(name);
}

function boundedSearchParamsList(params: URLSearchParams, select: (key: string, value: string) => string): string[] {
  const result: string[] = [];
  params.forEach((value, key) => {
    if (result.length >= MAX_LUA_HOST_SEQUENCE_LENGTH) {
      throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
    }
    result.push(select(key, value));
  });
  return result;
}

function boundedSearchParamsEntries(params: URLSearchParams): Array<[string, string]> {
  const result: Array<[string, string]> = [];
  params.forEach((value, key) => {
    // The host→Lua bridge counts the outer sequence and each two-value pair.
    if ((result.length + 1) * 3 > MAX_LUA_HOST_SEQUENCE_LENGTH) {
      throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
    }
    result.push([key, value]);
  });
  return result;
}

function datasetAttributeName(key: string): string {
  return `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

function datasetPropertyName(attributeName: string): string {
  return attributeName.slice(5).replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
}

export class LuaDOMStringMapFacade {
  constructor(readonly element: Element) {}

  get(key: string): string | undefined {
    return this.element.getAttribute(datasetAttributeName(key)) ?? undefined;
  }

  set(key: string, value: string): void {
    this.element.setAttribute(datasetAttributeName(key), value);
  }

  has(key: string): boolean {
    return this.element.hasAttribute(datasetAttributeName(key));
  }

  delete(key: string): boolean {
    const attributeName = datasetAttributeName(key);
    const existed = this.element.hasAttribute(attributeName);
    this.element.removeAttribute(attributeName);
    return existed;
  }

  keys(): string[] {
    const keys: string[] = [];
    let visited = 0;
    let keyBytes = 0;
    for (const attributeName of this.element._attrs.keys()) {
      if (visited >= MAX_LUA_DOM_TRAVERSAL_NODES) {
        throw new Error(`Lua DOMStringMap key scan exceeds the ${MAX_LUA_DOM_TRAVERSAL_NODES}-attribute limit`);
      }
      visited++;
      if (!attributeName.startsWith('data-')) continue;
      if (keys.length >= MAX_LUA_HOST_SEQUENCE_LENGTH) {
        throw new Error(`Lua DOMStringMap exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-key limit`);
      }
      const rawKey = attributeName.slice(5);
      const measuredBytes = measureUtf8BytesAtMost(rawKey, MAX_LUA_HOST_STRING_BYTES - keyBytes);
      if (measuredBytes === null) {
        throw new Error(`Lua DOMStringMap keys exceed the ${MAX_LUA_HOST_STRING_BYTES}-byte limit`);
      }
      keyBytes += measuredBytes;
      keys.push(datasetPropertyName(attributeName));
    }
    return keys;
  }
}

const luaDatasetFacades = new WeakMap<Element, LuaDOMStringMapFacade>();
function luaDOMStringMapFor(element: Element): LuaDOMStringMapFacade {
  let facade = luaDatasetFacades.get(element);
  if (!facade) {
    facade = new LuaDOMStringMapFacade(element);
    luaDatasetFacades.set(element, facade);
  }
  return facade;
}

export class LuaFormDataFacade {
  readonly entries: FormDataEntry[];
  private usedBytes = 0;

  constructor(entries: FormDataEntry[] = []) {
    this.assertCount(entries.length);
    for (const entry of entries) {
      this.usedBytes += formDataEntryByteLength(entry);
      this.assertBytes(this.usedBytes);
    }
    this.entries = entries.map(([name, value]) => [name, value]);
  }

  append(name: string, value: string): void {
    const entry: FormDataEntry = [name, value];
    const entryBytes = formDataEntryByteLength(entry);
    this.assertCount(this.entries.length + 1);
    this.assertBytes(this.usedBytes + entryBytes);
    this.entries.push([name, value]);
    this.usedBytes += entryBytes;
  }

  set(name: string, value: string): void {
    const first = this.entries.findIndex(([key]) => key === name);
    const replacement = this.entries.filter(([key]) => key !== name);
    const entry: FormDataEntry = [name, value];
    if (first < 0) replacement.push(entry);
    else replacement.splice(first, 0, entry);
    this.assertCount(replacement.length);
    const nextBytes = replacement.reduce((sum, item) => sum + formDataEntryByteLength(item), 0);
    this.assertBytes(nextBytes);
    this.entries.splice(0, this.entries.length, ...replacement);
    this.usedBytes = nextBytes;
  }

  get(name: string): string | null {
    return this.entries.find(([key]) => key === name)?.[1] ?? null;
  }

  getAll(name: string): string[] {
    return this.entries.filter(([key]) => key === name).map(([, value]) => value);
  }

  keys(): string[] {
    return this.entries.map(([name]) => name);
  }

  values(): string[] {
    return this.entries.map(([, value]) => value);
  }

  snapshotEntries(): Array<[string, string]> {
    if (this.entries.length * 3 > MAX_LUA_HOST_SEQUENCE_LENGTH) {
      throw new Error(`Lua host sequence exceeds the ${MAX_LUA_HOST_SEQUENCE_LENGTH}-item limit`);
    }
    return this.entries.map(([name, value]) => [name, value]);
  }

  has(name: string): boolean {
    return this.entries.some(([key]) => key === name);
  }

  delete(name: string): void {
    for (let index = this.entries.length - 1; index >= 0; index--) {
      if (this.entries[index][0] === name) {
        this.usedBytes -= formDataEntryByteLength(this.entries[index]);
        this.entries.splice(index, 1);
      }
    }
  }

  private assertCount(count: number): void {
    if (count > MAX_LUA_FORM_DATA_ENTRIES) {
      throw new Error(`Lua FormData exceeds the ${MAX_LUA_FORM_DATA_ENTRIES}-entry limit`);
    }
  }

  private assertBytes(bytes: number): void {
    if (bytes > MAX_LUA_FORM_DATA_BYTES) {
      throw new Error(`Lua FormData exceeds the ${MAX_LUA_FORM_DATA_BYTES}-byte limit`);
    }
  }
}

export class LuaMutationObserver {
  constructor(readonly id: number) {}
}

export class LuaMutationRecord {
  constructor(readonly snapshot: MutationRecordSnapshot) {}
}

export class LuaValidityStateFacade {
  constructor(readonly snapshot: ValidityStateSnapshot) {}
}

export class LuaDOMRectReadOnlyFacade {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;

  constructor(snapshot: DOMRectReadOnlySnapshot) {
    this.x = snapshot.x ?? snapshot.left;
    this.y = snapshot.y ?? snapshot.top;
    this.width = snapshot.width;
    this.height = snapshot.height;
    this.top = snapshot.top ?? snapshot.top;
    this.right = snapshot.right ?? snapshot.left + snapshot.width;
    this.bottom = snapshot.bottom ?? snapshot.top + snapshot.height;
    this.left = snapshot.left;
  }
}

/** Explicit safe conversion target for DOMRectReadOnly.toJSON(). */
export class LuaDOMRectJSONSnapshot {
  readonly snapshot: DOMRectReadOnlySnapshot;

  constructor(snapshot: DOMRectReadOnlySnapshot) {
    this.snapshot = Object.freeze({ ...snapshot });
  }
}

// One browser-local Date snapshot, no parser, setter, arbitrary time source,
// or platform object exported to Lua.
export class LuaLocalTimeSnapshot {
  readonly hours:number;readonly minutes:number;readonly seconds:number;
  constructor(){const now=new Date();this.hours=now.getHours();this.minutes=now.getMinutes();this.seconds=now.getSeconds();Object.freeze(this);}
}
function requireLocalTime(target:unknown):LuaLocalTimeSnapshot{if(!(target instanceof LuaLocalTimeSnapshot))throw new Error('expected LocalTimeSnapshot userdata');return target;}
function requireWindowDataProfile(target:unknown){if(!target||typeof target!=='object'||!('__auroraLuaWindow'in target))throw new Error('expected Window userdata');}
export function interfaceForHost(value: unknown): WebIDLInterface | undefined {
  if(value instanceof LuaLocalTimeSnapshot)return findInterface('LocalTimeSnapshot');
  if (value instanceof Document) return findInterface('Document');
  if (value instanceof DocumentFragment) return findInterface('DocumentFragment');
  if (value instanceof LuaDOMStringMapFacade) return findInterface('DOMStringMap');
  if (value instanceof Element) return findInterface(value.tagName==='canvas'?'HTMLCanvasElement':['audio','video'].includes(value.tagName)?'HTMLMediaElement':'Element');
  if (value instanceof LuaBase64LoopResult) return findInterface('Base64LoopResult');
  if (value instanceof LuaAudioContext) return findInterface('AudioContext');
  if (value instanceof LuaAudioNode) return findInterface('AudioNode');
  if (value instanceof LuaAudioParam) return findInterface('AudioParam');
  if (value instanceof LuaAudioBuffer) return findInterface('AudioBuffer');
  if (value instanceof LuaMediaSource) return findInterface('MediaSource');
  if (value instanceof LuaSourceBuffer) return findInterface('SourceBuffer');
  if (value instanceof LuaSourceBufferList) return findInterface('SourceBufferList');
  if (value instanceof LuaMediaErrorFacade) return findInterface('MediaError');
  if (value instanceof LuaMediaTimeRanges) return findInterface('MediaTimeRanges');
  if (value instanceof LuaTextTrackList) return findInterface('TextTrackList');
  if (value instanceof LuaTextTrack) return findInterface('TextTrack');
  if (value instanceof LuaTextTrackCueList) return findInterface('TextTrackCueList');
  if (value instanceof LuaTextTrackCue) return findInterface('TextTrackCue');
  if (value instanceof LuaGPUHandle) return findInterface('WebGPUResource');
  if (value instanceof LuaGLContext) return findInterface('WebGLContext');
  if (value instanceof LuaGLResource) return findInterface('WebGLResource');
  if (value instanceof LuaCanvas2DContext) return findInterface('CanvasRenderingContext2D');
  if (value instanceof LuaCanvasGradient) return findInterface('CanvasGradient');
  if (value instanceof LuaCanvasImageData) return findInterface('CanvasImageData');
  if (value instanceof LuaCanvasPixelData) return findInterface('CanvasPixelData');
  if (value instanceof LuaCanvasMatrix) return findInterface('CanvasMatrix');
  if (value instanceof ClassList) return findInterface('DOMTokenList');
  if (value instanceof InlineStyleDeclaration) return findInterface('CSSStyleDeclaration');
  if (value instanceof StorageArea) return findInterface('Storage');
  if (value instanceof LuaMutationObserver) return findInterface('MutationObserver');
  if (value instanceof LuaMutationRecord) return findInterface('MutationRecord');
  if (value instanceof LuaValidityStateFacade) return findInterface('ValidityState');
  if (value instanceof LuaDOMRectReadOnlyFacade) return findInterface('DOMRectReadOnly');
  if (value instanceof LuaPerformanceFacade) return findInterface('Performance');
  if (value instanceof LuaMediaQueryListEvent) return findInterface('MediaQueryListEvent');
  if (value instanceof LuaMediaQueryListFacade) return findInterface('MediaQueryList');
  if (value instanceof LuaLocationFacade) return findInterface('Location');
  if (value && typeof value === 'object' && '__auroraLuaHistory' in value) return findInterface('History');
  if (value && typeof value === 'object' && '__auroraLuaNavigator' in value) return findInterface('Navigator');
  if (value instanceof LuaURLSearchParamsFacade) return findInterface('URLSearchParams');
  if (value instanceof LuaFormDataFacade) return findInterface('FormData');
  if (value instanceof LuaURLFacade) return findInterface('URL');
  if (value instanceof EngineHashChangeEvent) return findInterface('HashChangeEvent');
  if (value instanceof EnginePopStateEvent) return findInterface('PopStateEvent');
  if (value instanceof LuaAudioCompletionEvent) return findInterface('OfflineAudioCompletionEvent');
  if (value instanceof EngineEvent) return findInterface('Event');
  if (value instanceof DomNode) return findInterface('Node');
  if (value && typeof value === 'object' && '__auroraLuaWindow' in value) return findInterface('Window');
  if (value && typeof value === 'object' && '__auroraLuaConsole' in value) return findInterface('Console');
  return undefined;
}

export function findInterface(name: string): WebIDLInterface | undefined {
  return AURORA_WEB_IDL.find((candidate) => candidate.name === name);
}

export function inheritedAttributes(iface: WebIDLInterface): Map<string, WebIDLInterface['attributes'][number]> {
  const all = new Map<string, WebIDLInterface['attributes'][number]>();
  const parent = iface.inherits ? findInterface(iface.inherits) : undefined;
  if (parent) for (const [name, value] of inheritedAttributes(parent)) all.set(name, value);
  for (const value of iface.attributes) all.set(value.name, value);
  return all;
}

export function inheritedOperations(iface: WebIDLInterface): Map<string, WebIDLInterface['operations'][number]> {
  const all = new Map<string, WebIDLInterface['operations'][number]>();
  const parent = iface.inherits ? findInterface(iface.inherits) : undefined;
  if (parent) for (const [name, value] of inheritedOperations(parent)) all.set(name, value);
  for (const value of iface.operations) all.set(value.name, value);
  return all;
}

function scrollElementTo(target: Element, args: unknown[], context: LuaBindingContext): void {
  const box = (target as any)._primaryBox;
  if (!box?.scroll) return;
  context.engine.setElementScroll(
    target,
    args[0] == null ? box.scroll.x : Number(args[0]),
    args[1] == null ? box.scroll.y : Number(args[1]),
  );
}

function checkElementValidity(target: Element, context: LuaBindingContext): boolean {
  const valid = target.checkValidity();
  if (!valid && target.willValidate) {
    context.dispatchEvent(target, new EngineEvent('invalid', { bubbles: false, cancelable: true }));
  }
  return valid;
}

function requireCanvasContext(target:unknown): LuaCanvas2DContext {
  if (!(target instanceof LuaCanvas2DContext)) throw new Error('expected CanvasRenderingContext2D userdata');
  return target;
}

function requireCanvasObject<T>(target:unknown,ctor:new (...args:any[])=>T,name:string):T{if(!(target instanceof ctor))throw new Error('expected '+name+' userdata');return target;}

export const WEB_API_IMPLEMENTATIONS: Record<string, (target: any, args: unknown[], context: LuaBindingContext) => unknown> = {
  'HTMLCanvasElement.width': (target,args,context)=>context.canvas2d.dimension(target,'width',args),
  'HTMLCanvasElement.height': (target,args,context)=>context.canvas2d.dimension(target,'height',args),
  'HTMLCanvasElement.getContext': (target,args,context)=>context.canvas2d.getContext(target,args),
  'WebGLContext.mode':target=>target.mode,
  'WebGLContext.canvas':target=>target.canvas,
  'WebGLContext.drawingBufferWidth':target=>target.drawingBufferWidth,
  'WebGLContext.drawingBufferHeight':target=>target.drawingBufferHeight,
  'WebGLContext.getConstant':(target,args)=>target.getConstant(String(args[0])),
  'WebGLContext.hasMethod':(target,args)=>target.hasMethod(String(args[0])),
  'WebGLContext.invoke':(target,args)=>target.invoke(String(args[0]),args.slice(1) as LuaGLArg[]),
  'WebGLResource.kind':target=>target.kind,
  'WebGPUResource.kind':target=>target.kind,
  'WebGPUResource.available':target=>target.available,
  'WebGPUResource.invoke':(target,args)=>target.invoke(String(args[0]),String(args[1]),args.slice(2) as LuaGPUHandle[]),
  'WebGPUResource.invokeAsync':(target,args)=>target.invokeAsync(String(args[0]),String(args[1]),args.slice(2) as LuaGPUHandle[]),
  'WebGPUResource.writeBuffer':(target,args)=>target.writeBuffer(args[0],Number(args[1]),args[2]),
  'HTMLCanvasElement.toDataURL': (target,args,context)=>context.canvas2d.export(target,args),
  'Base64LoopResult.bytes':target=>(target as LuaBase64LoopResult).bytes,
  'Base64LoopResult.length':target=>(target as LuaBase64LoopResult).length,
  'Base64LoopResult.capacity':target=>(target as LuaBase64LoopResult).capacity,
  'MediaSource.readyState':target=>(target as LuaMediaSource).readyState,
  'MediaSource.duration':target=>(target as LuaMediaSource).duration,
  'MediaSource.sourceBuffers':target=>(target as LuaMediaSource).sourceBuffers,
  'MediaSource.activeSourceBuffers':target=>(target as LuaMediaSource).activeSourceBuffers,
  'MediaSource.createObjectURL':target=>(target as LuaMediaSource).createObjectURL(),
  'MediaSource.addSourceBuffer':(target,args)=>(target as LuaMediaSource).addSourceBuffer(String(args[0])),
  'MediaSource.removeSourceBuffer':(target,args)=>(target as LuaMediaSource).removeSourceBuffer(args[0] as LuaSourceBuffer),
  'MediaSource.endOfStream':(target,args)=>(target as LuaMediaSource).endOfStream(args[0] as string|null|undefined),
  'SourceBuffer.updating':target=>(target as LuaSourceBuffer).updating,
  'SourceBuffer.buffered':target=>(target as LuaSourceBuffer).buffered,
  'SourceBuffer.appendBufferBytes':(target,args)=>(target as LuaSourceBuffer).appendBufferBytes(args[0] as Uint8Array<ArrayBuffer>),
  'SourceBuffer.remove':(target,args)=>(target as LuaSourceBuffer).remove(Number(args[0]),Number(args[1])),
  'SourceBuffer.abort':target=>(target as LuaSourceBuffer).abort(),
  ...Object.fromEntries(['MediaSource','SourceBuffer'].flatMap(name=>[
    [name+'.addEventListener',(target:unknown,args:unknown[],context:LuaBindingContext)=>context.addEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2])],
    [name+'.removeEventListener',(target:unknown,args:unknown[],context:LuaBindingContext)=>context.removeEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2])],
  ])),
  'SourceBufferList.length':target=>(target as LuaSourceBufferList).length,
  'SourceBufferList.item':(target,args)=>(target as LuaSourceBufferList).item(args[0] as number),
  'MediaTimeRanges.length':target=>(target as LuaMediaTimeRanges).length,
  'MediaTimeRanges.start':(target,args)=>(target as LuaMediaTimeRanges).at(args[0] as number,0),
  'MediaTimeRanges.end':(target,args)=>(target as LuaMediaTimeRanges).at(args[0] as number,1),
  'HTMLMediaElement.textTracks':(target,args,context)=>context.textTracks.list(target),
  'HTMLMediaElement.error':(target,args,context)=>{const e=context.engine.media.get(target)?.error;if(!e)return null;let facade=luaMediaErrors.get(e);if(!facade){facade=new LuaMediaErrorFacade(e.code,e.message);luaMediaErrors.set(e,facade);}return facade;},
  'MediaError.code':target=>(target as LuaMediaErrorFacade).code,
  'MediaError.message':target=>(target as LuaMediaErrorFacade).message,
  'TextTrackList.length':target=>(target as LuaTextTrackList).length,
  'TextTrackList.item':(target,args)=>(target as LuaTextTrackList).item(args[0] as number),
  ...Object.fromEntries(['id','kind','label','language'].map(name=>['TextTrack.'+name,(target:unknown)=>(target as LuaTextTrack).info()[name as 'id'|'kind'|'label'|'language']])),
  'TextTrack.mode':(target,args)=>args.length?(target as LuaTextTrack).setMode(String(args[0])):(target as LuaTextTrack).info().mode,
  'TextTrack.cues':target=>(target as LuaTextTrack).cues(false),
  'TextTrack.activeCues':target=>(target as LuaTextTrack).cues(true),
  'TextTrack.addEventListener':(target,args,context)=>context.addEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2]),
  'TextTrack.removeEventListener':(target,args,context)=>context.removeEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2]),
  'TextTrackCueList.length':target=>(target as LuaTextTrackCueList).length,
  'TextTrackCueList.item':(target,args)=>(target as LuaTextTrackCueList).item(args[0] as number),
  ...Object.fromEntries(['id','startTime','endTime','text'].map(name=>['TextTrackCue.'+name,(target:unknown)=>(target as LuaTextTrackCue)[name as 'id'|'startTime'|'endTime'|'text']])),
  'CanvasRenderingContext2D.canvas': target=>requireCanvasContext(target).canvas,
  ...Object.fromEntries(Object.keys(CANVAS_PROPS).map(name=>['CanvasRenderingContext2D.'+name,
    (target:unknown,args:unknown[]) => requireCanvasContext(target).property(name,args)])),
  ...Object.fromEntries(Object.keys(CANVAS_METHODS).map(name=>['CanvasRenderingContext2D.'+name,
    (target:unknown,args:unknown[]) => requireCanvasContext(target).draw(name,args)])),
  'CanvasRenderingContext2D.createLinearGradient': (target,args)=>requireCanvasContext(target).gradient('createLinearGradient',args),
  'CanvasRenderingContext2D.createRadialGradient': (target,args)=>requireCanvasContext(target).gradient('createRadialGradient',args),
  'CanvasRenderingContext2D.drawImage': (target,args)=>requireCanvasContext(target).drawImage(args[0],args.slice(1)),
  'CanvasRenderingContext2D.createImageData': (target,args)=>requireCanvasContext(target).createImageData(args),
  'CanvasRenderingContext2D.getImageData': (target,args)=>requireCanvasContext(target).getImageData(args),
  'CanvasRenderingContext2D.putImageData': (target,args)=>requireCanvasContext(target).putImageData(args[0],args.slice(1)),
  'CanvasRenderingContext2D.getTransform': (target,args)=>requireCanvasContext(target).getTransform(args),
  'CanvasGradient.addColorStop': (target,args)=>requireCanvasObject(target,LuaCanvasGradient,'CanvasGradient').addColorStop(args[0],args[1]),
  ...Object.fromEntries(['width','height','data'].map(name=>['CanvasImageData.'+name,(target:unknown)=>requireCanvasObject(target,LuaCanvasImageData,'CanvasImageData')[name as 'width'|'height'|'data']])),
  'CanvasPixelData.length':target=>requireCanvasObject(target,LuaCanvasPixelData,'CanvasPixelData').length,
  'CanvasPixelData.get':(target,args)=>requireCanvasObject(target,LuaCanvasPixelData,'CanvasPixelData').get(args[0]),
  'CanvasPixelData.setAt':(target,args)=>requireCanvasObject(target,LuaCanvasPixelData,'CanvasPixelData').setAt(args[0],args[1]),
  'CanvasPixelData.set':(target,args)=>requireCanvasObject(target,LuaCanvasPixelData,'CanvasPixelData').set(args[0],args[1]),
  'CanvasPixelData.toArray':(target,args)=>requireCanvasObject(target,LuaCanvasPixelData,'CanvasPixelData').toArray(args[0],args[1]),
  ...Object.fromEntries(['a','b','c','d','e','f','is2D'].map(name=>['CanvasMatrix.'+name,(target:unknown)=>requireCanvasObject(target,LuaCanvasMatrix,'CanvasMatrix')[name as 'a'|'b'|'c'|'d'|'e'|'f'|'is2D']])),
  'EventTarget.addEventListener': (target, args, context) => {
    context.addEventListener(target, String(args[0] ?? ''), (args[1] ?? null) as LuaValue | null, args[2]);
  },
  'EventTarget.removeEventListener': (target, args, context) => {
    context.removeEventListener(target, String(args[0] ?? ''), (args[1] ?? null) as LuaValue | null, args[2]);
  },
  'EventTarget.dispatchEvent': (target, args, context) => {
    const event = args[0] as EngineEvent;
    if (!(event instanceof EngineEvent)) throw new Error('expected Event userdata');
    if (target instanceof DomNode) return context.dispatchEvent(target, event);
    if (target instanceof LuaMediaQueryListFacade) return context.dispatchMediaQueryEvent(target, event);
    if (target && typeof target === 'object' && '__auroraLuaWindow' in target) {
      event.target = target;
      context.engine.scriptRuntime?.fireWindowEvent(event);
      if (!event.immediateStopped) context.dispatchWindowEvent(event, true);
      return !event.defaultPrevented;
    }
    throw new Error('dispatchEvent receiver is not an EventTarget');
  },

  'Node.nodeValue': (target, args) => {
    if (args.length) target.nodeValue = args[0] as string | null;
    else return target.nodeValue;
  },
  'Node.nodeType': (target) => target.nodeType,
  'Node.nodeName': (target) => target.nodeName ?? formatNodeName(target),
  'Node.isConnected': (target) => target.isConnected,
  'Node.ownerDocument': (target) => target instanceof Document ? null : target.ownerDocument ?? null,
  'Node.textContent': (target, args) => {
    if (args.length) target.textContent = String(args[0] ?? '');
    else return target.textContentBounded(MAX_LUA_DOM_TRAVERSAL_NODES, MAX_LUA_HOST_STRING_BYTES);
  },
  'Node.parentNode': (target) => target.parentNode,
  'Node.parentElement': (target) => target.parentElement,
  'Node.firstChild': (target) => target.firstChild,
  'Node.lastChild': (target) => target.lastChild,
  'Node.previousSibling': (target) => target.previousSibling,
  'Node.nextSibling': (target) => target.nextSibling,
  'Node.previousElementSibling': (target) => target.previousElementSibling,
  'Node.nextElementSibling': (target) => target.nextElementSibling,
  'Node.childNodes': (target) => target.childNodes,
  'Node.appendChild': (target, args) => target.appendChild(args[0]),
  'Node.insertBefore': (target, args) => target.insertBefore(args[0], args[1] ?? null),
  'Node.replaceChild': (target, args) => target.replaceChild(args[0], args[1]),
  'Node.removeChild': (target, args) => target.removeChild(args[0]),
  'Node.hasChildNodes': (target) => target.hasChildNodes(),
  'Node.contains': (target, args) => target.contains(args[0] ?? null, MAX_LUA_DOM_TRAVERSAL_NODES),
  'Node.cloneNode': (target, args) => target.cloneNode(args[0] ?? false),
  'Node.getRootNode': (target) => target.getRootNode(),
  'Node.isEqualNode': (target, args) => target.isEqualNode(args[0] ?? null),
  'Node.normalize': (target) => target.normalize(),

  'Document.children': (target) => boundedElementChildren(target),
  'Document.documentElement': (target) => target.documentElement,
  'Document.doctype': (target) => target.doctype,
  'Document.compatMode': (target) => target.compatMode,
  'Document.forms': (target) => target.querySelectorAll(
    'form', MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Document.images': (target) => target.querySelectorAll(
    'img', MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Document.scripts': (target) => target.querySelectorAll(
    'script', MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Document.head': (target) => target.head,
  'Document.body': (target) => target.body,
  'Document.activeElement': (target) => target.activeElement,
  'Document.readyState': (target) => target.readyState,
  'Document.title': (target, args) => {
    if (args.length) target.title = String(args[0] ?? '');
    else return target.title;
  },
  'Document.getElementById': (target, args) => target.getElementById(
    String(args[0] ?? ''), MAX_LUA_DOM_TRAVERSAL_NODES,
  ),
  'Document.getElementsByTagName': (target, args) => target.getElementsByTagName(
    String(args[0] ?? ''), MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
  ),
  'Document.getElementsByName': (target, args) => target.getElementsByName(
    String(args[0] ?? ''), MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
  ),
  'Document.getElementsByClassName': (target, args) => target.getElementsByClassName(
    String(args[0] ?? ''), MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
  ),
  'Document.querySelector': (target, args) => target.querySelector(
    boundedLuaSelector(args[0]), MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Document.querySelectorAll': (target, args) => target.querySelectorAll(
    boundedLuaSelector(args[0]), MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Document.elementFromPoint': (target, args) => target.elementFromPoint(Number(args[0]), Number(args[1])),
  'Document.elementsFromPoint': (target, args) => target.elementsFromPoint(Number(args[0]), Number(args[1])),
  'Document.createElement': (target, args) => target.createElement(String(args[0] ?? '')),
  'Document.createElementNS': (target, args) => target.createElementNS(args[0] as string | null, String(args[1] ?? '')),
  'Document.createDocumentFragment': (target) => target.createDocumentFragment(),
  'Document.createTextNode': (target, args) => target.createTextNode(String(args[0] ?? '')),
  'Document.createComment': (target, args) => target.createComment(String(args[0] ?? '')),

  'DocumentFragment.children': (target) => boundedElementChildren(target),
  'DocumentFragment.firstElementChild': (target) => boundedElementChild(target, false),
  'DocumentFragment.lastElementChild': (target) => boundedElementChild(target, true),

  'Element.tagName': (target) => target.tagName,
  'Element.localName': (target) => target.localName,
  'Element.namespaceURI': (target) => target.namespaceURI,
  'Element.firstElementChild': (target) => boundedElementChild(target, false),
  'Element.lastElementChild': (target) => boundedElementChild(target, true),
  'Element.id': (target, args) => {
    if (args.length) target.id = String(args[0] ?? '');
    else return target.id;
  },
  'Element.type': (target, args) => {
    if (args.length) target.type = String(args[0] ?? '');
    else return target.type;
  },
  'Element.name': (target, args) => {
    if (args.length) target.name = String(args[0] ?? '');
    else return target.name;
  },
  'Element.dataset': (target) => luaDOMStringMapFor(target),
  'Element.defaultValue': (target, args) => {
    if (args.length) target.defaultValue = String(args[0] ?? '');
    else return target.defaultValue;
  },
  'Element.defaultChecked': (target, args) => {
    if (args.length) target.defaultChecked = !!args[0];
    else return target.defaultChecked;
  },
  'Element.placeholder': (target, args) => {
    if (args.length) target.placeholder = String(args[0] ?? '');
    else return target.placeholder;
  },
  'Element.className': (target, args) => {
    if (args.length) target.className = String(args[0] ?? '');
    else return target.className;
  },
  'Element.innerHTML': (target, args) => {
    if (args.length) target.innerHTML = String(args[0] ?? '');
    else return target.innerHTMLBounded(MAX_LUA_DOM_TRAVERSAL_NODES, MAX_LUA_HOST_STRING_BYTES);
  },
  'Element.innerText': (target, args, context) => {
    if (args.length) target.textContent = String(args[0] ?? '');
    else return innerTextFor(context.engine, target, MAX_LUA_HOST_STRING_BYTES);
  },
  'Element.outerHTML': (target) => target.outerHTMLBounded(MAX_LUA_DOM_TRAVERSAL_NODES, MAX_LUA_HOST_STRING_BYTES),
  'Element.classList': (target) => target.classList,
  'Element.style': (target) => target.style,
  'Element.children': (target) => boundedElementChildren(target),
  'Element.elements': (target) => target.getFormElements(
    MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
  ),
  'Element.form': (target) => ['input', 'textarea', 'select', 'option', 'button'].includes(target.tagName)
    ? target.form
    : null,
  'Element.validity': (target) => new LuaValidityStateFacade(target.validity),
  'Element.validationMessage': (target) => target.validationMessage,
  'ValidityState.valueMissing': (target) => (target as LuaValidityStateFacade).snapshot.valueMissing,
  'ValidityState.typeMismatch': (target) => (target as LuaValidityStateFacade).snapshot.typeMismatch,
  'ValidityState.patternMismatch': (target) => (target as LuaValidityStateFacade).snapshot.patternMismatch,
  'ValidityState.tooLong': (target) => (target as LuaValidityStateFacade).snapshot.tooLong,
  'ValidityState.tooShort': (target) => (target as LuaValidityStateFacade).snapshot.tooShort,
  'ValidityState.stepMismatch': (target) => (target as LuaValidityStateFacade).snapshot.stepMismatch,
  'ValidityState.rangeUnderflow': (target) => (target as LuaValidityStateFacade).snapshot.rangeUnderflow,
  'ValidityState.rangeOverflow': (target) => (target as LuaValidityStateFacade).snapshot.rangeOverflow,
  'ValidityState.badInput': (target) => (target as LuaValidityStateFacade).snapshot.badInput,
  'ValidityState.customError': (target) => (target as LuaValidityStateFacade).snapshot.customError,
  'ValidityState.valid': (target) => (target as LuaValidityStateFacade).snapshot.valid,
  'Performance.now': (target) => (target as LuaPerformanceFacade).now(),
  'Window.matchMedia': (_target, args, context) => {
    const media = String(args[0] ?? '');
    return new LuaMediaQueryListFacade(media, context.engine.evaluateMediaQuery(media));
  },
  'MediaQueryList.media': (target) => (target as LuaMediaQueryListFacade).media,
  'MediaQueryList.matches': (target, _args, context) =>
    context.engine.evaluateMediaQuery((target as LuaMediaQueryListFacade).media),
  'MediaQueryList.onchange': (target, args, context) => {
    const mediaQuery = target as LuaMediaQueryListFacade;
    if (args.length) context.setMediaQueryOnChange(mediaQuery, (args[0] ?? null) as LuaValue | null);
    else return mediaQuery.onchange;
  },
  'MediaQueryList.addListener': (target, args, context) =>
    context.addEventListener(target, 'change', (args[0] ?? null) as LuaValue | null, false),
  'MediaQueryList.removeListener': (target, args, context) =>
    context.removeEventListener(target, 'change', (args[0] ?? null) as LuaValue | null, false),
  'MediaQueryListEvent.media': (target) => (target as LuaMediaQueryListEvent).media,
  'MediaQueryListEvent.matches': (target) => (target as LuaMediaQueryListEvent).matches,
  'Element.value': (target, args) => {
    if (args.length) target.value = String(args[0] ?? '');
    else return target.value;
  },
  'Element.checked': (target, args) => {
    if (args.length) target.checked = !!args[0];
    else return target.checked;
  },
  'Element.disabled': (target, args) => {
    if (args.length) target.disabled = !!args[0];
    else return target.disabled;
  },
  'Element.readOnly': (target, args) => {
    if (args.length) target.readOnly = !!args[0];
    else return target.readOnly;
  },
  'Element.hidden': (target, args, context) => {
    if (args.length) {
      target.hidden = !!args[0];
      context.engine.invalidate('layout');
    } else return target.hidden;
  },
  'Element.maxLength': (target) => target.maxLength,
  'Element.minLength': (target) => target.minLength,
  'Element.willValidate': (target) => target.willValidate,
  'Element.scrollTop': (target, args, context) => {
    const engine = context.engine;
    const isRoot = target === engine.document?.documentElement || target === engine.document?.body;
    if (!args.length) return isRoot ? engine.rootScroll.y : (target._scrollY ?? 0);
    const value = Number(args[0] ?? 0);
    if (isRoot) {
      engine.setRootScroll(engine.rootScroll.x, value);
      return;
    }
    const box = target._primaryBox;
    if (target._computedStyle?.overflowY === 'clip') {
      target._scrollY = 0;
      if (box?.scroll) box.scroll.y = 0;
    } else if (box?.scroll) {
      engine.setElementScroll(target, box.scroll.x, value);
    } else {
      target._scrollY = value;
    }
  },
  'Element.scrollLeft': (target, args, context) => {
    const engine = context.engine;
    const isRoot = target === engine.document?.documentElement || target === engine.document?.body;
    if (!args.length) return isRoot ? engine.rootScroll.x : (target._scrollX ?? 0);
    const value = Number(args[0] ?? 0);
    if (isRoot) {
      engine.setRootScroll(value, engine.rootScroll.y);
      return;
    }
    const box = target._primaryBox;
    if (target._computedStyle?.overflowX === 'clip') {
      target._scrollX = 0;
      if (box?.scroll) box.scroll.x = 0;
    } else if (box?.scroll) {
      engine.setElementScroll(target, value, box.scroll.y);
    } else {
      target._scrollX = value;
    }
  },
  'Element.scrollHeight': (target) => {
    const box = target._primaryBox;
    return box?.scroll ? box.scroll.contentH : box ? box.height : 0;
  },
  'Element.scrollWidth': (target) => {
    const box = target._primaryBox;
    return box?.scroll ? box.scroll.contentW : box ? box.width : 0;
  },
  'Element.clientHeight': (target) => target._primaryBox?.paddingBoxH ?? 0,
  'Element.clientWidth': (target) => target._primaryBox?.paddingBoxW ?? 0,
  'Element.offsetWidth': (target) => target._primaryBox?.width ?? 0,
  'Element.offsetHeight': (target) => target._primaryBox?.height ?? 0,
  'Element.offsetParent': (target, _args, context) => {
    context.engine.flushLayout?.();
    const box = target._primaryBox;
    if (!box || box.display === 'none' || target.tagName === 'body' || target.tagName === 'html'
      || box.positioned === 'fixed') return null;
    let ancestor = target.parentElement;
    while (ancestor && ancestor.tagName !== 'body' && ancestor.tagName !== 'html') {
      const ancestorBox = ancestor._primaryBox;
      const position = ancestor._computedStyle?.get('position') ?? ancestorBox?.positioned ?? 'static';
      const display = ancestor._computedStyle?.get('display') ?? ancestorBox?.display ?? '';
      if (position !== 'static' || display === 'table-cell' || display === 'table') return ancestor;
      ancestor = ancestor.parentElement;
    }
    return target.ownerDocument?.body ?? null;
  },
  'Element.getBoundingClientRect': (target, _args, context) => {
    const geometry = new ClientRectGeometry(context.engine);
    const budget = { ...context.geometryBudget, operation: 'Element.getBoundingClientRect' };
    const accounting = createGeometryBudgetContext(budget);
    const union = geometry.boundingClientRectFor(target, budget, accounting);
    const rect = union ? geometry.viewportRectFor(target, union, budget, accounting) : geometry.fallbackRectFor(target, budget, accounting);
    return new LuaDOMRectReadOnlyFacade(rect);
  },
  'Element.getClientRects': (target, _args, context) => {
    const geometry = new ClientRectGeometry(context.engine);
    const budget = { ...context.geometryBudget, operation: 'Element.getClientRects' };
    const accounting = createGeometryBudgetContext(budget);
    return geometry.clientRectsFor(target, budget, accounting)
      .map(rect => new LuaDOMRectReadOnlyFacade(geometry.viewportRectFor(target, rect, budget, accounting)));
  },
  'DOMRectReadOnly.x': (target) => target.x,
  'DOMRectReadOnly.y': (target) => target.y,
  'DOMRectReadOnly.width': (target) => target.width,
  'DOMRectReadOnly.height': (target) => target.height,
  'DOMRectReadOnly.top': (target) => target.top,
  'DOMRectReadOnly.right': (target) => target.right,
  'DOMRectReadOnly.bottom': (target) => target.bottom,
  'DOMRectReadOnly.left': (target) => target.left,
  'DOMRectReadOnly.toJSON': (target) => new LuaDOMRectJSONSnapshot({
    x: target.x, y: target.y, width: target.width, height: target.height,
    top: target.top, right: target.right, bottom: target.bottom, left: target.left,
  }),
  'Element.required': (target, args) => {
    if (args.length) target.required = !!args[0];
    else return target.required;
  },
  'Element.async': (target, args) => {
    if (args.length) target.async = !!args[0];
    else return target.async;
  },
  'Element.open': (target, args, context) => {
    if (target.tagName !== 'dialog') {
      if (!args.length) return false;
      return;
    }
    if (args.length) {
      if (args[0]) target.setAttribute('open', '');
      else target.removeAttribute('open');
      context.engine.invalidate('style');
    } else return target.hasAttribute('open');
  },
  'Element.returnValue': (target, args) => {
    if (target.tagName !== 'dialog') {
      if (!args.length) return '';
      return;
    }
    if (args.length) target._state.returnValue = String(args[0]);
    else return target._state.returnValue ?? '';
  },
  'Element.getAttribute': (target, args) => target.getAttribute(String(args[0] ?? '')),
  'Element.getAttributeNS': (target, args) => target.getAttributeNS(
    args[0] == null ? null : String(args[0]), String(args[1] ?? ''),
  ),
  'Element.getAttributeNames': (target) => target.getAttributeNames(),
  'Element.setAttribute': (target, args) => {
    const name=String(args[0] ?? '');
    target.setAttribute(name,String(args[1] ?? '')); notifyDocumentCanvasAttribute(target,name);
  },
  'Element.setAttributeNS': (target, args) => {
    const ns=args[0]==null?null:String(args[0]),name=String(args[1]??'');
    target.setAttributeNS(ns,name,String(args[2]??'')); if(ns===null)notifyDocumentCanvasAttribute(target,name);
  },
  'Element.hasAttribute': (target, args) => target.hasAttribute(String(args[0] ?? '')),
  'Element.hasAttributeNS': (target, args) => target.hasAttributeNS(
    args[0] == null ? null : String(args[0]), String(args[1] ?? ''),
  ),
  'Element.removeAttribute': (target, args) => {
    const name=String(args[0] ?? ''); const present=target.hasAttribute(name);
    target.removeAttribute(name); if(present) notifyDocumentCanvasAttribute(target,name);
  },
  'Element.removeAttributeNS': (target, args) => {
    const ns=args[0]==null?null:String(args[0]),name=String(args[1]??''),present=target.hasAttributeNS(ns,name);
    target.removeAttributeNS(ns,name); if(ns===null&&present)notifyDocumentCanvasAttribute(target,name);
  },
  'Element.toggleAttribute': (target, args) => {
    const name=String(args[0] ?? ''), before=target.hasAttribute(name);
    const present=args[1] !== undefined ? target.toggleAttribute(name,!!args[1]) : target.toggleAttribute(name);
    if(before!==present) notifyDocumentCanvasAttribute(target,name); return present;
  },
  'Element.remove': (target) => target.remove(),
  'Element.show': (target) => target.show(),
  'Element.showModal': (target, _args, context) => context.engine.showModal(target),
  'Element.close': (target, args, context) => {
    if (target.tagName !== 'dialog' || !target.hasAttribute('open')) return;
    if (args[0] !== undefined) target._state.returnValue = String(args[0]);
    target.removeAttribute('open');
    target._state.modal = false;
    context.engine.invalidate('style');
    context.queueDialogCloseEvent(target);
  },
  'Element.focus': (target, _args, context) => context.engine.requestFocus(target),
  'Element.blur': (target, _args, context) => {
    if (context.engine.focusedElement === target) context.engine.requestFocus(null);
  },
  'Element.scrollIntoView': (target, args, context) => {
    if (!target._primaryBox) return;
    const block = args.length && args[0] !== undefined ? (args[0] ? 'start' : 'end') : 'start';
    context.engine.scrollElementIntoView(target, { block, inline: 'nearest', behavior: 'auto' });
  },
  'Element.scroll': scrollElementTo,
  'Element.scrollTo': scrollElementTo,
  'Element.scrollBy': (target, args, context) => {
    const box = target._primaryBox;
    if (!box?.scroll) return;
    context.engine.setElementScroll(
      target,
      box.scroll.x + Number(args[0] ?? 0),
      box.scroll.y + Number(args[1] ?? 0),
    );
  },
  'Element.click': (target) => target.click(),
  'Element.checkValidity': (target, _args, context) => checkElementValidity(target, context),
  'Element.reportValidity': (target, _args, context) => checkElementValidity(target, context),
  'Element.setCustomValidity': (target, args) => target.setCustomValidity(String(args[0] ?? '')),
  'Element.insertAdjacentElement': (target, args) => target.insertAdjacentElement(
    String(args[0] ?? ''), args[1],
  ),
  'Element.insertAdjacentHTML': (target, args) => target.insertAdjacentHTML(
    String(args[0] ?? ''), String(args[1] ?? ''),
  ),
  'Element.reset': (target) => target.reset(),
  'Element.matches': (target, args) => target.matches(
    boundedLuaSelector(args[0]), createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Element.closest': (target, args) => target.closest(
    boundedLuaSelector(args[0]), createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Element.querySelector': (target, args) => target.querySelector(
    boundedLuaSelector(args[0]), MAX_LUA_DOM_TRAVERSAL_NODES, MAX_LUA_DOM_TRAVERSAL_NODES,
    createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Element.querySelectorAll': (target, args) => target.querySelectorAll(
    boundedLuaSelector(args[0]), MAX_LUA_HOST_SEQUENCE_LENGTH, MAX_LUA_DOM_TRAVERSAL_NODES,
    MAX_LUA_DOM_TRAVERSAL_NODES, createSelectorMatchBudget(MAX_DOM_SELECTOR_MATCH_WORK),
  ),
  'Element.append': (target, args) => {
    const nodes = prepareElementChildNodes(target, args);
    for (const node of nodes) target.appendChild(node);
  },
  'Element.prepend': (target, args) => {
    const nodes = prepareElementChildNodes(target, args);
    const reference = target.firstChild;
    for (const node of nodes) target.insertBefore(node, reference);
  },
  'Element.replaceChildren': (target, args) => {
    const nodes = prepareElementChildNodes(target, args);
    target.replaceChildren(...nodes);
  },
  'Element.before': (target, args) => {
    if (!target.parentNode) return;
    const nodes = prepareElementChildNodes(target, args);
    target.before(...nodes);
  },
  'Element.after': (target, args) => {
    if (!target.parentNode) return;
    const nodes = prepareElementChildNodes(target, args);
    target.after(...nodes);
  },
  'Element.replaceWith': (target, args) => {
    const nodes = prepareElementChildNodes(target, args);
    target.replaceWith(...nodes);
  },

  'DOMTokenList.value': (target, args) => {
    if (args.length) target.value = String(args[0] ?? '');
    else return target.value;
  },
  'DOMTokenList.length': (target) => target.length,
  'DOMTokenList.item': (target, args) => target.item(Number(args[0] ?? 0)),
  'DOMTokenList.contains': (target, args) => target.contains(String(args[0] ?? '')),
  'DOMTokenList.add': (target, args) => target.add(...args.map(String)),
  'DOMTokenList.remove': (target, args) => target.remove(...args.map(String)),
  'DOMTokenList.toggle': (target, args) => args[1] === undefined
    ? target.toggle(String(args[0] ?? '')) : target.toggle(String(args[0] ?? ''), !!args[1]),
  'DOMTokenList.replace': (target, args) => target.replace(String(args[0] ?? ''), String(args[1] ?? '')),
  'DOMStringMap.get': (target, args) => target.get(String(args[0] ?? '')),
  'DOMStringMap.set': (target, args) => target.set(String(args[0] ?? ''), String(args[1] ?? '')),
  'DOMStringMap.has': (target, args) => target.has(String(args[0] ?? '')),
  'DOMStringMap.delete': (target, args) => target.delete(String(args[0] ?? '')),
  'DOMStringMap.keys': (target) => target.keys(),

  'CSSStyleDeclaration.cssText': (target, args) => {
    if (args.length) target.cssText = String(args[0] ?? '');
    else return target.cssText;
  },
  'CSSStyleDeclaration.length': (target) => target.length,
  'CSSStyleDeclaration.item': (target, args) => target.item(Number(args[0] ?? 0)),
  'CSSStyleDeclaration.getPropertyValue': (target, args) => target.getPropertyValue(String(args[0] ?? '')),
  'CSSStyleDeclaration.getPropertyPriority': (target, args) => target.getPropertyPriority(String(args[0] ?? '')),
  'CSSStyleDeclaration.setProperty': (target, args) => target.setProperty(String(args[0] ?? ''), args[1] as string | null, String(args[2] ?? '')),
  'CSSStyleDeclaration.removeProperty': (target, args) => target.removeProperty(String(args[0] ?? '')),

  'Storage.length': (target) => target.length,
  'Storage.key': (target, args) => target.key(Number(args[0] ?? 0)),
  'Storage.getItem': (target, args) => target.getItem(String(args[0] ?? '')),
  'Storage.setItem': (target, args) => target.setItem(String(args[0] ?? ''), String(args[1] ?? '')),
  'Storage.removeItem': (target, args) => target.removeItem(String(args[0] ?? '')),
  'Storage.clear': (target) => target.clear(),

  'Location.href': (target, args) => setOrReadLocationValue(target, args, 'href'),
  'Location.origin': (target) => locationUrl(target)?.origin ?? 'null',
  'Location.protocol': (target, args) => setOrReadLocationValue(target, args, 'protocol'),
  'Location.host': (target, args) => setOrReadLocationValue(target, args, 'host'),
  'Location.hostname': (target, args) => setOrReadLocationValue(target, args, 'hostname'),
  'Location.port': (target, args) => setOrReadLocationValue(target, args, 'port'),
  'Location.pathname': (target, args) => setOrReadLocationValue(target, args, 'pathname'),
  'Location.search': (target, args) => setOrReadLocationValue(target, args, 'search'),
  'Location.hash': (target, args) => setOrReadLocationValue(target, args, 'hash'),
  'Location.assign': (target, args) => {
    (target as LuaLocationFacade).engine.navigate(String(args[0] ?? ''));
  },
  'Location.replace': (target, args) => {
    (target as LuaLocationFacade).engine.navigate(String(args[0] ?? ''), { kind: 'replace' });
  },
  'Location.reload': (target) => (target as LuaLocationFacade).engine.reloadDocument(),

  'History.length': (target) => (target as any).length,
  'History.state': (target) => (target as any).state,
  'History.back': (target) => (target as any).back(),
  'History.forward': (target) => (target as any).forward(),
  'History.go': (target, args) => (target as any).go(Number(args[0] ?? 0)),
  'History.pushState': (target, args) => (target as any).pushState(
    args[0] as any, String(args[1] ?? ''), args[2] as string | undefined,
  ),
  'History.replaceState': (target, args) => (target as any).replaceState(
    args[0] as any, String(args[1] ?? ''), args[2] as string | undefined,
  ),

  'Navigator.userAgent': (target) => (target as any).userAgent,
  'Navigator.language': (target) => (target as any).language,
  'Navigator.languages': (target) => (target as any).languages,
  'Navigator.platform': (target) => (target as any).platform,
  'Navigator.sendBeacon': (target, args) => (target as any).sendBeacon(
    String(args[0] ?? ''), args[1] as string | null | undefined,
  ),

  'URL.href': (target, args) => setOrReadUrlValue(target, args, 'href'),
  'URL.origin': (target) => (target as LuaURLFacade).url.origin,
  'URL.searchParams': (target) => (target as LuaURLFacade).searchParams,
  'URL.protocol': (target, args) => setOrReadUrlValue(target, args, 'protocol'),
  'URL.username': (target, args) => setOrReadUrlValue(target, args, 'username'),
  'URL.password': (target, args) => setOrReadUrlValue(target, args, 'password'),
  'URL.host': (target, args) => setOrReadUrlValue(target, args, 'host'),
  'URL.hostname': (target, args) => setOrReadUrlValue(target, args, 'hostname'),
  'URL.port': (target, args) => setOrReadUrlValue(target, args, 'port'),
  'URL.pathname': (target, args) => setOrReadUrlValue(target, args, 'pathname'),
  'URL.search': (target, args) => setOrReadUrlValue(target, args, 'search'),
  'URL.hash': (target, args) => setOrReadUrlValue(target, args, 'hash'),
  'URL.toString': (target) => (target as LuaURLFacade).url.toString(),
  'URL.toJSON': (target) => (target as LuaURLFacade).url.toJSON(),

  'URLSearchParams.append': (target, args) => (target as LuaURLSearchParamsFacade).params.append(String(args[0] ?? ''), String(args[1] ?? '')),
  'URLSearchParams.delete': (target, args) => (target as LuaURLSearchParamsFacade).params.delete(String(args[0] ?? '')),
  'URLSearchParams.get': (target, args) => (target as LuaURLSearchParamsFacade).params.get(String(args[0] ?? '')),
  'URLSearchParams.getAll': (target, args) => boundedSearchParamsGetAll(
    (target as LuaURLSearchParamsFacade).params,
    String(args[0] ?? ''),
  ),
  'URLSearchParams.has': (target, args) => (target as LuaURLSearchParamsFacade).params.has(String(args[0] ?? '')),
  'URLSearchParams.keys': (target) => boundedSearchParamsList((target as LuaURLSearchParamsFacade).params, key => key),
  'URLSearchParams.values': (target) => boundedSearchParamsList((target as LuaURLSearchParamsFacade).params, (_key, value) => value),
  'URLSearchParams.entries': (target) => boundedSearchParamsEntries((target as LuaURLSearchParamsFacade).params),
  'URLSearchParams.set': (target, args) => (target as LuaURLSearchParamsFacade).params.set(String(args[0] ?? ''), String(args[1] ?? '')),
  'URLSearchParams.sort': (target) => (target as LuaURLSearchParamsFacade).params.sort(),
  'URLSearchParams.toString': (target) => (target as LuaURLSearchParamsFacade).params.toString(),

  'FormData.append': (target, args) => (target as LuaFormDataFacade).append(String(args[0] ?? ''), String(args[1] ?? '')),
  'FormData.delete': (target, args) => (target as LuaFormDataFacade).delete(String(args[0] ?? '')),
  'FormData.get': (target, args) => (target as LuaFormDataFacade).get(String(args[0] ?? '')),
  'FormData.getAll': (target, args) => (target as LuaFormDataFacade).getAll(String(args[0] ?? '')),
  'FormData.has': (target, args) => (target as LuaFormDataFacade).has(String(args[0] ?? '')),
  'FormData.keys': (target) => (target as LuaFormDataFacade).keys(),
  'FormData.values': (target) => (target as LuaFormDataFacade).values(),
  'FormData.entries': (target) => (target as LuaFormDataFacade).snapshotEntries(),
  'FormData.set': (target, args) => (target as LuaFormDataFacade).set(String(args[0] ?? ''), String(args[1] ?? '')),

  'Event.type': (target) => target.type,
  'Event.target': (target) => target.target,
  'Event.srcElement': (target) => target.srcElement,
  'Event.currentTarget': (target) => target.currentTarget,
  'Event.eventPhase': (target) => target.eventPhase,
  'Event.bubbles': (target) => target.bubbles,
  'Event.cancelable': (target) => target.cancelable,
  'Event.defaultPrevented': (target) => target.defaultPrevented,
  'Event.composedPath': (target, _args, context) => target.composedPath(MAX_LUA_HOST_SEQUENCE_LENGTH).map((item: any) =>
    item && typeof item === 'object' && item.__auroraWindowTarget ? context.windowFacade : item),
  'Event.key': (target) => target.key,
  'Event.code': (target) => target.code,
  'Event.repeat': (target) => target.repeat,
  'Event.altKey': (target) => target.altKey,
  'Event.ctrlKey': (target) => target.ctrlKey,
  'Event.shiftKey': (target) => target.shiftKey,
  'Event.metaKey': (target) => target.metaKey,
  'Event.clientX': (target) => target.clientX,
  'Event.clientY': (target) => target.clientY,
  'Event.pageX': (target) => target.pageX,
  'Event.pageY': (target) => target.pageY,
  'Event.button': (target) => target.button,
  'Event.buttons': (target) => target.buttons,
  'Event.deltaX': (target) => target.deltaX,
  'Event.deltaY': (target) => target.deltaY,
  'Event.deltaMode': (target) => target.deltaMode,
  'Event.data': (target) => target.data,
  'Event.inputType': (target) => target.inputType,
  'Event.detail': (target) => target.detail ?? 0,
  'Event.relatedTarget': (target) => target.relatedTarget,
  'HashChangeEvent.oldURL': (target) => (target as EngineHashChangeEvent).oldURL,
  'HashChangeEvent.newURL': (target) => (target as EngineHashChangeEvent).newURL,
  'PopStateEvent.state': (target) => (target as EnginePopStateEvent).state,
  'Event.preventDefault': (target) => target.preventDefault(),
  'Event.stopPropagation': (target) => target.stopPropagation(),
  'Event.stopImmediatePropagation': (target) => target.stopImmediatePropagation(),

  'MutationObserver.observe': (target, args) => {
    const observer = target as LuaMutationObserver;
    const node = args[0];
    const options = (args[1] ?? {}) as MutationOptions;
    if (!(node instanceof DomNode)) throw new Error('MutationObserver.observe expects a Node');
    const attributes = options.attributes ?? (!!options.attributeOldValue || options.attributeFilter !== undefined);
    const characterData = options.characterData ?? !!options.characterDataOldValue;
    if (!options.childList && !attributes && !characterData) {
      throw new Error('MutationObserver.observe requires childList, attributes, or characterData');
    }
    if ((options.attributeOldValue || options.attributeFilter !== undefined) && !attributes) {
      throw new Error('attributeOldValue and attributeFilter require attributes');
    }
    if (options.characterDataOldValue && !characterData) {
      throw new Error('characterDataOldValue requires characterData');
    }
    if (!observeMutations(observer.id, node, { ...options, attributes, characterData })) {
      throw new Error('MutationObserver is no longer active');
    }
  },
  'MutationObserver.disconnect': (target) => disconnectMutationObserver((target as LuaMutationObserver).id),
  'MutationObserver.takeRecords': (target) => takeMutationRecords((target as LuaMutationObserver).id).map(record => new LuaMutationRecord(record)),

  'MutationRecord.type': (target) => (target as LuaMutationRecord).snapshot.type,
  'MutationRecord.target': (target) => (target as LuaMutationRecord).snapshot.target,
  'MutationRecord.addedNodes': (target) => (target as LuaMutationRecord).snapshot.addedNodes,
  'MutationRecord.removedNodes': (target) => (target as LuaMutationRecord).snapshot.removedNodes,
  'MutationRecord.previousSibling': (target) => (target as LuaMutationRecord).snapshot.previousSibling,
  'MutationRecord.nextSibling': (target) => (target as LuaMutationRecord).snapshot.nextSibling,
  'MutationRecord.attributeName': (target) => (target as LuaMutationRecord).snapshot.attributeName,
  'MutationRecord.attributeNamespace': (target) => (target as LuaMutationRecord).snapshot.attributeNamespace,
  'MutationRecord.oldValue': (target) => (target as LuaMutationRecord).snapshot.oldValue,

  'Window.document': (_target, _args, context) => context.engine.document,
  'Window.innerWidth': (_target, _args, context) => context.engine.viewport.width,
  'Window.innerHeight': (_target, _args, context) => context.engine.viewport.height,
  'Window.outerWidth': (_target, _args, context) => context.engine.viewport.width,
  'Window.outerHeight': (_target, _args, context) => context.engine.viewport.height,
  'Window.devicePixelRatio': (_target, _args, context) => context.engine.dpr ?? 1,
  'Window.scrollX': (_target, _args, context) => context.engine.rootScroll.x,
  'Window.scrollY': (_target, _args, context) => context.engine.rootScroll.y,
  'Window.pageXOffset': (_target, _args, context) => context.engine.rootScroll.x,
  'Window.pageYOffset': (_target, _args, context) => context.engine.rootScroll.y,
  'Window.localStorage': (_target, _args, context) => context.engine.localStorageArea,
  'Window.sessionStorage': (_target, _args, context) => context.engine.sessionStorageArea,
  'Window.location': (_target, _args, context) => context.locationFacade,
  'Window.history': (_target, _args, context) => context.engine.sessionHistory,
  'Window.navigator': (_target, _args, context) => context.engine.navigator,
  'Window.performance': (_target, _args, context) => context.performanceFacade,
  'Window.localTime': target=>{requireWindowDataProfile(target);return new LuaLocalTimeSnapshot();},
  'Window.regexTest': (target,args)=>{requireWindowDataProfile(target);return testHostRegex(args[0],args[1]);},
  'Window.regexReplace': (target,args)=>{requireWindowDataProfile(target);return replaceHostRegex(args[0],args[1],args[2]);},
  'LocalTimeSnapshot.hours': target=>requireLocalTime(target).hours,
  'LocalTimeSnapshot.minutes': target=>requireLocalTime(target).minutes,
  'LocalTimeSnapshot.seconds': target=>requireLocalTime(target).seconds,
  'Window.createCanvasImageDataBytes':(_target,args,context)=>context.canvas2d.imageDataBytes(Number(args[0]),Number(args[1]),args[2] as Uint8Array<ArrayBuffer>),
  'Window.getWebGPU':(_target,_args,context)=>context.canvas2d.gpu().root,
  'Window.isWebAudioAvailable':(_target,_args,context)=>context.audio.available(),
  'Window.analyzeAudioFloat32':(_target,args,context)=>context.audio.analyzeFloat32(args[0] as Uint8Array<ArrayBuffer>,Number(args[1]),Number(args[2]),String(args[3])),
  'Window.compareAudioFloat32':(_target,args,context)=>context.audio.compareFloat32(args[0] as Uint8Array<ArrayBuffer>,args[1] as Uint8Array<ArrayBuffer>,Number(args[2])),
  'Window.createOfflineAudioContext':(_target,args,context)=>context.audio.createOffline(Number(args[0]),Number(args[1]),Number(args[2])),
  'Window.createAudioContext':(_target,args,context)=>context.audio.createLive(args[0]===undefined?undefined:Number(args[0])),
  'Window.createAudioBuffer':(_target,args,context)=>context.audio.createBuffer(Number(args[0]),Number(args[1]),Number(args[2])),
  'AudioContext.currentTime':target=>(target as LuaAudioContext).currentTime,
  'AudioContext.sampleRate':target=>(target as LuaAudioContext).sampleRate,
  'AudioContext.state':target=>(target as LuaAudioContext).stateName,
  'AudioContext.contextType':target=>(target as LuaAudioContext).contextType,
  'AudioContext.destination':target=>(target as LuaAudioContext).destination,
  'AudioContext.createGain':target=>(target as LuaAudioContext).createGain(),
  'AudioContext.createOscillator':target=>(target as LuaAudioContext).createOscillator(),
  'AudioContext.createBufferSource':target=>(target as LuaAudioContext).createBufferSource(),
  'AudioContext.createAnalyser':target=>(target as LuaAudioContext).createAnalyser(),
  'AudioContext.createBuffer':(target,args)=>(target as LuaAudioContext).createBuffer(Number(args[0]),Number(args[1]),Number(args[2])),
  'AudioContext.startRendering':target=>(target as LuaAudioContext).startRendering(),
  'AudioContext.decodeAudioData':(target,args)=>(target as LuaAudioContext).decodeAudioData(args[0] as Uint8Array<ArrayBuffer>),
  ...Object.fromEntries(['resume','suspend','close'].map(name=>['AudioContext.'+name,(target:any)=>target.lifecycle(name as 'resume'|'suspend'|'close')])),
  ...Object.fromEntries(['context','nodeType','gain','frequency','detune','playbackRate'].map(name=>['AudioNode.'+name,(target:any)=>target[name]])),
  'AudioNode.type':(target,args)=>args.length?(target.type=String(args[0])):target.type,
  'AudioNode.buffer':(target,args)=>args.length?(target.buffer=args[0]):target.buffer,
  'AudioNode.fftSize':(target,args)=>args.length?(target.fftSize=Number(args[0])):target.fftSize,
  'AudioNode.smoothingTimeConstant':(target,args)=>args.length?(target.smoothingTimeConstant=Number(args[0])):target.smoothingTimeConstant,
  'AudioNode.frequencyBinCount':target=>target.frequencyBinCount,
  'AudioNode.getByteFrequencyBytes':(target,args)=>target.getByteFrequencyBytes(Number(args[0])),
  'AudioNode.getFloatTimeDomainBytes':(target,args)=>target.getFloatTimeDomainBytes(Number(args[0])),
  'OfflineAudioCompletionEvent.renderedBuffer':target=>target.renderedBuffer,
  ...Object.fromEntries(['AudioContext','AudioNode'].flatMap(iface=>[
    [iface+'.addEventListener',(target:any,args:unknown[],context:LuaBindingContext)=>context.addEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2])],
    [iface+'.removeEventListener',(target:any,args:unknown[],context:LuaBindingContext)=>context.removeEventListener(target,String(args[0]),(args[1]??null) as LuaValue|null,args[2])],
  ])),
  'AudioNode.connect':(target,args)=>(target as LuaAudioNode).connect(args[0] as LuaAudioNode,args[1] as number|undefined,args[2] as number|undefined),
  'AudioNode.disconnect':target=>(target as LuaAudioNode).disconnect(),
  'AudioNode.start':(target,args)=>(target as LuaAudioNode).start(args[0] as number|undefined,args[1] as number|undefined,args[2] as number|undefined),
  'AudioNode.stop':(target,args)=>(target as LuaAudioNode).stop(args[0] as number|undefined),
  'AudioParam.value':(target,args)=>args.length?(target.value=Number(args[0])):target.value,
  'AudioParam.defaultValue':target=>(target as LuaAudioParam).defaultValue,
  ...Object.fromEntries(['setValueAtTime','linearRampToValueAtTime','exponentialRampToValueAtTime'].map(name=>['AudioParam.'+name,(target:any,args:unknown[])=>target.schedule(name,Number(args[0]),Number(args[1]))])),
  ...Object.fromEntries(['length','sampleRate','numberOfChannels','duration'].map(name=>['AudioBuffer.'+name,(target:any)=>target[name]])),
  'AudioBuffer.getChannelBytes':(target,args)=>(target as LuaAudioBuffer).getChannelBytes(Number(args[0])),
  'AudioBuffer.copyToChannelBytes':(target,args)=>(target as LuaAudioBuffer).copyToChannelBytes(args[0] as Uint8Array<ArrayBuffer>,Number(args[1]),args[2] as number|undefined),
  'Window.createMediaSource':(_target,_args,context)=>context.mediaStreams.create(),
  'Window.isMediaSourceTypeSupported':(_target,args,context)=>context.mediaStreams.isTypeSupported(String(args[0])),
  'Window.revokeMediaSourceURL':(_target,args,context)=>context.mediaStreams.revoke(String(args[0])),
  'Window.decodeBase64Loop':(_target,args,context)=>context.mediaStreams.decodeBase64(String(args[0]) as Base64LoopProfile,args[1] as string),
  'Window.setTimeout': (_target, args, context) => context.scheduleTimeout(args[0] as LuaValue, Number(args[1] ?? 0)),
  'Window.setInterval': (_target, args, context) => context.scheduleInterval(args[0] as LuaValue, Number(args[1] ?? 0)),
  'Window.queueMicrotask': (_target, args, context) => context.scheduleMicrotask(args[0] as LuaValue),
  'Window.clearTimeout': (_target, args, context) => context.clearTimer(Number(args[0] ?? 0)),
  'Window.clearInterval': (_target, args, context) => context.clearTimer(Number(args[0] ?? 0)),
  'Window.requestAnimationFrame': (_target, args, context) => context.scheduleRaf(args[0] as LuaValue),
  'Window.cancelAnimationFrame': (_target, args, context) => context.cancelRaf(Number(args[0] ?? 0)),
  'Window.scrollTo': (_target, args, context) => {
    const current = context.engine.rootScroll;
    context.engine.setRootScroll(
      args[0] == null ? current.x : Number(args[0]),
      args[1] == null ? current.y : Number(args[1]),
    );
  },
  'Window.scrollBy': (_target, args, context) => {
    const current = context.engine.rootScroll;
    context.engine.setRootScroll(
      current.x + Number(args[0] ?? 0),
      current.y + Number(args[1] ?? 0),
    );
  },

  'Console.log': (_target, args, context) => context.writeConsole('log', args as LuaValue[]),
  'Console.info': (_target, args, context) => context.writeConsole('info', args as LuaValue[]),
  'Console.warn': (_target, args, context) => context.writeConsole('warn', args as LuaValue[]),
  'Console.error': (_target, args, context) => context.writeConsole('error', args as LuaValue[]),
};

function locationUrl(target: unknown): URL | null {
  if (!(target instanceof LuaLocationFacade)) return null;
  try { return new URL(String(target.engine.currentUrl ?? 'about:blank')); }
  catch { return null; }
}

type MutableLocationComponent = 'href' | 'protocol' | 'host' | 'hostname' | 'port' | 'pathname' | 'search' | 'hash';

function setOrReadLocationValue(target: unknown, args: unknown[], property: MutableLocationComponent): string | void {
  const location = target as LuaLocationFacade;
  const url = locationUrl(target);
  if (args.length) {
    const value = String(args[0] ?? '');
    if (property === 'href') {
      location.engine.navigate(value);
      return;
    }
    if (!url) return;
    (url[property] as unknown as string) = value;
    location.engine.navigate(url.href);
    return;
  }
  if (property === 'href') return String(location.engine.currentUrl ?? 'about:blank');
  return url?.[property] ?? '';
}

type MutableURLComponent = 'href' | 'protocol' | 'username' | 'password' | 'host' | 'hostname' | 'port' | 'pathname' | 'search' | 'hash';

function setOrReadUrlValue(target: unknown, args: unknown[], property: MutableURLComponent): string | void {
  const url = (target as LuaURLFacade).url;
  if (args.length) {
    (url[property] as unknown as string) = String(args[0] ?? '');
    return;
  }
  return String(url[property]);
}

export function formatNodeName(node: DomNode): string {
  return node instanceof Element ? node.nodeName : node.nodeType === 3 ? '#text' : node.nodeType === 8 ? '#comment' : node.nodeType === 9 ? '#document' : node.nodeType === 11 ? '#document-fragment' : '#node';
}

export function makeEvent(type: string): EngineEvent {
  return new EngineEvent(type);
}
