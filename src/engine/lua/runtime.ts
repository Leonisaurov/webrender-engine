// Lua page scripts execute in the official Lua 5.4.9 C VM compiled to Wasm.
// The vendored Seis Tonos interpreter remains a differential reference only.
import { EngineEvent } from '../events/events';
import { DomNode, Element } from '../dom/nodes';
import { InlineStyleDeclaration } from '../css/styledecl';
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
import type { LuaValue } from './vendor/seis-tonos/luaValues';

interface LuaWasmModule {
  [name: string]: any;
  HEAPU8: Uint8Array;
  HEAPU32: Uint32Array;
  HEAP32: Int32Array;
  UTF8ToString(pointer: number, maxBytes?: number): string;
  stringToUTF8(value: string, pointer: number, maxBytes: number): void;
  lengthBytesUTF8(value: string): number;
}

interface ListenerRecord {
  target: DomNode | LuaWindowFacade;
  type: string;
  callback: LuaFunctionToken;
  capture: boolean;
  wrapper: (event: EngineEvent) => void;
  once: boolean;
}

interface TimerRecord {
  kind: 'timeout' | 'interval' | 'raf';
  callback: LuaFunctionToken;
}

interface LuaFunctionToken {
  readonly __auroraLuaFunction: true;
  readonly pointer: number;
  readonly reference: number;
  activeCalls: number;
  retainedUses: number;
}

interface LuaTaskRecord {
  thread: number;
  threadReference: number;
  callback: LuaFunctionToken;
  timerId: number | null;
  initialArgumentCount: number;
}

interface DeferredLuaCallback {
  invoke(): void;
  release(): void;
}

const LUA_TNIL = 0;
const LUA_TNUMBER = 3;
const LUA_TSTRING = 4;
const LUA_TTABLE = 5;
const LUA_TFUNCTION = 6;
const LUA_TUSERDATA = 7;
const LUA_TTHREAD = 8;
const LUA_OK = 0;
const LUA_YIELD = 1;
const MAX_DEFERRED_CALLBACK_QUEUE = 1024;
const MAX_DEFERRED_CALLBACKS_PER_FLUSH = 64;
const MAX_DEFERRED_CALLBACK_FLUSH_MS = 25;

const OP_PRINT = -1001;
const OP_TASK_SPAWN = -1002;
const OP_TASK_CANCEL = -1003;
const OP_GLOBAL_SET_TIMEOUT = -1004;
const OP_GLOBAL_SET_INTERVAL = -1005;
const OP_GLOBAL_CLEAR_TIMER = -1006;
const OP_GLOBAL_RAF = -1007;
const OP_GLOBAL_CANCEL_RAF = -1008;

const INSTRUCTION_GUARD_SOURCE = `
do
  local budget_hit = __aurora_budget_hit
  __aurora_budget_hit = nil
  local raw_pcall, raw_xpcall = pcall, xpcall
  local raw_resume = coroutine.resume
  local pack, unpack = table.pack, table.unpack
  local gsub = string.gsub
  local select, lua_type = select, type
  local function guard(result)
    if budget_hit() then error("Lua instruction budget exceeded", 0) end
    return unpack(result, 1, result.n)
  end
  pcall = function(...) return guard(pack(raw_pcall(...))) end
  xpcall = function(...) return guard(pack(raw_xpcall(...))) end
  coroutine.resume = function(...)
    if select("#", ...) == 0 then
      error("bad argument #1 to 'coroutine.resume' (thread expected, got no value)", 0)
    end
    local thread = select(1, ...)
    if lua_type(thread) ~= "thread" then
      error("bad argument #1 to 'coroutine.resume' (thread expected, got " .. lua_type(thread) .. ")", 0)
    end
    local result = pack(raw_pcall(raw_resume, ...))
    if not result[1] then
      local message = tostring(result[2])
      message = gsub(message, "^.-: bad argument", "bad argument", 1)
      message = gsub(message, "'raw_resume'", "'coroutine.resume'", 1)
      error(message, 0)
    end
    return guard(pack(unpack(result, 2, result.n)))
  end
end
`;

const TASK_BOOTSTRAP_SOURCE = `
task.wait = function(delay)
  local milliseconds = tonumber(delay) or 0
  if milliseconds < 0 then milliseconds = 0 end
  if milliseconds > 60000 then milliseconds = 60000 end
  return coroutine.yield({ __aurora_task_wait = true, delay = milliseconds })
end
`;

/**
 * One official Lua 5.4.9 VM and one isolated Wasm memory per HTML document.
 * DOM objects cross into Lua as canonical full userdata with opaque handles.
 */
export class LuaScriptRuntime implements LuaBindingContext {
  readonly engine: any;
  readonly windowFacade: LuaWindowFacade = { __auroraLuaWindow: true };
  readonly consoleFacade: LuaConsoleFacade = { __auroraLuaConsole: true };
  private module: LuaWasmModule | null = null;
  private state = 0;
  private readonly interfaces: WebIDLInterface[];
  private readonly interfaceIds = new Map<string, number>();
  private readonly interfaceById = new Map<number, WebIDLInterface>();
  private readonly operationIds = new Map<string, number>();
  private readonly operationsById = new Map<number, WebIDLInterface['operations'][number]>();
  private readonly objectHandles = new WeakMap<object, number>();
  private readonly objectsByHandle = new Map<number, object>();
  private readonly objectHandleReferences = new Map<number, number>();
  private readonly functionTokens = new Map<number, LuaFunctionToken>();
  private readonly listenerRecords = new Set<ListenerRecord>();
  private readonly timers = new Map<number, TimerRecord>();
  private readonly tasks = new Map<number, LuaTaskRecord>();
  private readonly functionFrames: Array<Set<LuaFunctionToken>> = [];
  private readonly deferredCallbacks: DeferredLuaCallback[] = [];
  private nextObjectHandle = 1;
  private running = false;
  private flushingDeferred = false;
  private disposed = false;

