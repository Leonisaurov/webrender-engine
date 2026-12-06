import { EngineEvent } from '../events/events';
import { DomNode, Element } from '../dom/nodes';
import { InlineStyleDeclaration } from '../css/styledecl';
import { Interpreter, LuaError } from './vendor/seis-tonos/interp.ts';
import { LuaTable, LuaUserdata, isFunction, isTable, isUserdata, type LuaValue } from './vendor/seis-tonos/luaValues.ts';
import { fromBytes, toBytes } from './vendor/seis-tonos/lexer.ts';
import {
  WEB_API_IMPLEMENTATIONS,
  findInterface,
  inheritedAttributes,
  inheritedOperations,
  interfaceForHost,
  type LuaBindingContext,
  type LuaConsoleFacade,
  type LuaWindowFacade,
} from './bindings';
import type { WebIDLArgument, WebIDLInterface } from '../scripting/web-idl';

interface ListenerRecord {
  target: DomNode | LuaWindowFacade;
  type: string;
  callback: LuaValue;
  capture: boolean;
  wrapper: (event: EngineEvent) => void;
  once: boolean;
}

interface TimerRecord {
  kind: 'timeout' | 'interval' | 'raf';
  callback: LuaValue;
}

interface WaitToken { readonly kind: 'task-wait'; readonly delay: number; }
interface TaskRecord { thread: LuaValue; timerId: number | null; }

/**
 * Source Lua execution for one HTML document, powered by the Seis Tonos
 * Lua 5.4 AST interpreter. Platform objects cross the boundary only as
 * opaque userdata and use Aurora's shared DOM and event objects.
 */
export class LuaScriptRuntime implements LuaBindingContext {
  readonly engine: any;
  readonly vm: Interpreter;
  readonly windowFacade: LuaWindowFacade;
  readonly consoleFacade: LuaConsoleFacade;
  private readonly objectHandles = new WeakMap<object, LuaUserdata>();
  private readonly interfaceMetatables = new Map<string, LuaTable>();
  private readonly listenerRecords = new Set<ListenerRecord>();
  private readonly timers = new Map<number, TimerRecord>();
  private readonly taskThreads = new Map<object, TaskRecord>();
  private disposed = false;

  constructor(engine: any) {
    this.engine = engine;
    this.vm = new Interpreter();
    this.vm.maxSteps = 250_000;
    this.vm.maxMillis = 1_000;
    this.vm.timeStride = 512;
    this.vm.maxDepth = 180;
    this.windowFacade = { __auroraLuaWindow: true };
    this.consoleFacade = { __auroraLuaConsole: true };
    this.installSandbox();
    this.installBindings();
    this.installGlobals();
  }

  /** Execute source text as Lua. No JavaScript translator or QuickJS call is involved. */
  execute(source: string, filename: string): boolean {
    if (this.disposed) return false;
    if (source.length > 1_000_000) {
      this.engine.reportError?.(new LuaError('Lua source exceeds the 1 MB document limit'), filename);
      return false;
    }
    try {
      this.vm.loadChunk(source, filename);
      return true;
    } catch (error) {
      this.engine.reportError?.(error, filename);
      if (!this.engine.reportError) this.engine.log?.(`[lua] ${String((error as Error)?.message ?? error)}`, 'error', 'page');
      return false;
    }
  }

  dispatchWindowEvent(event: EngineEvent): void {
    if (this.disposed) return;
    const saved = event.currentTarget;
    event.currentTarget = this.windowFacade;
    for (const record of [...this.listenerRecords]) {
      if (record.target !== this.windowFacade || record.type !== event.type) continue;
      record.wrapper(event);
    }
    event.currentTarget = saved;
  }