  private constructor(engine: any) {
    this.engine = engine;
    this.interfaces = findAllInterfaces();
    let nextInterfaceId = 1;
    let nextOperationId = 1;
    for (const iface of this.interfaces) {
      this.interfaceIds.set(iface.name, nextInterfaceId);
      this.interfaceById.set(nextInterfaceId, iface);
      nextInterfaceId++;
      for (const operation of inheritedOperations(iface).values()) {
        if (this.operationIds.has(operation.implementation)) continue;
        this.operationIds.set(operation.implementation, nextOperationId);
        this.operationsById.set(nextOperationId, operation);
        nextOperationId++;
      }
    }
  }

  static async create(engine: any): Promise<LuaScriptRuntime> {
    const runtime = new LuaScriptRuntime(engine);
    try {
      await runtime.initialize();
      return runtime;
    } catch (error) {
      try { runtime.dispose(); } catch { /* Preserve the initialization failure. */ }
      throw error;
    }
  }

  /** Execute source text directly with the official Lua VM. */
  execute(source: string, filename: string): boolean {
    if (this.disposed || !this.module || !this.state) return false;
    if (source.length > 1_000_000) {
      this.reportLuaError(new Error('Lua source exceeds the 1 MB document limit'), filename);
      return false;
    }
    return this.withVmCall(() => this.executeSource(source, filename));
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
    // The official adapter pushes host objects through pushHostValue at the
    // active C stack boundary. This method exists for the shared IDL context.
    if (value && typeof value === 'object' && !Array.isArray(value) && !interfaceForHost(value)) {
      throw new Error('Aurora refused to expose an unregistered host object to Lua');
    }
    return value as unknown as LuaValue;
  }

  luaToHost(value: LuaValue, _rawType: string): unknown {
    return value;
  }

  addEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    const fn = this.requireFunctionToken(callback);
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const existing = [...this.listenerRecords].find((record) =>
      record.target === target && record.type === type && record.callback.pointer === fn.pointer && record.capture === capture);
    if (existing) return;
    this.retainFunction(fn);
    const record: ListenerRecord = {
      target: target as DomNode | LuaWindowFacade,
      type,
      callback: fn,
      capture,
      once: !!options?.once,
      wrapper: (event) => {
        this.invokeCallback(fn, [event], `event:${type}`);
        if (record.once) this.removeListenerRecord(record);
      },
    };
    this.listenerRecords.add(record);
    if (target instanceof DomNode) target.addEventListener(type, record.wrapper, options);
  }

  removeEventListener(target: unknown, type: string, callback: LuaValue | null, options: any): void {
    if (callback === null) return;
    const fn = this.requireFunctionToken(callback);
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    const record = [...this.listenerRecords].find((candidate) =>
      candidate.target === target && candidate.type === type && candidate.callback.pointer === fn.pointer && candidate.capture === capture);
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
    this.releaseFunction(record.callback);
  }

  scheduleRaf(callback: LuaValue): number {
    const fn = this.requireFunctionToken(callback);
    this.retainFunction(fn);
    let id = 0;
    id = this.engine.scheduleRaf((time: number) => {
      this.timers.delete(id);
      try {
        this.invokeCallback(fn, [time], 'requestAnimationFrame');
      } finally {
        this.releaseFunction(fn);
      }
    });
    this.timers.set(id, { kind: 'raf', callback: fn });
    return id;
  }

  cancelRaf(id: number): void {
    const record = this.timers.get(id);
    if (!record || record.kind !== 'raf') return;
    this.engine.cancelRaf(id);
    this.timers.delete(id);
    this.releaseFunction(record.callback);
  }

  writeConsole(level: 'log' | 'info' | 'warn' | 'error', values: LuaValue[]): void {
    this.engine.log?.(values.map((value) => String(value)), level, 'page');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const record of [...this.listenerRecords]) this.removeListenerRecord(record);
    for (const [id, record] of this.timers) {
      if (record.kind === 'raf') this.engine.cancelRaf(id);
      else this.engine.clearTimer(id);
      this.releaseFunction(record.callback);
    }
    this.timers.clear();
    for (const task of [...this.tasks.values()]) this.closeTask(task);
    this.tasks.clear();
    for (const pending of this.deferredCallbacks.splice(0)) pending.release();
    if (this.module && this.state) this.module._aurora_lua_close(this.state);
    this.state = 0;
    this.module = null;
    this.objectsByHandle.clear();
    this.objectHandleReferences.clear();
    this.functionTokens.clear();
  }

  private async initialize(): Promise<void> {
    const nodeProcess = (globalThis as any).process;
    const wasmBase = nodeProcess?.cwd ? `${nodeProcess.cwd()}/public/lua-wasm/` : '/lua-wasm/';
    const moduleUrl = nodeProcess?.cwd
      ? `file://${nodeProcess.cwd().split('/').map((part: string) => encodeURIComponent(part)).join('/')}/public/lua-wasm/aurora-lua.js`
      : '/lua-wasm/aurora-lua.js';
    const imported = await import(moduleUrl);
    const module = await (imported.default as any)({
      locateFile: (path: string) => path.endsWith('.wasm') ? `${wasmBase}${path}` : path,
      auroraWebDispatch: (state: number, operation: number) => this.dispatchHostCall(state, operation),
      auroraWebIndex: (state: number, interfaceId: number) => this.dispatchHostIndex(state, interfaceId),
      auroraWebNewIndex: (state: number, interfaceId: number) => this.dispatchHostNewIndex(state, interfaceId),
      auroraRetainHandle: (_state: number, handleId: number) => this.retainObjectHandle(handleId),
      auroraReleaseHandle: (_state: number, handleId: number) => this.releaseObjectHandle(handleId),
      print: () => {},
      printErr: () => {},
    }) as LuaWasmModule;
    this.module = module;
    this.state = module._aurora_lua_create();
    if (!this.state) throw new Error('Lua 5.4.9 could not create a quota-limited state');
    for (const iface of this.interfaces) {
      const interfaceId = this.interfaceIds.get(iface.name)!;
      this.withCString(iface.name, (name) => {
        if (!module._aurora_lua_register_interface(this.state, name, interfaceId)) {
          throw new Error(`could not register Lua interface ${iface.name}`);
        }
      });
    }
    this.installGlobals();
    if (!this.executeSource(INSTRUCTION_GUARD_SOURCE, '<aurora-lua-guard>')) {
      throw new Error('could not install the Lua instruction guard');
    }
    if (!this.executeSource(TASK_BOOTSTRAP_SOURCE, '<aurora-task-bootstrap>')) {
      throw new Error('could not install the Aurora task API');
    }
  }

  private installGlobals(): void {
    this.registerGlobal('print', OP_PRINT);
    this.registerGlobal('setTimeout', OP_GLOBAL_SET_TIMEOUT);
    this.registerGlobal('setInterval', OP_GLOBAL_SET_INTERVAL);
    this.registerGlobal('clearTimeout', OP_GLOBAL_CLEAR_TIMER);
    this.registerGlobal('clearInterval', OP_GLOBAL_CLEAR_TIMER);
    this.registerGlobal('requestAnimationFrame', OP_GLOBAL_RAF);
    this.registerGlobal('cancelAnimationFrame', OP_GLOBAL_CANCEL_RAF);

    const module = this.module!;
    const state = this.state;
    module._lua_createtable(state, 0, 3);
    const tableIndex = module._lua_gettop(state);
    this.withCString('spawn', (name) => module._aurora_lua_register_table_method(state, tableIndex, name, OP_TASK_SPAWN));
    this.withCString('cancel', (name) => module._aurora_lua_register_table_method(state, tableIndex, name, OP_TASK_CANCEL));
    this.withCString('task', (name) => module._lua_setglobal(state, name));

    if (this.engine.document) this.setGlobal('document', this.engine.document);
    this.setGlobal('window', this.windowFacade);
    this.setGlobal('console', this.consoleFacade);
  }

  private registerGlobal(name: string, operation: number): void {
    const module = this.module!;
    this.withCString(name, (pointer) => module._aurora_lua_register_global(this.state, pointer, operation));
  }

  private setGlobal(name: string, value: unknown): void {
    const module = this.module!;
    this.pushHostValue(this.state, value);
    this.withCString(name, (pointer) => module._lua_setglobal(this.state, pointer));
  }

  private executeSource(source: string, filename: string): boolean {
    const module = this.module!;
    const bytes = new TextEncoder().encode(source);
    const sourcePointer = module._malloc(bytes.length || 1);
    if (!sourcePointer) throw new Error('Lua source allocation failed');
    module.HEAPU8.set(bytes, sourcePointer);
    let status = LUA_OK;
    try {
      const chunkName = filename.startsWith('@') || filename.startsWith('=') ? filename : `@${filename}`;
      this.withCString(chunkName, (chunkNamePointer) => {
        status = module._aurora_lua_execute(this.state, sourcePointer, bytes.length, chunkNamePointer);
      });
      if (status !== LUA_OK) {
        const message = this.readLuaString(this.state, -1) ?? `Lua returned error status ${status}`;
        this.reportLuaError(new Error(message), filename);
        return false;
      }
      return true;
    } finally {
      module._free(sourcePointer);
      module._lua_settop(this.state, 0);
    }
  }

  private dispatchHostCall(state: number, operationId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      return this.withFunctionFrame(() => {
        if (operationId === OP_PRINT) return this.dispatchPrint(state);
        if (operationId === OP_TASK_SPAWN) return this.dispatchTaskSpawn(state);
        if (operationId === OP_TASK_CANCEL) return this.dispatchTaskCancel(state);
        if (operationId === OP_GLOBAL_SET_TIMEOUT) return this.dispatchGlobalTimer(state, 'timeout');
        if (operationId === OP_GLOBAL_SET_INTERVAL) return this.dispatchGlobalTimer(state, 'interval');
        if (operationId === OP_GLOBAL_CLEAR_TIMER) {
          this.clearTimer(this.readInteger(state, 1));
          return 0;
        }
        if (operationId === OP_GLOBAL_RAF) return this.dispatchGlobalRaf(state);
        if (operationId === OP_GLOBAL_CANCEL_RAF) {
          this.cancelRaf(this.readInteger(state, 1));
          return 0;
        }

        const operation = this.operationsById.get(operationId);
        if (!operation) throw new Error(`unknown Aurora Lua operation ${operationId}`);
        const receiver = this.readHostObject(state, 1, undefined);
        const args = this.convertArguments(state, operation.arguments, 2);
        const implementation = WEB_API_IMPLEMENTATIONS[operation.implementation];
        if (!implementation) throw new Error(`missing implementation ${operation.implementation}`);
        const result = implementation(receiver, args, this);
        if (result === undefined || operation.returns === 'void') return 0;
        this.pushHostValue(state, result);
        return 1;
      });
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchHostIndex(state: number, interfaceId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      const iface = this.interfaceById.get(interfaceId);
      if (!iface) throw new Error(`unknown Lua interface ${interfaceId}`);
      const target = this.readHostObject(state, 1, iface.name);
      const key = this.readLuaString(state, 2) ?? '';
      const attribute = inheritedAttributes(iface).get(key);
      if (attribute) {
        const getter = WEB_API_IMPLEMENTATIONS[attribute.getter];
        if (!getter) throw new Error(`missing getter ${attribute.getter}`);
        this.pushHostValue(state, getter(target, [], this));
        return 1;
      }
      const operation = inheritedOperations(iface).get(key);
      if (operation) {
        const operationId = this.operationIds.get(operation.implementation);
        if (operationId === undefined) throw new Error(`missing operation id ${operation.implementation}`);
        this.module._aurora_lua_push_method(state, operationId);
        return 1;
      }
      if (iface.name === 'CSSStyleDeclaration') {
        const style = target as InlineStyleDeclaration;
        this.pushHostValue(state, style.getProp(key));
        return 1;
      }
      this.module._lua_pushnil(state);
      return 1;
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchHostNewIndex(state: number, interfaceId: number): number {
    if (this.disposed || !this.module) return -1;
    try {
      const iface = this.interfaceById.get(interfaceId);
      if (!iface) throw new Error(`unknown Lua interface ${interfaceId}`);
      const target = this.readHostObject(state, 1, iface.name);
      const key = this.readLuaString(state, 2) ?? '';
      const attribute = inheritedAttributes(iface).get(key);
      if (attribute?.setter) {
        const setter = WEB_API_IMPLEMENTATIONS[attribute.setter];
        if (!setter) throw new Error(`missing setter ${attribute.setter}`);
        const value = this.readLuaArgument(state, 3, attribute.type);
        setter(target, [value], this);
        return 0;
      }
      if (iface.name === 'CSSStyleDeclaration') {
        const style = target as InlineStyleDeclaration;
        style.setProp(key, this.readLuaString(state, 3) ?? '');
        return 0;
      }
      throw new Error(`cannot set readonly or unknown ${iface.name} property '${key}'`);
    } catch (error) {
      this.pushLuaError(state, error);
      return -1;
    }
  }

  private dispatchPrint(state: number): number {
    const count = this.module!._lua_gettop(state);
    const values: LuaValue[] = [];
    for (let index = 1; index <= count; index++) values.push(this.formatLuaValue(state, index) as unknown as LuaValue);
    this.writeConsole('log', values);
    return 0;
  }

  private dispatchGlobalTimer(state: number, kind: 'timeout' | 'interval'): number {
    const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    const delay = this.module!._lua_gettop(state) >= 2 ? this.readInteger(state, 2) : 0;
    const id = kind === 'timeout' ? this.scheduleTimeout(callback, delay) : this.scheduleInterval(callback, delay);
    this.pushHostValue(state, id);
    return 1;
  }

  private dispatchGlobalRaf(state: number): number {
    const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    this.pushHostValue(state, this.scheduleRaf(callback));
    return 1;
  }

  private dispatchTaskSpawn(state: number): number {
    const module = this.module!;
    const argumentCount = module._lua_gettop(state);
    const callback = this.readLuaArgument(state, 1, 'Function') as LuaValue;
    const fn = this.requireFunctionToken(callback);
    this.retainFunction(fn);

    const thread = module._lua_newthread(state);
    const threadReference = module._aurora_lua_reference(state, -1);
    const initialArgumentCount = Math.max(0, argumentCount - 1);
    module._lua_settop(state, argumentCount);
    module._aurora_lua_push_reference(state, fn.reference);
    for (let index = 2; index <= argumentCount; index++) module._lua_pushvalue(state, index);
    module._lua_xmove(state, thread, initialArgumentCount + 1);

    const task: LuaTaskRecord = {
      thread,
      threadReference,
      callback: fn,
      timerId: null,
      initialArgumentCount,
    };
    this.tasks.set(thread, task);
    this.scheduleTask(task, 0, false);
    module._lua_rawgeti(state, this.registryIndex(), BigInt(threadReference));
    return 1;
  }

  private dispatchTaskCancel(state: number): number {
    const thread = this.module!._lua_tothread(state, 1) as number;
    const task = thread ? this.tasks.get(thread) : undefined;
    if (task) this.closeTask(task);
    this.module!._lua_pushboolean(state, task ? 1 : 0);
    return 1;
  }

  private scheduleTask(task: LuaTaskRecord, delay: number, resumeWithTrue: boolean): void {
    task.timerId = this.engine.scheduleTimeout(() => {
      task.timerId = null;
      this.runTask(task, resumeWithTrue);
    }, Math.max(0, Math.min(60_000, delay)));
  }

  private runTask(task: LuaTaskRecord, resumeWithTrue: boolean): void {
    if (this.disposed || !this.module || !this.tasks.has(task.thread)) return;
    this.withVmCall(() => {
      const module = this.module!;
      const resultCountPointer = module._malloc(4);
      if (!resultCountPointer) {
        this.failTask(task, new Error('Lua coroutine result allocation failed'));
        return;
      }
      module.HEAPU32[resultCountPointer >> 2] = 0;
      if (resumeWithTrue) module._lua_pushboolean(task.thread, 1);
      const argumentCount = resumeWithTrue ? 1 : task.initialArgumentCount;
      task.initialArgumentCount = 0;
      let status: number;
      let resultCount: number;
      try {
        status = module._aurora_lua_resume(task.thread, this.state, argumentCount, resultCountPointer);
        resultCount = module.HEAPU32[resultCountPointer >> 2];
      } finally {
        module._free(resultCountPointer);
      }

      if (status === LUA_YIELD) {
        const delay = this.readTaskWaitDelay(task.thread, resultCount);
        module._lua_settop(task.thread, 0);
        this.scheduleTask(task, delay ?? 0, delay !== null);
      } else if (status === LUA_OK) {
        module._lua_settop(task.thread, 0);
        this.finishTask(task);
      } else {
        const message = this.readLuaString(task.thread, -1) ?? `Lua coroutine failed with status ${status}`;
        module._lua_settop(task.thread, 0);
        this.failTask(task, new Error(message));
      }
    });
  }

  private readTaskWaitDelay(thread: number, resultCount: number): number | null {
    const module = this.module!;
    if (resultCount < 1) return 0;
    const top = module._lua_gettop(thread);
    const firstResult = top - resultCount + 1;
    if (module._lua_type(thread, firstResult) !== LUA_TTABLE) return 0;
    const savedTop = top;
    this.pushLuaString(thread, '__aurora_task_wait');
    module._lua_rawget(thread, firstResult);
    const isWait = !!module._lua_toboolean(thread, -1);
    module._lua_settop(thread, savedTop);
    if (!isWait) return 0;
    this.pushLuaString(thread, 'delay');
    module._lua_rawget(thread, firstResult);
    const delay = Number(module._lua_tonumberx(thread, -1, 0));
    module._lua_settop(thread, savedTop);
    return Math.max(0, Math.min(60_000, delay || 0));
  }

  private finishTask(task: LuaTaskRecord): void {
    this.tasks.delete(task.thread);
    this.module?._aurora_lua_unref(this.state, task.threadReference);
    this.releaseFunction(task.callback);
  }

  private failTask(task: LuaTaskRecord, error: unknown): void {
    this.engine.reportError?.(error, 'lua:task');
    this.finishTask(task);
  }

  private closeTask(task: LuaTaskRecord): void {
    if (task.timerId !== null) this.engine.clearTimer(task.timerId);
    task.timerId = null;
    this.tasks.delete(task.thread);
    if (this.module && this.state) {
      this.module._aurora_lua_close_thread(task.thread, this.state);
      this.module._aurora_lua_unref(this.state, task.threadReference);
    }
    this.releaseFunction(task.callback);
  }

  private convertArguments(state: number, definitions: readonly WebIDLArgument[], firstIndex: number): unknown[] {
    const module = this.module!;
    const providedCount = module._lua_gettop(state) - firstIndex + 1;
    const output: unknown[] = [];
    for (let offset = 0; offset < definitions.length; offset++) {
      const definition = definitions[offset];
      const index = firstIndex + offset;
      if (definition.variadic) {
        for (let item = index; item < firstIndex + providedCount; item++) {
          output.push(this.readLuaArgument(state, item, definition.type));
        }
        break;
      }
      const supplied = offset < providedCount;
      if (!supplied && definition.optional) {
        output.push(undefined);
        continue;
      }
      output.push(this.readLuaArgument(state, index, definition.type));
    }
    return output;
  }

  private readLuaArgument(state: number, index: number, rawType: string): unknown {
    const module = this.module!;
    const nullable = rawType.endsWith('?');
    const type = nullable ? rawType.slice(0, -1) : rawType;
    const luaType = module._lua_type(state, index);
    if (luaType === LUA_TNIL) {
      if (nullable || type === 'any' || type === 'EventListener' || type === 'Function') {
        return type === 'any' ? 'nil' : null;
      }
      throw new Error(`nil is not valid for Web IDL type ${rawType}`);
    }
    switch (type) {
      case 'any':
        return this.formatLuaValue(state, index);
      case 'DOMString':
        return this.formatLuaValue(state, index);
      case 'boolean':
        return !!module._lua_toboolean(state, index);
      case 'byte':
        return this.toInteger(state, index, 8, true);
      case 'unsigned short':
        return this.toInteger(state, index, 16, false);
      case 'long':
        return this.toInteger(state, index, 32, true);
      case 'double': {
        if (module._lua_isinteger(state, index)) {
          const integer = this.luaInteger(state, index);
          if (typeof integer === 'bigint' && (integer > BigInt(Number.MAX_SAFE_INTEGER) || integer < BigInt(Number.MIN_SAFE_INTEGER))) {
            throw new Error('a Lua integer cannot be converted to Web IDL double without losing precision');
          }
        }
        return Number(module._lua_tonumberx(state, index, 0));
      }
      case 'Node':
      case 'Element':
      case 'Event':
        return this.readHostObject(state, index, type);
      case 'EventListener':
      case 'Function':
        if (luaType !== LUA_TFUNCTION) throw new Error('expected a Lua function');
        return this.getFunctionToken(state, index) as unknown as LuaValue;
      case 'EventListenerOptions':
        if (luaType === 1) return !!module._lua_toboolean(state, index);
        if (luaType !== LUA_TTABLE) throw new Error('expected boolean or event listener options table');
        return this.readEventListenerOptions(state, index);
      case 'sequence<Node>':
      case 'sequence<Element>':
        return this.readNodeSequence(state, index, type === 'sequence<Node>' ? 'Node' : 'Element');
      default:
        throw new Error(`unsupported Web IDL conversion: ${rawType}`);
    }
  }

  private readEventListenerOptions(state: number, index: number): { capture: boolean; once: boolean } {
    const module = this.module!;
    const top = module._lua_gettop(state);
    let capture = false;
    let once = false;
    this.pushLuaString(state, 'capture');
    module._lua_rawget(state, index);
    capture = !!module._lua_toboolean(state, -1);
    module._lua_settop(state, top);
    this.pushLuaString(state, 'once');
    module._lua_rawget(state, index);
    once = !!module._lua_toboolean(state, -1);
    module._lua_settop(state, top);
    return { capture, once };
  }

  private readNodeSequence(state: number, index: number, type: 'Node' | 'Element'): unknown[] {
    const module = this.module!;
    if (module._lua_type(state, index) !== LUA_TTABLE) throw new Error(`expected sequence<${type}>`);
    const length = module._lua_rawlen(state, index);
    const top = module._lua_gettop(state);
    const values: unknown[] = [];
    for (let offset = 1; offset <= length; offset++) {
      module._lua_rawgeti(state, index, BigInt(offset));
      values.push(this.readHostObject(state, -1, type));
      module._lua_settop(state, top);
    }
    return values;
  }

  private readHostObject(state: number, index: number, expectedInterface?: string): any {
    const module = this.module!;
    if (module._lua_type(state, index) !== LUA_TUSERDATA) {
      throw new Error(`expected ${expectedInterface ?? 'Aurora'} userdata`);
    }
    const pointer = module._lua_touserdata(state, index) as number;
    if (!pointer) throw new Error('invalid Aurora userdata');
    const handleId = module.HEAPU32[pointer >>> 2];
    const value = this.objectsByHandle.get(handleId);
    if (!value) throw new Error('Aurora userdata handle has expired');
    if (expectedInterface === 'Node' && !(value instanceof DomNode)) throw new Error('expected Node userdata');
    if (expectedInterface === 'Element' && !(value instanceof Element)) throw new Error('expected Element userdata');
    if (expectedInterface === 'Event' && !(value instanceof EngineEvent)) throw new Error('expected Event userdata');
    return value;
  }

  private getFunctionToken(state: number, index: number): LuaFunctionToken {
    const module = this.module!;
    const pointer = Number(module._lua_topointer(state, index));
    if (!pointer) throw new Error('invalid Lua function reference');
    let token = this.functionTokens.get(pointer);
    if (!token) {
      token = {
        __auroraLuaFunction: true,
        pointer,
        reference: module._aurora_lua_reference(state, index),
        activeCalls: 0,
        retainedUses: 0,
      };
      this.functionTokens.set(pointer, token);
    }
    const frame = this.functionFrames[this.functionFrames.length - 1];
    if (frame && !frame.has(token)) {
      frame.add(token);
      token.activeCalls++;
    }
    return token;
  }

  private requireFunctionToken(value: LuaValue): LuaFunctionToken {
    const token = value as unknown as LuaFunctionToken;
    if (!token || token.__auroraLuaFunction !== true) throw new Error('expected a Lua function');
    return token;
  }

  private withFunctionFrame<T>(callback: () => T): T {
    const frame = new Set<LuaFunctionToken>();
    this.functionFrames.push(frame);
    try {
      return callback();
    } finally {
      this.functionFrames.pop();
      for (const token of frame) {
        token.activeCalls--;
        this.collectFunctionToken(token);
      }
    }
  }

  private retainFunction(token: LuaFunctionToken): void {
    token.retainedUses++;
  }

  private releaseFunction(token: LuaFunctionToken): void {
    token.retainedUses = Math.max(0, token.retainedUses - 1);
    this.collectFunctionToken(token);
  }

  private collectFunctionToken(token: LuaFunctionToken): void {
    if (token.activeCalls > 0 || token.retainedUses > 0 || !this.module || !this.state) return;
    if (this.functionTokens.get(token.pointer) !== token) return;
    this.functionTokens.delete(token.pointer);
    this.module._aurora_lua_unref(this.state, token.reference);
  }

  private pushHostValue(state: number, value: unknown): void {
    const module = this.module!;
    if (value === null || value === undefined) {
      module._lua_pushnil(state);
    } else if (typeof value === 'boolean') {
      module._lua_pushboolean(state, value ? 1 : 0);
    } else if (typeof value === 'string') {
      this.pushLuaString(state, value);
    } else if (typeof value === 'bigint') {
      if (value > 9223372036854775807n || value < -9223372036854775808n) {
        throw new Error('host integer is outside the Lua 5.4 signed 64-bit range');
      }
      module._lua_pushinteger(state, value);
    } else if (typeof value === 'number') {
      if (Number.isSafeInteger(value)) module._lua_pushinteger(state, BigInt(value));
      else module._lua_pushnumber(state, value);
    } else if (Array.isArray(value)) {
      module._lua_createtable(state, value.length, 0);
      for (let index = 0; index < value.length; index++) {
        this.pushHostValue(state, value[index]);
        module._lua_rawseti(state, -2, BigInt(index + 1));
      }
    } else if (typeof value === 'object') {
      const iface = interfaceForHost(value);
      if (!iface) throw new Error('Aurora refused to expose an unregistered host object to Lua');
      let handleId = this.objectHandles.get(value);
      if (!handleId || !this.objectsByHandle.has(handleId)) {
        handleId = this.nextObjectHandle++;
        if (handleId > 0xffffffff) throw new Error('Aurora Lua userdata handle space exhausted');
        this.objectHandles.set(value, handleId);
      }
      this.objectsByHandle.set(handleId, value);
      const interfaceName = iface.name;
      this.withCString(interfaceName, (name) => {
        if (!module._aurora_lua_push_object(state, handleId, name)) {
          throw new Error(`no Lua binding for ${interfaceName}`);
        }
      });
    } else {
      throw new Error(`cannot expose ${typeof value} to Lua`);
    }
  }

  private retainObjectHandle(handleId: number): void {
    if (!this.objectsByHandle.has(handleId)) return;
    this.objectHandleReferences.set(handleId, (this.objectHandleReferences.get(handleId) ?? 0) + 1);
  }

  private releaseObjectHandle(handleId: number): void {
    const references = this.objectHandleReferences.get(handleId) ?? 0;
    if (references <= 1) {
      this.objectHandleReferences.delete(handleId);
      this.objectsByHandle.delete(handleId);
    } else {
      this.objectHandleReferences.set(handleId, references - 1);
    }
  }

  private formatLuaValue(state: number, index: number): string {
    const module = this.module!;
    const top = module._lua_gettop(state);
    const status = module._aurora_lua_tostring(state, index);
    try {
      if (status !== LUA_OK) {
        throw new Error(this.readLuaString(state, -1) ?? 'Lua tostring metamethod failed');
      }
      return this.readLuaString(state, -1) ?? '';
    } finally {
      module._lua_settop(state, top);
    }
  }

  private readLuaString(state: number, index: number): string | null {
    const module = this.module!;
    const lengthPointer = module._malloc(4);
    if (!lengthPointer) throw new Error('Lua string conversion allocation failed');
    try {
      module.HEAPU32[lengthPointer >>> 2] = 0;
      const pointer = module._lua_tolstring(state, index, lengthPointer) as number;
      if (!pointer) return null;
      const length = module.HEAPU32[lengthPointer >>> 2];
      return new TextDecoder().decode(module.HEAPU8.slice(pointer, pointer + length));
    } finally {
      module._free(lengthPointer);
    }
  }

  private pushLuaString(state: number, value: string): void {
    const module = this.module!;
    const bytes = new TextEncoder().encode(value);
    const pointer = module._malloc(bytes.length || 1);
    if (!pointer) throw new Error('Lua string allocation failed');
    try {
      if (bytes.length) module.HEAPU8.set(bytes, pointer);
      module._lua_pushlstring(state, pointer, bytes.length);
    } finally {
      module._free(pointer);
    }
  }

  private pushLuaError(state: number, error: unknown): void {
    const message = String((error as Error)?.message ?? error);
    try {
      this.pushLuaString(state, message);
    } catch {
      this.module?._lua_pushnil(state);
    }
  }

  private luaInteger(state: number, index: number): number | bigint {
    const value = this.module!._lua_tointegerx(state, index, 0) as number | bigint;
    return typeof value === 'bigint' ? value : Number(value);
  }

  private readInteger(state: number, index: number): number {
    const module = this.module!;
    if (module._lua_isinteger(state, index)) return Number(this.luaInteger(state, index));
    return Math.trunc(Number(module._lua_tonumberx(state, index, 0)) || 0);
  }

  private toInteger(state: number, index: number, bits: number, signed: boolean): number {
    const module = this.module!;
    if (module._lua_isinteger(state, index)) {
      const value = this.luaInteger(state, index);
      if (typeof value === 'bigint') return Number(signed ? BigInt.asIntN(bits, value) : BigInt.asUintN(bits, value));
    }
    const value = Math.trunc(Number(module._lua_tonumberx(state, index, 0)) || 0);
    const modulus = 2 ** bits;
    const unsigned = ((value % modulus) + modulus) % modulus;
    return signed && unsigned >= modulus / 2 ? unsigned - modulus : unsigned;
  }

  private invokeCallback(callback: LuaFunctionToken, args: unknown[], source: string): void {
    if (this.disposed || !this.module || !this.state) return;
    if (this.running) {
      if (this.deferredCallbacks.length >= MAX_DEFERRED_CALLBACK_QUEUE) {
        this.reportLuaError(new Error('Lua deferred callback queue exceeded its limit'), 'lua:scheduler');
        return;
      }
      this.retainFunction(callback);
      this.deferredCallbacks.push({
        invoke: () => this.invokeCallbackNow(callback, args, source),
        release: () => this.releaseFunction(callback),
      });
      return;
    }
    this.invokeCallbackNow(callback, args, source);
  }

  private invokeCallbackNow(callback: LuaFunctionToken, args: unknown[], source: string): void {
    if (this.disposed || !this.module || !this.state) return;
    this.withVmCall(() => {
      const module = this.module!;
      const top = module._lua_gettop(this.state);
      try {
        module._aurora_lua_push_reference(this.state, callback.reference);
        for (const arg of args) this.pushHostValue(this.state, arg);
        const status = module._aurora_lua_pcall(this.state, args.length, 0);
        if (status !== LUA_OK) {
          const message = this.readLuaString(this.state, -1) ?? `Lua callback failed with status ${status}`;
          this.reportLuaError(new Error(message), `lua:${source}`);
        }
      } catch (error) {
        this.reportLuaError(error, `lua:${source}`);
      } finally {
        module._lua_settop(this.state, top);
      }
    });
  }

  private scheduleTimer(kind: 'timeout' | 'interval', callback: LuaValue, delay: number): number {
    const fn = this.requireFunctionToken(callback);
    this.retainFunction(fn);
    let id = 0;
    const invoke = () => {
      if (this.disposed) return;
      if (kind === 'timeout') {
        this.timers.delete(id);
      }
      try {
        this.invokeCallback(fn, [], kind);
      } finally {
        if (kind === 'timeout') this.releaseFunction(fn);
      }
    };
    id = kind === 'timeout'
      ? this.engine.scheduleTimeout(invoke, Math.max(0, Math.min(60_000, delay || 0)))
      : this.engine.scheduleInterval(invoke, Math.max(1, Math.min(60_000, delay || 1)));
    this.timers.set(id, { kind, callback: fn });
    return id;
  }

  private removeListenerRecord(record: ListenerRecord): void {
    if (!this.listenerRecords.delete(record)) return;
    if (record.target instanceof DomNode) {
      record.target.removeEventListener(record.type, record.wrapper, { capture: record.capture });
    }
    this.releaseFunction(record.callback);
  }

  private withVmCall<T>(callback: () => T): T {
    const alreadyRunning = this.running;
    this.running = true;
    try {
      return callback();
    } finally {
      this.running = alreadyRunning;
      if (!alreadyRunning) this.flushDeferredCallbacks();
    }
  }

  private flushDeferredCallbacks(): void {
    if (this.flushingDeferred || this.running || this.disposed) return;
    this.flushingDeferred = true;
    const started = monotonicNow();
    let invoked = 0;
    try {
      while (this.deferredCallbacks.length && !this.running && !this.disposed) {
        if (invoked >= MAX_DEFERRED_CALLBACKS_PER_FLUSH || monotonicNow() - started >= MAX_DEFERRED_CALLBACK_FLUSH_MS) {
          for (const pending of this.deferredCallbacks.splice(0)) pending.release();
          this.reportLuaError(new Error('Lua deferred callback budget exceeded; pending callbacks were discarded'), 'lua:scheduler');
          break;
        }
        const pending = this.deferredCallbacks.shift()!;
        invoked++;
        try {
          pending.invoke();
        } catch (error) {
          this.reportLuaError(error, 'lua:scheduler');
        } finally {
          pending.release();
        }
      }
    } finally {
      this.flushingDeferred = false;
    }
  }

  private registryIndex(): number {
    return this.module!._aurora_lua_registry_index();
  }

  private withCString<T>(value: string, callback: (pointer: number) => T): T {
    const module = this.module!;
    const length = module.lengthBytesUTF8(value);
    const pointer = module._malloc(length + 1);
    if (!pointer) throw new Error('Lua C string allocation failed');
    try {
      module.stringToUTF8(value, pointer, length + 1);
      return callback(pointer);
    } finally {
      module._free(pointer);
    }
  }

  private reportLuaError(error: unknown, source: string): void {
    this.engine.reportError?.(error, source);
    if (!this.engine.reportError) this.engine.log?.(`[lua] ${String((error as Error)?.message ?? error)}`, 'error', 'page');
  }
}

function findAllInterfaces(): WebIDLInterface[] {
  return ['EventTarget', 'Node', 'Document', 'Element', 'DOMTokenList', 'CSSStyleDeclaration', 'Event', 'Window', 'Console']
    .map((name) => findInterface(name))
    .filter((iface): iface is WebIDLInterface => !!iface);
}

function monotonicNow(): number {
  return globalThis.performance?.now?.() ?? Date.now();
}