  hostToLua(value: unknown): LuaValue {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return toBytes(value);
    if (typeof value === 'boolean' || typeof value === 'number') return value;
    if (typeof value === 'bigint') return value;
    if (Array.isArray(value)) {
      const table = this.vm.newTable();
      for (let i = 0; i < value.length; i++) table.rawset(BigInt(i + 1), this.hostToLua(value[i]));
      return table;
    }
    if (typeof value === 'object') {
      const iface = interfaceForHost(value);
      if (!iface) throw new LuaError('Aurora refused to expose an unregistered host object to Lua');
      const existing = this.objectHandles.get(value);
      if (existing) return existing;
      const meta = this.interfaceMetatables.get(iface.name);
      if (!meta) throw new LuaError(`no Lua binding for ${iface.name}`);
      const handle = this.vm.newUserdata(value, meta);
      this.objectHandles.set(value, handle);
      return handle;
    }
    throw new LuaError(`cannot expose ${typeof value} to Lua`);
  }

  luaToHost(value: LuaValue, rawType: string): unknown {
    const nullable = rawType.endsWith('?');
    const type = nullable ? rawType.slice(0, -1) : rawType;
    if (value === null) {
      if (nullable || type === 'any' || type === 'EventListener' || type === 'Function') return null;
      throw new LuaError(`nil is not valid for Web IDL type ${rawType}`);
    }
    switch (type) {
      case 'any': return value;
      case 'DOMString':
        return typeof value === 'string' ? fromBytes(value) : fromBytes(this.vm.toStr(value));
      case 'boolean': return this.vm.truthy(value);
      case 'byte': return Number(value) << 24 >> 24;
      case 'unsigned short': return ((Number(value) % 65536) + 65536) % 65536;
      case 'long': return Number(value) | 0;
      case 'double':
        if (typeof value === 'bigint') throw new LuaError('a Lua integer cannot be converted to Web IDL double without an explicit cast');
        return Number(value);
      case 'Node':
      case 'Element':
      case 'Event': {
        if (!isUserdata(value)) throw new LuaError(`expected ${type} userdata`);
        const payload = value.payload;
        if (type === 'Node' && !(payload instanceof DomNode)) throw new LuaError('expected Node userdata');
        if (type === 'Element' && !(payload instanceof Element)) throw new LuaError('expected Element userdata');
        if (type === 'Event' && !(payload instanceof EngineEvent)) throw new LuaError('expected Event userdata');
        return payload;
      }
      case 'EventListener':
      case 'Function':
        if (!this.isCallableLuaValue(value)) throw new LuaError('expected a Lua function');
        return value;
      case 'EventListenerOptions':
        if (typeof value === 'boolean') return { capture: value };
        if (!isTable(value)) throw new LuaError('expected boolean or event listener options table');
        return {
          capture: this.vm.truthy(this.vm.index(value, 'capture')),
          once: this.vm.truthy(this.vm.index(value, 'once')),
        };
      case 'sequence<Node>':
      case 'sequence<Element>':
        if (!isTable(value)) throw new LuaError(`expected ${type}`);
        return value.arr.map((item) => this.luaToHost(item, type === 'sequence<Node>' ? 'Node' : 'Element'));
      default:
        throw new LuaError(`unsupported Web IDL conversion: ${rawType}`);
    }
  }

  addEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    if (!this.isCallableLuaValue(callback)) throw new LuaError('event listener must be a Lua function or callable value');
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const existing = [...this.listenerRecords].find((r) => r.target === target && r.type === type && r.callback === callback && r.capture === capture);
    if (existing) return;
    const record: ListenerRecord = {
      target: target as DomNode | LuaWindowFacade,
      type,
      callback,
      capture,
      once: !!options?.once,
      wrapper: (event) => {
        this.invokeCallback(callback, [event], `event:${type}`);
        if (record.once) this.removeListenerRecord(record);
      },
    };
    this.listenerRecords.add(record);
    if (target instanceof DomNode) target.addEventListener(type, record.wrapper, options);
  }

  removeEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const record = [...this.listenerRecords].find((r) => r.target === target && r.type === type && r.callback === callback && r.capture === capture);
    if (record) this.removeListenerRecord(record);
  }

  scheduleTimeout(callback: LuaValue, delay: number): number {
    return this.scheduleTimer('timeout', callback, delay);
  }

  scheduleInterval(callback: LuaValue, delay: number): number {
    return this.scheduleTimer('interval', callback, delay);
  }

  clearTimer(id: number): void {
    const record = this.timers.get(id);
    if (!record) return;
    if (record.kind === 'raf') this.engine.cancelRaf(id);
    else this.engine.clearTimer(id);
    this.timers.delete(id);
  }

  scheduleRaf(callback: LuaValue): number {
    if (!this.isCallableLuaValue(callback)) throw new LuaError('requestAnimationFrame expects a Lua function');
    let id = 0;
    id = this.engine.scheduleRaf((time: number) => {
      this.timers.delete(id);
      this.invokeCallback(callback, [time], 'requestAnimationFrame');
    });
    this.timers.set(id, { kind: 'raf', callback });
    return id;
  }

  cancelRaf(id: number): void {
    if (!this.timers.has(id)) return;
    this.engine.cancelRaf(id);
    this.timers.delete(id);
  }

  writeConsole(level: 'log' | 'info' | 'warn' | 'error', values: LuaValue[]): void {
    const parts = values.map((value) => fromBytes(this.vm.toStr(value)));
    this.engine.log?.(parts, level, 'page');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const record of [...this.listenerRecords]) this.removeListenerRecord(record);
    for (const [id, record] of this.timers) {
      if (record.kind === 'raf') this.engine.cancelRaf(id);
      else this.engine.clearTimer(id);
    }
    this.timers.clear();
    for (const task of this.taskThreads.values()) {
      if (task.timerId !== null) this.clearTimer(task.timerId);
      try { this.closeTask(task.thread); } catch { /* Closing a dead task is harmless. */ }
    }
    this.taskThreads.clear();
  }

  private installSandbox(): void {
    // The Seis Tonos interpreter installs a full stdlib. Remove OS, filesystem,
    // package loading, debug hooks, host GC emulation and dynamic source loading
    // until Aurora's origin/CSP policy can authorize them explicitly.
    for (const name of ['io', 'os', 'debug', 'package', 'require', 'dofile', 'loadfile', 'load', 'collectgarbage']) {
      this.vm.globals.rawset(name, null);
    }
    this.vm.expose('print', (values) => {
      this.writeConsole('log', values);
      return [];
    });
  }

  private installBindings(): void {
    for (const iface of findAllInterfaces()) {
      const meta = this.vm.newTable();
      meta.rawset('__name', iface.name);
      meta.rawset('__metatable', iface.name);
      const attributes = inheritedAttributes(iface);
      const operations = inheritedOperations(iface);
      const methodTable = this.vm.newTable();
      for (const operation of operations.values()) {
        this.vm.setNative(methodTable, operation.name, (callArgs) => {
          const handle = callArgs[0];
          if (!isUserdata(handle)) throw new LuaError(`${operation.name}: method receiver must be Aurora userdata`);
          const provided = callArgs.slice(1);
          const converted = this.convertArguments(operation.arguments, provided);
          const impl = WEB_API_IMPLEMENTATIONS[operation.implementation];
          if (!impl) throw new LuaError(`missing implementation ${operation.implementation}`);
          const result = impl(handle.payload, converted, this);
          return result === undefined ? [] : [this.hostToLua(result)];
        });
      }
      this.vm.setNative(meta, '__index', (callArgs) => {
        const handle = callArgs[0];
        const key = callArgs[1];
        if (!isUserdata(handle) || typeof key !== 'string') return [null];
        const attribute = attributes.get(fromBytes(key));
        if (attribute) {
          const getter = WEB_API_IMPLEMENTATIONS[attribute.getter];
          if (!getter) throw new LuaError(`missing getter ${attribute.getter}`);
          return [this.hostToLua(getter(handle.payload, [], this))];
        }
        if (operations.has(fromBytes(key))) return [methodTable.rawget(fromBytes(key))];
        if (iface.name === 'CSSStyleDeclaration') {
          return [this.hostToLua((handle.payload as InlineStyleDeclaration).getProp(fromBytes(key)))];
        }
        return [null];
      });
      this.vm.setNative(meta, '__newindex', (callArgs) => {
        const handle = callArgs[0];
        const key = callArgs[1];
        if (!isUserdata(handle) || typeof key !== 'string') throw new LuaError('invalid Aurora property assignment');
        const name = fromBytes(key);
        const attribute = attributes.get(name);
        if (attribute?.setter) {
          const setter = WEB_API_IMPLEMENTATIONS[attribute.setter];
          if (!setter) throw new LuaError(`missing setter ${attribute.setter}`);
          const converted = this.luaToHost(callArgs[2] ?? null, attribute.type);
          setter(handle.payload, [converted], this);
          return [];
        }
        if (iface.name === 'CSSStyleDeclaration') {
          const style = handle.payload as InlineStyleDeclaration;
          style.setProp(name, fromBytes(this.vm.toStr(callArgs[2] ?? null)));
          return [];
        }
        throw new LuaError(`cannot set readonly or unknown ${iface.name} property '${name}'`);
      });
      this.interfaceMetatables.set(iface.name, meta);
    }
  }

  private installGlobals(): void {
    const document = this.engine.document;
    if (document) this.vm.setGlobal('document', this.hostToLua(document));
    this.vm.setGlobal('window', this.hostToLua(this.windowFacade));
    this.vm.setGlobal('console', this.hostToLua(this.consoleFacade));

    const task = this.vm.newTable();
    this.vm.setNative(task, 'spawn', (args) => [this.spawnTask(args[0] ?? null, args.slice(1))]);
    const runtimeVm = this.vm;
    const wait = function* (this: Interpreter, args: LuaValue[]) {
      const delay = Math.max(0, Math.min(60_000, Number(args[0] ?? 0)));
      const token = this.newUserdata({ kind: 'task-wait', delay } satisfies WaitToken);
      const resumed = yield [token];
      return resumed;
    };
    this.vm.setNative(task, 'wait', wait.bind(runtimeVm));
    this.vm.setNative(task, 'cancel', (args) => {
      const thread = args[0];
      if (thread && typeof thread === 'object') this.cancelTask(thread);
      return [];
    });
    this.vm.setGlobal('task', task);

    this.vm.expose('setTimeout', (args) => [this.scheduleTimeout(args[0] ?? null, Number(args[1] ?? 0))]);
    this.vm.expose('setInterval', (args) => [this.scheduleInterval(args[0] ?? null, Number(args[1] ?? 0))]);
    this.vm.expose('clearTimeout', (args) => { this.clearTimer(Number(args[0] ?? 0)); return []; });
    this.vm.expose('clearInterval', (args) => { this.clearTimer(Number(args[0] ?? 0)); return []; });
    this.vm.expose('requestAnimationFrame', (args) => [this.scheduleRaf(args[0] ?? null)]);
    this.vm.expose('cancelAnimationFrame', (args) => { this.cancelRaf(Number(args[0] ?? 0)); return []; });
  }

  private convertArguments(definitions: readonly WebIDLArgument[], values: LuaValue[]): unknown[] {
    const output: unknown[] = [];
    for (let i = 0; i < definitions.length; i++) {
      const definition = definitions[i];
      if (definition.variadic) {
        for (const value of values.slice(i)) output.push(this.luaToHost(value, definition.type));
        break;
      }
      const supplied = i < values.length;
      if (!supplied && definition.optional) {
        output.push(undefined);
        continue;
      }
      output.push(this.luaToHost(supplied ? values[i] : null, definition.type));
    }
    return output;
  }

  private scheduleTimer(kind: 'timeout' | 'interval', callback: LuaValue, delay: number): number {
    if (!this.isCallableLuaValue(callback)) throw new LuaError(`${kind} expects a Lua function`);
    let id = 0;
    const invoke = () => {
      if (this.disposed) return;
      if (kind === 'timeout') this.timers.delete(id);
      this.invokeCallback(callback, [], kind);
    };
    id = kind === 'timeout'
      ? this.engine.scheduleTimeout(invoke, Math.max(0, Math.min(60_000, delay || 0)))
      : this.engine.scheduleInterval(invoke, Math.max(1, Math.min(60_000, delay || 1)));
    this.timers.set(id, { kind, callback });
    return id;
  }

  private invokeCallback(callback: LuaValue, args: unknown[], source: string): void {
    if (this.disposed) return;
    const values = args.map((arg) => this.hostToLua(arg));
    try {
      this.vm.beginRun();
      this.vm.callValue(callback, values);
    } catch (error) {
      this.engine.reportError?.(error, `lua:${source}`);
      if (!this.engine.reportError) this.engine.log?.(`[lua] ${String((error as Error)?.message ?? error)}`, 'error', 'page');
    }
  }

  private removeListenerRecord(record: ListenerRecord): void {
    if (!this.listenerRecords.delete(record)) return;
    if (record.target instanceof DomNode) {
      record.target.removeEventListener(record.type, record.wrapper, { capture: record.capture });
    }
  }

  private isCallableLuaValue(value: LuaValue): boolean {
    return isFunction(value) || this.vm.metaOf(value, '__call') !== null;
  }

  private spawnTask(callback: LuaValue, args: LuaValue[]): LuaValue {
    if (!this.isCallableLuaValue(callback)) throw new LuaError('task.spawn expects a Lua function');
    const coroutines = this.vm.getGlobal('coroutine');
    const create = this.vm.index(coroutines, 'create');
    const resume = this.vm.index(coroutines, 'resume');
    const [thread] = this.vm.callValue(create, [callback]);
    if (!thread || typeof thread !== 'object') throw new LuaError('could not create Lua coroutine');
    const task: TaskRecord = { thread, timerId: null };
    const step = (send: LuaValue[] = args) => {
      if (this.disposed) return;
      task.timerId = null;
      this.vm.beginRun();
      const result = this.vm.callValue(resume, [thread, ...send]);
      if (!this.vm.truthy(result[0] ?? null)) {
        this.engine.reportError?.(result[1] ?? new LuaError('Lua task failed'), 'lua:task');
        this.taskThreads.delete(thread as object);
        return;
      }
      const statusFn = this.vm.index(coroutines, 'status');
      const [status] = this.vm.callValue(statusFn, [thread]);
      if (status === 'dead') {
        this.taskThreads.delete(thread as object);
        return;
      }
      const yielded = result[1];
      const token = isUserdata(yielded) ? yielded.payload as Partial<WaitToken> : null;
      const delay = token?.kind === 'task-wait' ? token.delay : 0;
      const timerId = this.engine.scheduleTimeout(() => {
        this.timers.delete(timerId);
        task.timerId = null;
        step(token?.kind === 'task-wait' ? [true] : []);
      }, delay);
      this.timers.set(timerId, { kind: 'timeout', callback });
      task.timerId = timerId;
    };
    this.taskThreads.set(thread as object, task);
    const startId = this.engine.scheduleTimeout(() => {
      this.timers.delete(startId);
      task.timerId = null;
      step();
    }, 0);
    this.timers.set(startId, { kind: 'timeout', callback });
    task.timerId = startId;
    return thread;
  }

  private cancelTask(thread: LuaValue): void {
    if (typeof thread !== 'object' || thread === null || !this.taskThreads.has(thread)) return;
    const task = this.taskThreads.get(thread)!;
    this.taskThreads.delete(thread);
    if (task.timerId !== null) this.clearTimer(task.timerId);
    const close = this.vm.index(this.vm.getGlobal('coroutine'), 'close');
    this.vm.callValue(close, [thread]);
  }

  private closeTask(thread: LuaValue): void {
    const close = this.vm.index(this.vm.getGlobal('coroutine'), 'close');
    this.vm.callValue(close, [thread]);
  }
}

function findAllInterfaces(): WebIDLInterface[] {
  return ['EventTarget', 'Node', 'Document', 'Element', 'DOMTokenList', 'CSSStyleDeclaration', 'Event', 'Window', 'Console']
    .map((name) => findInterface(name))
    .filter((iface): iface is WebIDLInterface => !!iface);
}
