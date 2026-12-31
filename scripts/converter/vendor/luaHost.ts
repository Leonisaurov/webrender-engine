/**
 * Mundo de valores de Lua 5.4: tablas, metatablas, operadores, llamadas y la
 * librería estándar. Es todo lo que necesita un programa Lua *ya traducido* a
 * JavaScript: las sentencias y los bucles los escribe el traductor
 * (`emit.ts`) como JS de verdad, y aquí vive sólo la semántica de los valores.
 *
 * `Interpreter` (interp.ts) extiende esta clase con el walk-AST. El servidor
 * renderiza con él; el navegador lo usa para chunks de carga dinámica, mientras
 * los programas estables de la página siguen llegando traducidos a JavaScript.
 *
 * Los enteros son `bigint`, los flotantes `number`, las cadenas son cadenas de
 * bytes (ver lexer.ts) y `nil` es `null`.
 */

import { LuaError, toBytes, luaCCallError } from "./lexer.ts";
import {
  type LuaFunction,
  type LuaUpvalue,
  type LuaUpvalueCell,
  type LuaUpvalueSlot,
  type LuaValue,
  Scope,
  LuaTable,
  LuaUserdata,
  LuaThread,
  intVal,
  isFunction,
  isInteger,
  isTable,
  isUserdata,
  isThread,
  MAX_INT,
  MIN_INT,
} from "./luaValues.ts";
import {
  ARITH_META,
  floatArith,
  intArith,
  isNum,
  numCompare,
  numEq,
  concatStr,
} from "./luaOps.ts";
import { numToStr, strToNum, strToNumLoose } from "./luaNum.ts";
import { installStdlib } from "./stdlib.ts";

export { LuaError } from "./lexer.ts";
export { LuaTable, LuaThread, LuaUserdata, Scope } from "./luaValues.ts";
export type { LuaValue, LuaFunction, ThreadStatus } from "./luaValues.ts";
export { LuaExit } from "./luaExit.ts";

export type Gen<T> = Generator<LuaValue[], T, LuaValue[]>;

interface Frame {
  name: string;
  source?: string;
  thread: LuaThread;
  fn?: LuaFunction;
  args: LuaValue[];
  currentLine: number;
  localsScope?: Scope;
  activeScope?: Scope;
  compiledLocals?: LocalAccess[];
  varargs?: LuaValue[];
}

type ManagedTaskStatus = "running" | "waiting" | "completed" | "failed" | "cancelled";

interface LuaFutureState {
  k: "future";
  h: LuaHost;
  s: "pending" | "fulfilled" | "rejected";
  v: LuaValue[];
  e: unknown;
  w: Set<LuaAwaitSignal>;
  c?: () => void;
  x: boolean;
}

interface LuaManagedTask {
  k: "task";
  h: LuaHost;
  t: LuaThread;
  a: LuaValue[];
  s: ManagedTaskStatus;
  v: LuaValue[];
  e: LuaValue;
  cancelRequested: boolean;
  src: string;
  line: number;
  budget: number;
  w: LuaAwaitSignal | null;
  onError?: (error: LuaValue) => void;
  onComplete?: () => void;
}

interface LuaAwaitSignal {
  k: "await";
  h: LuaHost;
  t: LuaManagedTask;
  f: LuaFutureState;
}

export interface LocalAccess {
  name: string;
  get(): LuaValue;
  set(value: LuaValue): void;
}

export interface LuaVFS {
  readFile(path: string): string | null;
  writeFile?(path: string, contents: string): void;
  removeFile?(path: string): boolean;
  renameFile?(oldPath: string, newPath: string): boolean;
}

export type LuaFileLoader = (path: string) => string | null;
export type LuaAsyncFileLoader = (path: string) => Promise<string | null>;

export interface LuaConsole {
  write(text: string, stream: "stdout" | "stderr"): void;
  readLine?(prompt: string): string | null;
  readAll?(): string | null;
  evaluate?(source: string, host: LuaHost): void;
}

export interface LuaRemoteFiles {
  baseUrl: string | URL;
  fetcher?: typeof fetch;
}

export interface LuaWebFetchOptions {
  fetcher?: typeof fetch;
  allow?: (url: URL, init: RequestInit) => boolean;
  allowRedirects?: boolean;
}

export interface LuaHostOptions {
  files?: ReadonlyMap<string, string> | Record<string, string>;
  vfs?: LuaVFS;
  loader?: LuaFileLoader;
  asyncLoader?: LuaAsyncFileLoader;
  remote?: LuaRemoteFiles;
  web?: false | LuaWebFetchOptions;
  console?: LuaConsole;
}

function normalizeRemoteBase(input: string | URL): URL {
  const base = new URL(input);
  if ((base.protocol !== "http:" && base.protocol !== "https:") || base.username || base.password) {
    throw new TypeError("la raíz HTTP debe ser una URL HTTP(S) sin credenciales");
  }
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return base;
}

function remoteFileUrl(base: URL, path: string): URL {
  return new URL(path.split("/").map(encodeURIComponent).join("/"), base);
}

function checkRemoteResponse(response: Response, url: URL, base: URL, path: string): void {
  const actual = new URL(response.url || url.href);
  if (actual.origin !== base.origin || !actual.pathname.startsWith(base.pathname)) {
    throw new Error(`la respuesta salió de la raíz HTTP: ${path}`);
  }
  if (!response.ok) throw new Error(`no se pudo leer ${path}: HTTP ${response.status}`);
}

/**
 * Precarga archivos desde un directorio HTTP(S) para que `io` los lea de forma
 * síncrona después. No hace fetch implícito durante un programa Lua.
 */
export function fetchLuaFiles(
  baseUrl: string | URL,
  paths: string[],
  fetcher: typeof fetch = globalThis.fetch,
): Promise<Map<string, string>> {
  return fetchLuaFilesAsync(baseUrl, paths, fetcher);
}

async function fetchLuaFilesAsync(
  baseUrl: string | URL,
  paths: string[],
  fetcher: typeof fetch,
): Promise<Map<string, string>> {
  const base = normalizeRemoteBase(baseUrl);
  const files = new Map<string, string>();
  for (const path of paths) {
    const normalized = normalizeVfsPath(path);
    if (normalized === null || normalized === "") throw new TypeError(`ruta VFS no válida: ${path}`);
    const url = remoteFileUrl(base, normalized);
    const response = await fetcher(url, { credentials: "omit", redirect: "error" });
    checkRemoteResponse(response, url, base, path);
    files.set(normalized, toBytes(await response.text()));
  }
  return files;
}

function normalizeVfsPath(path: string): string | null {
  if (path.includes("\0")) return null;
  const parts: string[] = [];
  for (const part of path.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join("/");
}

export class LuaHost {
  globals: LuaTable;
  out: string[] = [];
  console: LuaConsole | null;
  pendingFiles: Promise<void> = Promise.resolve();
  warnings: string[] = [];
  env: Record<string, string | undefined> = { __proto__: null } as unknown as Record<string, string | undefined>;
  /** Presupuesto de pasos (sentencias, llamadas y bucles). */
  maxSteps = 400_000_000;
  /**
   * Presupuesto de tiempo real POR EJECUCIÓN: un chunk en el servidor, o un
   * manejador de evento en la página. Un bucle sin fin debe dar un error
   * legible de Lua, no un corte de la plataforma ni una pestaña colgada.
   *
   * No puede medirse desde que se creó el host: en el navegador el host vive
   * lo que vive la página, y un límite acumulado cortaría los programas al
   * cabo de N segundos de estar abierta. Por eso `beginRun`.
   */
  maxMillis = 25_000;
  /** Pasos entre comprobaciones de reloj: `Date.now()` no es gratis. */
  timeStride = 8192;
  private nextTimeCheck = 0;
  /** Momento en que se acaba el presupuesto de la ejecución en curso. */
  deadline = Infinity;
  steps = 0;
  tableSeq = 0;
  stringMeta: LuaTable | null = null;
  typeMetatables = new Map<string, LuaTable>();
  private userdataIds = new WeakMap<object, number>();
  private userdataSeq = 0;
  /** La tabla `string`, consultada al indexar una cadena. */
  stringMethods: LuaTable | null = null;
  mainThread: LuaThread;
  current: LuaThread;
  frames: Frame[] = [];
  depth = 0;
  /**
   * Fondos de pila Lua. El techo no lo pone Lua sino la pila de JavaScript:
   * cada llamada cuesta varias pilas JS (el walk con generadores delega y
   * `callValue` de los metamétodos es llamada directa), y en Node se agota
   * sobre ~340. Con 300 queda margen y el desbordamiento se convierte en el
   * error `stack overflow` de Lua (ver `errorValue`). El código compilado a JS
   * no gasta pilas por nivel, así que recursa hondo sin tocar este techo.
   */
  maxDepth = 300;
  /** Cuántas pilas JS gasta una llamada Lua: sólo informativo. */
  jsStackProbe = 0;
  loader: ((name: string) => string | null) | null = null;
  asyncLoader: LuaAsyncFileLoader | null = null;
  remote: { baseUrl: URL; fetcher: typeof fetch } | null = null;
  webFetch: { fetcher: typeof fetch; allow?: (url: URL, init: RequestInit) => boolean; allowRedirects: boolean } | null = null;
  private pendingReads = new Map<string, Promise<string | null>>();
  private managedTasks = new WeakMap<LuaThread, LuaManagedTask>();
  /** Archivos efímeros del host; nunca acceden al disco real del navegador. */
  files = new Map<string, string>();
  /** Ocultaciones sobre una fuente VFS de solo lectura. */
  private deletedFiles = new Set<string>();
  /** Adaptador síncrono opcional, limitado al espacio virtual del llamador. */
  vfs: LuaVFS | null;
  packageLoaded: LuaTable | null = null;
  /** Registro de la librería estándar (metatablas de tipos). */
  registry: LuaTable;
  clockStart = Date.now();
  /** Línea de la sentencia en curso, para los mensajes de error. */
  currentLine = 0;
  /** Nombre legible del chunk en curso. */
  currentSource = "?";
  /** Slot compartido que actúa como entorno global por defecto (`_ENV`). */
  globalEnvSlot: LuaUpvalueSlot;
  /** Ámbito raíz: las globales viven en `globals`, no en el mapa del ámbito. */
  rootScope: Scope;

  constructor(options: LuaHostOptions = {}) {
    this.vfs = options.vfs ?? null;
    this.loader = options.loader ?? null;
    this.asyncLoader = options.asyncLoader ?? null;
    this.console = options.console ?? null;
    if (options.remote) {
      const base = normalizeRemoteBase(options.remote.baseUrl);
      const fetcher = options.remote.fetcher ?? globalThis.fetch;
      if (typeof fetcher !== "function") throw new TypeError("fetch no está disponible en este host");
      this.remote = { baseUrl: base, fetcher };
    }
    if (options.web !== false) {
      const fetcher = options.web?.fetcher ?? globalThis.fetch;
      if (typeof fetcher === "function") {
        this.webFetch = {
          fetcher,
          allow: options.web?.allow,
          allowRedirects: options.web?.allowRedirects ?? false,
        };
      }
    }
    const entries = options.files instanceof Map ? options.files : Object.entries(options.files ?? {});
    for (const [name, contents] of entries) {
      const path = normalizeVfsPath(name);
      if (path === null || path === "") throw new TypeError(`ruta VFS no válida: ${name}`);
      this.files.set(path, contents);
    }
    this.globals = this.newTable();
    this.globalEnvSlot = { cell: { identity: {}, value: this.globals } };
    this.mainThread = new LuaThread(++this.tableSeq, null);
    this.mainThread.status = "running";
    this.current = this.mainThread;
    this.registry = this.newTable();
    this.stringMeta = this.newTable();
    this.stringMeta.rawset("__index", this.newTable());
    this.rootScope = new Scope(null);
    this.rootScope.fallback = this.globals;
    this.rootScope.declare("_ENV", this.globals);
    installStdlib(this);
  }

  // -------------------------------------------------------------- básicos

  /**
   * Guarda de ejecución: pasos y tiempo real. Lo llama el walk-AST en cada
   * sentencia y llamada, y lo llama también el código generado (`H.tick()`).
   */
  tick() {
    if (++this.steps > this.maxSteps) {
      throw new LuaError("script ran too long (over the step budget)");
    }
    if (this.steps >= this.nextTimeCheck) {
      this.nextTimeCheck = this.steps + this.timeStride;
      if (Date.now() > this.deadline) {
        throw new LuaError("script ran too long (over the time budget)");
      }
    }
    const thread = this.current;
    if (thread.debugHook && thread.debugHookCount > 0 && !thread.debugHookRunning) {
      if (++thread.debugHookTicks >= thread.debugHookCount) {
        thread.debugHookTicks = 0;
        this.fireDebugHook("count");
      }
    }
  }

  /**
   * Empieza una ejecución: un chunk en el servidor, un manejador de evento o
   * un temporizador en la página. Vuelve a armar la comprobación de reloj, que
   * va por bloques de `timeStride` pasos para no llamar a `Date.now()` en cada
   * sentencia.
   */
  beginRun(millis = this.maxMillis): void {
    this.deadline = Date.now() + millis;
    this.nextTimeCheck = this.steps;
  }

  /**
   * Frontera C: `true` mientras una función de la biblioteca llama a código Lua.
   * `applyInner` la consume y la deja en `enC` (lo que miran las nativas).
   */
  fronteraC = false;
  enC = false;

  newTable(arr: LuaValue[] = []): LuaTable {
    const t = new LuaTable(++this.tableSeq);
    t.arr = arr;
    return t;
  }

  newUserdata(payload: unknown, uservalueCount = 1): LuaUserdata {
    return new LuaUserdata(++this.tableSeq, payload, uservalueCount);
  }

  createFuture(operation: PromiseLike<LuaValue[]>, cancel?: () => void): LuaUserdata {
    const state: LuaFutureState = {
      k: "future", h: this, s: "pending", v: [], e: undefined, w: new Set(), c: cancel, x: false,
    };
    const future = this.newUserdata(state, 0);
    Promise.resolve(operation).then(
      (values) => this.settleFuture(state, "fulfilled", [...values]),
      (error: unknown) => this.settleFuture(state, "rejected", error),
    );
    return future;
  }

  isTaskHandle(value: LuaValue | undefined): value is LuaUserdata {
    return this.taskState(value) !== undefined;
  }

  taskStatus(handle: LuaUserdata): LuaValue[] {
    const task = this.taskState(handle);
    if (!task) throw new LuaError("invalid task handle");
    return task.s === "failed" ? [task.s, task.e] : [task.s];
  }

  taskResult(handle: LuaUserdata): LuaValue[] {
    const task = this.taskState(handle);
    if (!task) throw new LuaError("invalid task handle");
    if (task.s === "completed") return [...task.v];
    if (task.s === "failed") return [null, task.e];
    if (task.s === "cancelled") return [null, "task cancelled"];
    return [null, `task is ${task.s}`];
  }

  spawnTask(
    fn: LuaValue,
    args: LuaValue[] = [],
    budget = this.maxMillis,
    onError?: (error: LuaValue) => void,
    onComplete?: () => void,
  ): LuaUserdata {
    if (!isFunction(fn)) throw new LuaError("task.spawn expects a function");
    const thread = new LuaThread(++this.tableSeq, fn, this.current);
    const task: LuaManagedTask = {
      k: "task", h: this, t: thread, a: args, s: "running", v: [], e: null, cancelRequested: false,
      src: this.currentSource, line: this.currentLine, budget, w: null, onError, onComplete,
    };
    this.managedTasks.set(thread, task);
    this.resumeManagedTask(task);
    return this.newUserdata(task, 0);
  }

  dispatchCallback(
    fn: LuaValue,
    args: LuaValue[],
    budget = 4000,
    onError?: (error: LuaValue) => void,
    onComplete?: () => void,
  ): LuaUserdata | null {
    if (isFunction(fn) && fn.taskable) return this.spawnTask(fn, args, budget, onError, onComplete);
    this.beginRun(budget);
    this.callAll(fn, args);
    return null;
  }

  /** Check before allocating a guest-specific future, so rejected waits create no timer. */
  canAwaitTask(): boolean { return this.managedTasks.get(this.current)?.s === "running"; }

  *awaitFuture(future: LuaValue): Gen<LuaValue[]> {
    const task = this.managedTasks.get(this.current);
    if (!task || task.s !== "running") {
      throw new LuaError("task.await must be called inside a managed task");
    }
    const state = this.futureState(future);
    if (!state) throw new LuaError("task.await expects a future");
    return yield [this.newUserdata({ k: "await", h: this, t: task, f: state } satisfies LuaAwaitSignal, 0)];
  }

  cancelTask(handle: LuaUserdata): boolean {
    const task = this.taskState(handle);
    if (!task || task.cancelRequested || task.s === "completed" || task.s === "failed" || task.s === "cancelled" || this.current === task.t) {
      return false;
    }
    task.cancelRequested = true;
    this.releaseTaskWait(task);
    this.resumeManagedTask(task, [], undefined, false, true);
    return true;
  }

  private taskState(value: LuaValue | undefined): LuaManagedTask | undefined {
    if (value === undefined || !isUserdata(value)) return undefined;
    const task = value.payload as LuaManagedTask;
    return task?.k === "task" && task.h === this ? task : undefined;
  }

  private futureState(value: LuaValue): LuaFutureState | undefined {
    if (!isUserdata(value)) return undefined;
    const future = value.payload as LuaFutureState;
    return future?.k === "future" && future.h === this ? future : undefined;
  }

  private awaitSignal(value: LuaValue): LuaAwaitSignal | undefined {
    if (!isUserdata(value)) return undefined;
    const signal = value.payload as LuaAwaitSignal;
    return signal?.k === "await" && signal.h === this ? signal : undefined;
  }

  private settleFuture(state: LuaFutureState, status: "fulfilled" | "rejected", value: LuaValue[] | unknown): void {
    if (state.s !== "pending") return;
    state.s = status;
    if (status === "fulfilled") state.v = value as LuaValue[];
    else state.e = value;
    const waiters = [...state.w];
    state.w.clear();
    for (const signal of waiters) queueMicrotask(() => this.resumeAwaitSignal(signal));
  }

  private resumeAwaitSignal(signal: LuaAwaitSignal): void {
    const task = signal.t;
    const future = signal.f;
    if (task.s !== "waiting" || task.w !== signal) return;
    future.w.delete(signal);
    task.w = null;
    if (future.s === "fulfilled") this.resumeManagedTask(task, future.v);
    else this.resumeManagedTask(task, [], future.e, true);
  }

  private suspendTask(task: LuaManagedTask, signal: LuaAwaitSignal): boolean {
    if (signal.t !== task || task.s !== "running") return false;
    task.s = "waiting";
    task.w = signal;
    task.t.status = "suspended";
    if (signal.f.s === "pending") signal.f.w.add(signal);
    else queueMicrotask(() => this.resumeAwaitSignal(signal));
    return true;
  }

  private resumeManagedTask(
    task: LuaManagedTask,
    values: LuaValue[] = [],
    error?: unknown,
    rejected = false,
    closing = false,
  ): void {
    if (task.s !== "running" && task.s !== "waiting") return;
    task.s = "running";
    task.w = null;
    const thread = task.t;
    thread.status = "running";
    this.beginRun(task.budget);
    const previous = this.current;
    const previousLine = this.currentLine;
    const previousSource = this.currentSource;
    this.current = thread;
    this.currentLine = task.line;
    this.currentSource = task.src;
    try {
      let result: IteratorResult<LuaValue[], LuaValue[]>;
      if (!thread.started) {
        thread.started = true;
        thread.gen = this.apply(thread.fn, task.a);
        result = thread.gen.next();
      } else if (closing) {
        result = thread.gen!.return([]);
      } else if (rejected) {
        result = thread.gen!.throw(this.taskError(error));
      } else {
        result = thread.gen!.next(values);
      }
      while (!result.done) {
        const signal = result.value.length === 1
          ? this.awaitSignal(result.value[0] ?? null)
          : undefined;
        if (signal && this.suspendTask(task, signal)) return;
        result = thread.gen!.throw(new LuaError("attempt to yield from a managed task outside task.await"));
      }
      task.v = task.cancelRequested ? [] : [...result.value];
      thread.status = "dead";
      thread.gen = null;
      thread.muere = false;
      thread.error = null;
      task.s = task.cancelRequested ? "cancelled" : "completed";
    } catch (err) {
      let value = this.errorValue(err);
      if (thread.closing.length) value = this.drenar(thread, value) ?? value;
      thread.status = "dead";
      thread.gen = null;
      thread.muere = true;
      thread.error = value;
      task.s = "failed";
      task.e = value;
    } finally {
      task.line = this.currentLine;
      this.current = previous;
      this.currentLine = previousLine;
      this.currentSource = previousSource;
    }
    if (task.s === "failed") this.reportTaskFailure(task);
    if (task.s === "completed" || task.s === "failed" || task.s === "cancelled") this.finishManagedTask(task);
  }

  private reportTaskFailure(task: LuaManagedTask): void {
    if (!task.onError) return;
    try {
      task.onError(task.e);
    } catch (err) {
      this.warnings.push(`task error callback failed: ${String(err)}`);
    }
  }

  private finishManagedTask(task: LuaManagedTask): void {
    const callback = task.onComplete;
    task.onComplete = undefined;
    if (!callback) return;
    try {
      callback();
    } catch (err) {
      this.warnings.push(`task completion callback failed: ${String(err)}`);
    }
  }

  private taskError(reason: unknown): LuaError {
    if (reason instanceof LuaError) return reason;
    let value: LuaValue;
    if (reason instanceof Error) value = toBytes(reason.message);
    else if (typeof reason === "string") value = toBytes(reason);
    else if (
      reason === null || typeof reason === "boolean" || typeof reason === "number" || typeof reason === "bigint" ||
      isTable(reason as LuaValue) || isUserdata(reason as LuaValue) || isThread(reason as LuaValue) || isFunction(reason as LuaValue)
    ) value = reason as LuaValue;
    else value = toBytes(reason === undefined ? "asynchronous operation rejected" : String(reason));
    const error = new LuaError(typeof value === "string" ? value : `attempt to error a ${this.typeName(value)} value`);
    error.value = value;
    error.atPosition = true;
    return error;
  }

  private releaseTaskWait(task: LuaManagedTask): void {
    const signal = task.w;
    if (!signal) return;
    task.w = null;
    signal.f.w.delete(signal);
    const future = signal.f;
    if (future.s === "pending" && future.w.size === 0 && future.c && !future.x) {
      future.x = true;
      try {
        future.c();
      } catch (err) {
        this.warnings.push(`task cancellation failed: ${this.errorValue(err)}`);
      }
    }
  }

  writeOutput(text: string, stream: "stdout" | "stderr" = "stdout"): void {
    this.out.push(text);
    this.console?.write(text, stream);
  }

  trackPending<T>(promise: Promise<T>): Promise<T> {
    this.pendingFiles = Promise.all([
      this.pendingFiles,
      promise.then(() => undefined, () => undefined),
    ]).then(() => undefined);
    return promise;
  }

  evaluateDebug(source: string): void {
    if (this.console?.evaluate) {
      this.console.evaluate(source, this);
      return;
    }
    throw new LuaError("interactive Lua evaluation is unavailable on this host");
  }

  hasDebugEvaluator(): boolean {
    return typeof this.console?.evaluate === "function";
  }

  tableFrom(entries: Record<string, LuaValue>): LuaTable {
    const t = this.newTable();
    for (const [k, v] of Object.entries(entries)) t.rawset(k, v);
    return t;
  }

  truthy(v: LuaValue): boolean {
    return !(v === null || v === false);
  }

  typeName(v: LuaValue): string {
    if (v === null) return "nil";
    if (typeof v === "boolean") return "boolean";
    if (typeof v === "number" || typeof v === "bigint") return "number";
    if (typeof v === "string") return "string";
    if (isTable(v)) return "table";
    if (isUserdata(v)) return "userdata";
    if (isThread(v)) return "thread";
    if (isFunction(v)) return "function";
    return "userdata";
  }

  toStr(v: LuaValue): string {
    if (typeof v === "string") return v;
    if (isTable(v) || isUserdata(v)) {
      const mm = this.metaOf(v, "__tostring");
      if (mm !== null) {
        const s = this.callValue(mm, [v])[0] ?? null;
        if (typeof s === "string") return s;
        if (typeof s === "number" || typeof s === "bigint") return numToStr(s);
        throw new LuaError("'__tostring' must return a string");
      }
      const name = this.metaOf(v, "__name");
      const defaultName = isTable(v) ? "table" : "userdata";
      return `${typeof name === "string" ? name : defaultName}: 0x${hexId(v.id)}`;
    }
    if (isThread(v)) return `thread: 0x${hexId(v.id)}`;
    if (isFunction(v)) return `function: 0x${hexId(v.id ?? 0)}`;
    if (v === null) return "nil";
    if (typeof v === "boolean") return v ? "true" : "false";
    const raw = v as unknown;
    if (typeof raw === "object" && raw !== null) {
      let id = this.userdataIds.get(raw);
      if (id === undefined) {
        id = ++this.userdataSeq;
        this.userdataIds.set(raw, id);
      }
      return `userdata: 0x${hexId(id)}`;
    }
    return numToStr(v);
  }

  toNum(v: LuaValue): number {
    if (typeof v === "number") return v;
    if (typeof v === "bigint") return Number(v);
    if (typeof v === "string") {
      const n = strToNumLoose(v);
      if (n !== null) return Number(n);
    }
    throw new LuaError(`attempt to perform arithmetic on a ${this.typeName(v)} value`);
  }

  toInteger(v: LuaValue): bigint {
    if (typeof v === "bigint") return v;
    if (typeof v === "number" && Number.isInteger(v)) {
      if (Math.abs(v) < 9223372036854775808) return BigInt(v);
    }
    if (typeof v === "string") {
      const n = strToNumLoose(v);
      if (n !== null && typeof n === "bigint") return n;
      if (typeof n === "number" && Number.isInteger(n) && Math.abs(n) < 9223372036854775808) {
        return BigInt(n);
      }
    }
    throw new LuaError("number has no integer representation");
  }

  optNumber(v: LuaValue): number | null {
    if (typeof v === "number") return v;
    if (typeof v === "bigint") return Number(v);
    if (typeof v === "string") {
      const n = strToNum(v);
      return n === null ? null : Number(n);
    }
    return null;
  }

  // ----------------------------------------------------------- metatablas

  metaOf(v: LuaValue, event: string): LuaValue {
    let meta: LuaTable | null = null;
    if (isTable(v)) meta = v.meta;
    else if (isUserdata(v)) meta = v.meta;
    else if (typeof v === "string") meta = this.stringMeta;
    else meta = this.typeMetatables.get(this.typeName(v)) ?? null;
    return meta ? meta.rawget(event) : null;
  }

  getMetatable(v: LuaValue): LuaTable | null {
    if (isTable(v)) return v.meta;
    if (isUserdata(v)) return v.meta;
    if (typeof v === "string") return this.stringMeta;
    return this.typeMetatables.get(this.typeName(v)) ?? null;
  }

  setDebugMetatable(value: LuaValue, meta: LuaTable | null): void {
    if (isTable(value)) value.meta = meta;
    else if (isUserdata(value)) value.meta = meta;
    else if (typeof value === "string") this.stringMeta = meta;
    else if (meta) this.typeMetatables.set(this.typeName(value), meta);
    else this.typeMetatables.delete(this.typeName(value));
  }

  // -------------------------------------------------------------- índices


  index(obj: LuaValue, key: LuaValue, depth = 0, hint = ""): LuaValue {
    if (isTable(obj)) {
      const v = obj.rawget(key);
      if (v !== null) return v;
      const mm = this.metaOf(obj, "__index");
      if (mm === null) return null;
      if (isFunction(mm)) return this.callValue(mm, [obj, key])[0] ?? null;
      if (depth > 100) throw new LuaError("'__index' chain too long; possible loop");
      return this.index(mm, key, depth + 1);
    }
    if (typeof obj === "string") {
      const v = this.stringMethods ? this.stringMethods.rawget(key) : null;
      if (v !== null) return v;
      throw new LuaError("attempt to index a string value");
    }
    const mm = this.metaOf(obj, "__index");
    if (mm !== null) {
      if (isFunction(mm)) return this.callValue(mm, [obj, key])[0] ?? null;
      if (depth > 100) throw new LuaError("'__index' chain too long; possible loop");
      return this.index(mm, key, depth + 1);
    }
    throw new LuaError(`attempt to index a ${this.typeName(obj)} value${hint}`);
  }

  *indexG(obj: LuaValue, key: LuaValue, depth = 0, hint = ""): Gen<LuaValue> {
    if (isTable(obj)) {
      const v = obj.rawget(key);
      if (v !== null) return v;
      const mm = this.metaOf(obj, "__index");
      if (mm === null) return null;
      if (isFunction(mm)) return (yield* this.apply(mm, [obj, key]))[0] ?? null;
      if (depth > 100) throw new LuaError("'__index' chain too long; possible loop");
      return yield* this.indexG(mm, key, depth + 1);
    }
    if (typeof obj === "string") {
      const v = this.stringMethods ? this.stringMethods.rawget(key) : null;
      if (v !== null) return v;
      throw new LuaError("attempt to index a string value");
    }
    const mm = this.metaOf(obj, "__index");
    if (mm !== null) {
      if (isFunction(mm)) return (yield* this.apply(mm, [obj, key]))[0] ?? null;
      if (depth > 100) throw new LuaError("'__index' chain too long; possible loop");
      return yield* this.indexG(mm, key, depth + 1);
    }
    throw new LuaError(`attempt to index a ${this.typeName(obj)} value${hint}`);
  }

  setIndex(obj: LuaValue, key: LuaValue, value: LuaValue, depth = 0): void {
    if (isTable(obj)) {
      const existing = obj.rawget(key);
      const mm = existing === null ? this.metaOf(obj, "__newindex") : null;
      if (mm === null) {
        obj.rawset(key, value);
        return;
      }
      if (isFunction(mm)) {
        this.callValue(mm, [obj, key, value]);
        return;
      }
      if (depth > 100) throw new LuaError("'__newindex' chain too long; possible loop");
      this.setIndex(mm, key, value, depth + 1);
      return;
    }
    const mm = this.metaOf(obj, "__newindex");
    if (mm !== null) {
      if (isFunction(mm)) {
        this.callValue(mm, [obj, key, value]);
        return;
      }
      if (depth > 100) throw new LuaError("'__newindex' chain too long; possible loop");
      this.setIndex(mm, key, value, depth + 1);
      return;
    }
    throw new LuaError(`attempt to index a ${this.typeName(obj)} value`);
  }

  *setIndexG(obj: LuaValue, key: LuaValue, value: LuaValue, depth = 0): Gen<void> {
    if (isTable(obj)) {
      const existing = obj.rawget(key);
      const mm = existing === null ? this.metaOf(obj, "__newindex") : null;
      if (mm === null) {
        obj.rawset(key, value);
        return;
      }
      if (isFunction(mm)) {
        yield* this.apply(mm, [obj, key, value]);
        return;
      }
      if (depth > 100) throw new LuaError("'__newindex' chain too long; possible loop");
      yield* this.setIndexG(mm, key, value, depth + 1);
      return;
    }
    const mm = this.metaOf(obj, "__newindex");
    if (mm !== null) {
      if (isFunction(mm)) {
        yield* this.apply(mm, [obj, key, value]);
        return;
      }
      if (depth > 100) throw new LuaError("'__newindex' chain too long; possible loop");
      yield* this.setIndexG(mm, key, value, depth + 1);
      return;
    }
    throw new LuaError(`attempt to index a ${this.typeName(obj)} value`);
  }

  length(v: LuaValue): LuaValue {
    if (typeof v === "string") return BigInt(v.length);
    if (isTable(v) || isUserdata(v)) {
      const mm = this.metaOf(v, "__len");
      if (mm !== null) return this.callValue(mm, [v])[0] ?? null;
      if (isTable(v)) return BigInt(v.len());
    }
    throw new LuaError(`attempt to get length of a ${this.typeName(v)} value`);
  }

  *lengthG(v: LuaValue): Gen<LuaValue> {
    if (typeof v === "string") return BigInt(v.length);
    if (isTable(v) || isUserdata(v)) {
      const mm = this.metaOf(v, "__len");
      if (mm !== null) return (yield* this.apply(mm, [v]))[0] ?? null;
      if (isTable(v)) return BigInt(v.len());
    }
    throw new LuaError(`attempt to get length of a ${this.typeName(v)} value`);
  }

  // ------------------------------------------------------------ operadores

  eq(a: LuaValue, b: LuaValue): boolean {
    if (a === b) return true;
    if (isNum(a) && isNum(b)) return numEq(a, b);
    if ((isTable(a) && isTable(b)) || (isUserdata(a) && isUserdata(b))) {
      const mm = this.metaOf(a, "__eq") ?? this.metaOf(b, "__eq");
      if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
    }
    return false;
  }

  *eqG(a: LuaValue, b: LuaValue): Gen<boolean> {
    if (a === b) return true;
    if (isNum(a) && isNum(b)) return numEq(a, b);
    if ((isTable(a) && isTable(b)) || (isUserdata(a) && isUserdata(b))) {
      const mm = this.metaOf(a, "__eq") ?? this.metaOf(b, "__eq");
      if (mm !== null) return this.truthy((yield* this.apply(mm, [a, b]))[0] ?? null);
    }
    return false;
  }

  lt(a: LuaValue, b: LuaValue): boolean {
    const ord = rawCompare(a, b);
    if (ord !== null) return ord < 0;
    const mm = this.metaOf(a, "__lt") ?? this.metaOf(b, "__lt");
    if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
    throw new LuaError(`attempt to compare ${this.typeName(a)} with ${this.typeName(b)}`);
  }

  *ltG(a: LuaValue, b: LuaValue): Gen<boolean> {
    const ord = rawCompare(a, b);
    if (ord !== null) return ord < 0;
    const mm = this.metaOf(a, "__lt") ?? this.metaOf(b, "__lt");
    if (mm !== null) return this.truthy((yield* this.apply(mm, [a, b]))[0] ?? null);
    throw new LuaError(`attempt to compare ${this.typeName(a)} with ${this.typeName(b)}`);
  }

  le(a: LuaValue, b: LuaValue): boolean {
    const ord = rawCompare(a, b);
    if (ord !== null) return ord <= 0;
    const mm = this.metaOf(a, "__le") ?? this.metaOf(b, "__le");
    if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
    const ltmm = this.metaOf(a, "__lt") ?? this.metaOf(b, "__lt");
    if (ltmm !== null) return !this.truthy(this.callValue(ltmm, [b, a])[0] ?? null);
    throw new LuaError(`attempt to compare ${this.typeName(a)} with ${this.typeName(b)}`);
  }

  *leG(a: LuaValue, b: LuaValue): Gen<boolean> {
    const ord = rawCompare(a, b);
    if (ord !== null) return ord <= 0;
    const mm = this.metaOf(a, "__le") ?? this.metaOf(b, "__le");
    if (mm !== null) return this.truthy((yield* this.apply(mm, [a, b]))[0] ?? null);
    const ltmm = this.metaOf(a, "__lt") ?? this.metaOf(b, "__lt");
    if (ltmm !== null) return !this.truthy((yield* this.apply(ltmm, [b, a]))[0] ?? null);
    throw new LuaError(`attempt to compare ${this.typeName(a)} with ${this.typeName(b)}`);
  }

  concat(a: LuaValue, b: LuaValue): LuaValue {
    const sa = concatStr(a);
    const sb = concatStr(b);
    if (sa !== null && sb !== null) return sa + sb;
    const mm = this.metaOf(a, "__concat") ?? this.metaOf(b, "__concat");
    if (mm !== null) return this.callValue(mm, [a, b])[0] ?? null;
    const bad = sa === null ? a : b;
    throw new LuaError(`attempt to concatenate a ${this.typeName(bad)} value`);
  }

  *concatG(a: LuaValue, b: LuaValue): Gen<LuaValue> {
    const sa = concatStr(a);
    const sb = concatStr(b);
    if (sa !== null && sb !== null) return sa + sb;
    const mm = this.metaOf(a, "__concat") ?? this.metaOf(b, "__concat");
    if (mm !== null) return (yield* this.apply(mm, [a, b]))[0] ?? null;
    const bad = sa === null ? a : b;
    throw new LuaError(`attempt to concatenate a ${this.typeName(bad)} value`);
  }


  errorPrefix(): string {
    return `${this.currentSource}:${this.currentLine || 1}: `;
  }

  /** Añade `nombre:línea:` a un error de runtime, como `luaG_runerror`. */
  atError(err: unknown): unknown {
    if (!(err instanceof LuaError)) return err;
    if (err.atPosition || err.line !== 0) return err;
    const where = this.currentSource;
    // `luaL_typeerror` saca el nombre de la función del marco de pila: con
    // código Lua llamando sale sin el prefijo de la biblioteca (y con
    // posición), con otra C llamando sale con él (y sin posición).
    if (err.nombreCorto) err.message = err.message.replace(/to '[^']*'/, `to '${err.nombreCorto}'`);
    err.message = `${where}:${this.currentLine || 1}: ${err.message}`;
    err.line = this.currentLine || 1;
    err.atPosition = true;
    return err;
  }

  arith(op: string, a: LuaValue, b: LuaValue): LuaValue {
    let x = a;
    let y = b;
    if (typeof x === "string") {
      const n = strToNum(x);
      if (n === null) return this.arithMeta(op, a, b);
      x = n;
    }
    if (typeof y === "string") {
      const n = strToNum(y);
      if (n === null) return this.arithMeta(op, a, b);
      y = n;
    }
    if (typeof x === "bigint" || typeof y === "bigint") {
      if (typeof x === "bigint" && typeof y === "bigint" && op !== "/" && op !== "^") {
        try {
          return intArith(op, toBigInt(x), toBigInt(y));
        } catch (err) {
          if (err instanceof RangeError) throw new LuaError(err.message);
          throw err;
        }
      }
      if (isBitOp(op)) {
        const xi = this.toInteger(x);
        const yi = this.toInteger(y);
        try {
          return intArith(op, toBigInt(xi), toBigInt(yi));
        } catch (err) {
          if (err instanceof RangeError) throw new LuaError(err.message);
          throw err;
        }
      }
    }
    if (isBitOp(op)) {
      const xi = this.toInteger(x);
      const yi = this.toInteger(y);
      try {
        return intArith(op, toBigInt(xi), toBigInt(yi));
      } catch (err) {
        if (err instanceof RangeError) throw new LuaError(err.message);
        throw err;
      }
    }
    const nx = this.optNumber(x);
    const ny = this.optNumber(y);
    if (nx === null || ny === null) return this.arithMeta(op, a, b);
    return floatArith(op, nx, ny);
  }

  private arithMeta(op: string, a: LuaValue, b: LuaValue): LuaValue {
    const event = ARITH_META[op];
    const mm = event ? (this.metaOf(a, event) ?? this.metaOf(b, event)) : null;
    if (mm !== null) return this.callValue(mm, [a, b])[0] ?? null;
    const bad = this.optNumber(a) === null && typeof a !== "string" ? a : b;
    throw new LuaError(`attempt to perform arithmetic on a ${this.typeName(bad)} value`);
  }

  private *arithMetaG(op: string, a: LuaValue, b: LuaValue): Gen<LuaValue> {
    const event = ARITH_META[op];
    const mm = event ? (this.metaOf(a, event) ?? this.metaOf(b, event)) : null;
    if (mm !== null) return (yield* this.apply(mm, [a, b]))[0] ?? null;
    const bad = this.optNumber(a) === null && typeof a !== "string" ? a : b;
    throw new LuaError(`attempt to perform arithmetic on a ${this.typeName(bad)} value`);
  }

  *arithG(op: string, a: LuaValue, b: LuaValue): Gen<LuaValue> {
    let x = a;
    let y = b;
    if (typeof x === "string") {
      const n = strToNum(x);
      if (n === null) return yield* this.arithMetaG(op, a, b);
      x = n;
    }
    if (typeof y === "string") {
      const n = strToNum(y);
      if (n === null) return yield* this.arithMetaG(op, a, b);
      y = n;
    }
    if (typeof x === "bigint" || typeof y === "bigint") {
      if (typeof x === "bigint" && typeof y === "bigint" && op !== "/" && op !== "^") {
        try {
          return intArith(op, toBigInt(x), toBigInt(y));
        } catch (err) {
          if (err instanceof RangeError) throw new LuaError(err.message);
          throw err;
        }
      }
      if (isBitOp(op)) {
        const xi = this.toInteger(x);
        const yi = this.toInteger(y);
        try {
          return intArith(op, toBigInt(xi), toBigInt(yi));
        } catch (err) {
          if (err instanceof RangeError) throw new LuaError(err.message);
          throw err;
        }
      }
    }
    if (isBitOp(op)) {
      const xi = this.toInteger(x);
      const yi = this.toInteger(y);
      try {
        return intArith(op, toBigInt(xi), toBigInt(yi));
      } catch (err) {
        if (err instanceof RangeError) throw new LuaError(err.message);
        throw err;
      }
    }
    const nx = this.optNumber(x);
    const ny = this.optNumber(y);
    if (nx === null || ny === null) return yield* this.arithMetaG(op, a, b);
    return floatArith(op, nx, ny);
  }

  unary(op: string, v: LuaValue): LuaValue {
    switch (op) {
      case "not":
        return !this.truthy(v);
      case "#":
        return this.length(v);
      case "-": {
        let x = v;
        if (typeof x === "string") {
          const n = strToNum(x);
          if (n === null) {
            const mm = this.metaOf(x, "__unm");
            if (mm !== null) return this.callValue(mm, [x])[0] ?? null;
            throw new LuaError("attempt to perform arithmetic on a string value");
          }
          x = n;
        }
        if (typeof x === "bigint") return intVal(-x);
        if (typeof x === "number") return -x;
        const mm = this.metaOf(x, "__unm");
        if (mm !== null) return this.callValue(mm, [x])[0] ?? null;
        throw new LuaError(`attempt to perform arithmetic on a ${this.typeName(x)} value`);
      }
      case "~": {
        if (typeof v === "string") {
          const n = strToNum(v);
          if (n !== null) v = n;
        }
        if (typeof v === "bigint") return intVal(~v);
        const mm = this.metaOf(v, "__bnot");
        if (mm !== null) return this.callValue(mm, [v])[0] ?? null;
        throw new LuaError("number has no integer representation");
      }
    }
    throw new LuaError(`unsupported unary operator '${op}'`);
  }

  *unaryG(op: string, v: LuaValue): Gen<LuaValue> {
    switch (op) {
      case "not":
        return !this.truthy(v);
      case "#":
        return yield* this.lengthG(v);
      case "-": {
        let x = v;
        if (typeof x === "string") {
          const n = strToNum(x);
          if (n === null) {
            const mm = this.metaOf(x, "__unm");
            if (mm !== null) return (yield* this.apply(mm, [x]))[0] ?? null;
            throw new LuaError("attempt to perform arithmetic on a string value");
          }
          x = n;
        }
        if (typeof x === "bigint") return intVal(-x);
        if (typeof x === "number") return -x;
        const mm = this.metaOf(x, "__unm");
        if (mm !== null) return (yield* this.apply(mm, [x]))[0] ?? null;
        throw new LuaError(`attempt to perform arithmetic on a ${this.typeName(x)} value`);
      }
      case "~": {
        if (typeof v === "string") {
          const n = strToNum(v);
          if (n !== null) v = n;
        }
        if (typeof v === "bigint") return intVal(~v);
        const mm = this.metaOf(v, "__bnot");
        if (mm !== null) return (yield* this.apply(mm, [v]))[0] ?? null;
        throw new LuaError("number has no integer representation");
      }
    }
    throw new LuaError(`unsupported unary operator '${op}'`);
  }

  // -------------------------------------------------------------- llamadas

  callValue(fn: LuaValue, args: LuaValue[]): LuaValue[] {
    this.fronteraC = true;
    const g = this.apply(fn, args);
    const r = g.next();
    if (!r.done) throw luaCCallError("attempt to yield across a C-call boundary");
    return r.value;
  }

  *apply(fn: LuaValue, args: LuaValue[], hint = ""): Gen<LuaValue[]> {
    try {
      return yield* this.applyInner(fn, args, hint);
    } catch (err) {
      if (isFunction(fn) && fn.kind === "native") throw err;
      throw this.atError(err);
    }
  }

  *applyInner(fn: LuaValue, args: LuaValue[], hint = ""): Gen<LuaValue[]> {
    this.tick();
    this.enC = this.fronteraC;
    this.fronteraC = false;
    if (!isFunction(fn)) {
      const mm = this.metaOf(fn, "__call");
      if (mm !== null) return yield* this.apply(mm, [fn, ...args]);
      throw new LuaError(`attempt to call a ${this.typeName(fn)} value${hint}`);
    }
    if (++this.depth > this.maxDepth) {
      this.depth--;
      throw new LuaError("stack overflow");
    }
    const frame: Frame = {
      name: fn.name ?? "?",
      source: fn.source,
      thread: this.current,
      fn,
      args,
      currentLine: -1,
      varargs: fn.vararg ? args.slice(fn.nparams ?? fn.params?.length ?? 0) : [],
    };
    this.frames.push(frame);
    try {
      this.fireDebugHook("call");
      if (fn.kind === "native") return yield* fn.native!(args);
      return yield* this.runLua(fn, args);
    } finally {
      this.fireDebugHook("return");
      this.depth--;
      this.frames.pop();
    }
  }

  // ----------------------------------------------------- locales <close>
  //
  // Lo que hace `luaF_close` de `lfunc.c` junto al bucle de
  // `luaD_closeprotected` de `ldo.c`, comprobado contra el binario 5.4.7:
  //
  //   · se cierra en ORDEN INVERSO de declaración;
  //   · `__close` recibe (valor, error-en-vuelo), y el error en vuelo es `nil`
  //     cuando la salida del bloque fue normal;
  //   · un `__close` que falla NO tapa nada: pasa a ser el error en vuelo, los
  //     cierres siguientes lo reciben como segundo argumento, y al salir del
  //     bloque se propaga el ÚLTIMO error.
  //
  // `closeList` (traducido síncrono), `closeListG` (traducido en generador),
  // `closeScopeOf` (walk-AST) y `drenar` son cuatro caminos de una regla medida
  // contra el binario y escrita en AGENTS: un error que huye de una corrutina sin
  // frontera protegida no corre ningún `__close`; esperan en `thread.closing` a
  // `coroutine.close`, con el mensaje de muerte como error en vuelo.

  /**
   * Si hay error en vuelo y el hilo actual es una corrutina sin llamadas
   * protegidas vivas, mueve los valores a `thread.closing` (en orden de cierre)
   * y devuelve `true`: ahí no se cierra. En el main y dentro de `pcall`/`xpcall`
   * los cierres corren. Los tres caminos llaman aquí, por eso la regla no está
   * tres veces.
   */
  aplaza(huyendo: boolean, valores: LuaValue[]): boolean {
    const t = huyendo ? this.current : null;
    if (t === null || t === this.mainThread || t.pcalls > 0 || this.managedTasks.has(t)) return false;
    for (let i = valores.length - 1; i >= 0; i--) t.closing.push(valores[i]);
    return true;
  }

  /**
   * Corre los `<close>` aplazados de un hilo, del interior al exterior, con `err`
   * como error en vuelo; si uno falla, los siguientes reciben su error. Es
   * frontera protegida (no aplaza). Devuelve el último error en vuelo o `null`.
   */
  drenar(thread: LuaThread, err: LuaValue | null): LuaValue | null {
    let actual = err;
    let ultimo: LuaValue | null = null;
    const anterior = this.current;
    const linea = this.currentLine;
    this.current = thread;
    try {
      while (thread.closing.length) {
        const cola = thread.closing.splice(0, thread.closing.length);
        for (const v of cola) {
          const r = this.cierra(v, actual);
          if (r === null) continue;
          ultimo = r.valor;
          actual = r.valor;
        }
      }
    } finally {
      this.current = anterior;
      this.currentLine = linea;
    }
    return ultimo;
  }

  /** El check de `checkclosemth` al declarar `local x <close> = v`. */
  closable(v: LuaValue, name: string): LuaValue {
    if (v === null || v === false) return v;
    if (this.metaOf(v, "__close") === null) {
      throw this.atError(new LuaError(`variable '${name}' got a non-closable value`));
    }
    return v;
  }

  /**
   * Cierra la lista de `<close>` de un bloque traducido, en orden inverso.
   * `err` es el valor del error en vuelo (`null` si la salida fue normal).
   * Devuelve la excepción con la que hay que seguir propagando, o `null` para
   * que siga la que hubiera. Vacía la lista, así que es idempotente: por eso
   * `coroutine.close` puede llamar a los cierres pendientes de un hilo
   * suspendido sin cerrar dos veces al terminar el `finally`.
   */
  closeList(list: LuaValue[], err: LuaValue | null, huyendo = false): unknown {
    if (!list.length) return null;
    const cola = list.splice(0, list.length);
    if (this.aplaza(huyendo, cola)) return null;
    let actual = err;
    let propagar: unknown = null;
    for (let i = cola.length - 1; i >= 0; i--) {
      const r = this.cierra(cola[i], actual);
      if (r === null) continue;
      propagar = r.fallo;
      actual = r.valor;
    }
    return propagar;
  }

  /** La versión cedente: bloques `<close>` dentro de una corutina traducida. */
  *closeListG(list: LuaValue[], err: LuaValue | null, huyendo = false): Gen<unknown> {
    if (!list.length) return null;
    const cola = list.splice(0, list.length);
    if (this.aplaza(huyendo, cola)) return null;
    let actual = err;
    let propagar: unknown = null;
    for (let i = cola.length - 1; i >= 0; i--) {
      const r = yield* this.cierraG(cola[i], actual);
      if (r === null) continue;
      propagar = r.fallo;
      actual = r.valor;
    }
    return propagar;
  }

  /** Un cierre, o `null` si no hay nada que cerrar / fue bien. */
  private cierra(v: LuaValue, err: LuaValue | null): { fallo: unknown; valor: LuaValue } | null {
    if (v === null || v === false) return null;
    const mm = this.metaOf(v, "__close");
    if (mm === null) return null;
    try {
      this.call(mm, [v, err]);
      return null;
    } catch (closeErr) {
      return { fallo: closeErr, valor: this.errorValue(closeErr) };
    }
  }

  private *cierraG(v: LuaValue, err: LuaValue | null): Gen<{ fallo: unknown; valor: LuaValue } | null> {
    if (v === null || v === false) return null;
    const mm = this.metaOf(v, "__close");
    if (mm === null) return null;
    try {
      yield* this.apply(mm, [v, err]);
      return null;
    } catch (closeErr) {
      return { fallo: closeErr, valor: this.errorValue(closeErr) };
    }
  }

  /**
   * Llama a `__close` de las locales `<close>` del ámbito, en orden inverso.
   * `err` es el error en curso (o null si la salida es normal), como en Lua.
   * Devuelve el error que hay que propagar en lugar del original, o `null`.
   */
  *closeScope(sc: Scope, err: LuaValue, huyendo = false): Gen<unknown> {
    const list = sc.toClose;
    if (!list.length) return null;
    sc.toClose = [];
    return yield* this.closeScopeOf(sc, list, err, huyendo);
  }

  /** Cierra una lista concreta de locales `<close>`. */
  *closeScopeOf(
    _sc: Scope,
    list: { name: string; value: LuaValue }[],
    err: LuaValue,
    huyendo = false,
  ): Gen<unknown> {
    if (this.aplaza(huyendo, list.map((e) => e.value))) return null;
    let actual = err;
    let propagar: unknown = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i].value;
      if (v === null || v === false) continue;
      const mm = this.metaOf(v, "__close");
      if (mm === null) continue;
      try {
        yield* this.apply(mm, [v, actual]);
      } catch (closeErr) {
        propagar = closeErr;
        actual = this.errorValue(closeErr);
      }
    }
    return propagar;
  }

  setGlobal(name: string, value: LuaValue, environment: LuaValue = this.globals) {
    if (!isTable(environment)) throw new LuaError(`attempt to index a ${this.typeName(environment)} value`);
    environment.rawset(name, value);
  }

  getGlobal(name: string, environment: LuaValue = this.globals): LuaValue {
    if (!isTable(environment)) throw new LuaError(`attempt to index a ${this.typeName(environment)} value`);
    return environment.rawget(name);
  }

  upvalueSlot(cellOrSlot: LuaUpvalueCell | LuaUpvalueSlot): LuaUpvalueSlot {
    return { cell: "cell" in cellOrSlot ? cellOrSlot.cell : cellOrSlot };
  }

  expose(name: string, fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>) {
    this.setNative(this.globals, name, fn);
  }

  /** Instala una función nativa como campo de una tabla. */
  setNative(target: LuaTable, name: string, fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>) {
    const native = function* (args: LuaValue[]) {
      const r = fn(args);
      // Ojo con las dos trampas: una tabla Lua tiene un método `next` y un
      // arreglo de valores es iterable. Sólo es un generador si tiene las dos
      // cosas, que es lo que devuelve una función nativa con `function*`.
      const g = r as Generator;
      if (r && typeof g.next === "function" && typeof g[Symbol.iterator] === "function") {
        return yield* (r as Generator<LuaValue[], LuaValue[], LuaValue[]>);
      }
      return r as LuaValue[];
    };
    const parts = name.split(".");
    target.rawset(parts[parts.length - 1], {
      kind: "native",
      native,
      name,
      id: ++this.tableSeq,
      taskable: name == "await",
    } as LuaFunction);
  }

  exposeSync(name: string, fn: (args: LuaValue[]) => LuaValue[]) {
    this.expose(name, fn);
  }

  stringify(v: LuaValue): string {
    return typeof v === "string" ? v : this.toStr(v);
  }

  toLua(value: unknown): LuaValue {
    if (value === null || value === undefined) return null;
    if (typeof value === "string") return toBytes(value);
    if (typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "bigint") return intVal(value);
    const t = this.newTable();
    if (Array.isArray(value)) {
      for (const v of value) t.rawset(t.len() + 1, this.toLua(v));
      return t;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      t.rawset(k, this.toLua(v));
    }
    return t;
  }


  protectedCall(fn: LuaValue, args: LuaValue[]): { ok: boolean; values: LuaValue[] } {
    const hilo = this.current;
    hilo.pcalls++;
    this.fronteraC = true;
    try {
      return { ok: true, values: this.callValue(fn, args) };
    } catch (err) {
      return { ok: false, values: [this.errorValue(err)] };
    } finally {
      hilo.pcalls--;
    }
  }

  errorValue(err: unknown): LuaValue {
    if (err instanceof LuaError) {
      // `error(nil, 0)` propaga nil, no el mensaje: `null` fue puesto a propósito.
      if (err.value !== undefined) return err.value as LuaValue;
      return err.message;
    }
    if (err instanceof RangeError) return "stack overflow";
    if (err instanceof Error) return err.message;
    return String(err);
  }

  traceback(message: string, level = 1, thread = this.current): string {
    const lines = [message, "stack traceback:"];
    const active = this.frames.filter((frame) => frame.thread === thread);
    for (let i = active.length - 1 - level, n = 0; i >= 0 && n < 12; i--, n++) {
      const frame = active[i];
      const compiledLua = frame.fn?.kind === "lua" || frame.fn?.compiled === true;
      const source = compiledLua
        ? (frame.source ?? "?").replace(/^[@=]/, "")
        : "[C]";
      const location = frame.currentLine > 0 ? `${source}:${frame.currentLine}` : source;
      const name = frame.name && frame.name !== "?"
        ? frame.name === "main" ? "in main chunk" : `in function '${frame.name}'`
        : "";
      lines.push(`\t${location}${name ? `: ${name}` : ""}`);
    }
    return lines.join("\n");
  }

  /**
   * Ejecuta el cuerpo de una función Lua. En la página las funciones del
   * programa están traducidas a JS; el `Interpreter` también atiende chunks
   * dinámicos de `load`, `loadfile` y `dofile`.
   */
  *runLua(fn: LuaFunction, args: LuaValue[]): Gen<LuaValue[]> {
    throw new LuaError(
      `this page's Lua was compiled to JavaScript, which cannot run the ` +
      `interpreted function '${fn.name ?? "?"}'`,
    );
  }

  /**
   * Compila un chunk a una función, sin ejecutarlo. El host base no incluye
   * compilador; `Interpreter` parsea e interpreta el AST también en navegador,
   * y el host de Node se configura desde `scripts/lua-compiler.mjs`.
   */
  compile(_source: string, _chunkName = "=(load)", _environment: LuaValue = this.globals): LuaFunction {
    throw new LuaError("dynamic compilation is not available in this host");
  }

  /** Fuente disponible para `loadfile`, `dofile` y el buscador Lua de `require`. */
  readFile(name: string): string | null {
    const path = normalizeVfsPath(name);
    if (path === null || path === "") return null;
    if (this.deletedFiles.has(path)) return null;
    return this.files.get(path) ?? this.vfs?.readFile(path) ?? this.loader?.(path) ?? null;
  }

  readFileAsync(name: string): Promise<string | null> {
    const path = normalizeVfsPath(name);
    if (path === null || path === "" || this.deletedFiles.has(path)) return Promise.resolve(null);
    const local = this.readFile(path);
    if (local !== null) return Promise.resolve(local);
    const ongoing = this.pendingReads.get(path);
    if (ongoing) return ongoing;
    const pending = (async () => {
      let contents = this.asyncLoader ? await this.asyncLoader(path) : null;
      if (this.deletedFiles.has(path)) return null;
      const afterLoader = this.readFile(path);
      if (afterLoader !== null) return afterLoader;
      if (contents === null && this.remote) {
        const url = remoteFileUrl(this.remote.baseUrl, path);
        const response = await this.remote.fetcher(url, { credentials: "omit", redirect: "error" });
        checkRemoteResponse(response, url, this.remote.baseUrl, path);
        contents = toBytes(await response.text());
      }
      if (this.deletedFiles.has(path)) return null;
      const current = this.readFile(path);
      if (current !== null) return current;
      if (contents !== null) this.files.set(path, contents);
      return contents;
    })().finally(() => this.pendingReads.delete(path));
    this.pendingReads.set(path, pending);
    return pending;
  }

  writeFile(name: string, contents: string): boolean {
    const path = normalizeVfsPath(name);
    if (path === null || path === "") return false;
    this.deletedFiles.delete(path);
    this.files.set(path, contents);
    this.vfs?.writeFile?.(path, contents);
    return true;
  }

  removeFile(name: string): boolean {
    const path = normalizeVfsPath(name);
    if (path === null || path === "") return false;
    if (this.readFile(path) === null) return false;
    this.files.delete(path);
    this.vfs?.removeFile?.(path);
    this.deletedFiles.add(path);
    return true;
  }

  renameFile(oldName: string, newName: string): boolean {
    const oldPath = normalizeVfsPath(oldName);
    const newPath = normalizeVfsPath(newName);
    if (oldPath === null || newPath === null || oldPath === "" || newPath === "") return false;
    const contents = this.readFile(oldPath);
    if (contents === null) return false;
    if (!this.files.has(oldPath) && this.vfs?.renameFile) {
      if (!this.vfs.renameFile(oldPath, newPath)) return false;
      this.files.delete(oldPath);
      this.files.delete(newPath);
      this.deletedFiles.add(oldPath);
      this.deletedFiles.delete(newPath);
      return true;
    }
    if (!this.writeFile(newPath, contents)) return false;
    this.removeFile(oldPath);
    return true;
  }

  /** El host base no incluye un compilador dinámico. */
  get supportsDynamicCompile(): boolean {
    return false;
  }

  // ------------------------------------------------------------ API de host

  /**
   * Crea un valor-función Lua a partir de una función JS generada por el
   * traductor. Es `kind: "native"` para el intérprete, pero con `jscall`
   * además: las llamadas desde código compilado no montan un generador.
   */
  fn(
    name: string,
    body: (args: LuaValue[]) => LuaValue[],
    source?: string,
    line?: number,
    lastLineDefined?: number,
    nparams?: number,
    vararg?: boolean,
    upvalues: LuaUpvalue[] = [],
    params: string[] = [],
    activeLines: number[] = [],
  ): LuaFunction {
    const host = this;
    let f: LuaFunction;
    // Un error dentro de código compilado lleva la posición igual que en una
    // función Lua interpretada: `apply` no lo ve (no pasa por él), así que se
    // añade aquí.
    const guarded = (args: LuaValue[]): LuaValue[] => host.withCompiledFrame(f, args, () => {
      try {
        return body(args);
      } catch (err) {
        // La pila de JS es el techo real de la recursión: se traduce al error
        // de Lua, con su posición, en vez de dejar un RangeError suelto.
        if (err instanceof RangeError) {
          throw new LuaError(`${host.currentSource}:${host.currentLine || 1}: stack overflow`);
        }
        throw host.atError(err);
      }
    });
    const native = function* (args: LuaValue[]) {
      return guarded(args);
    };
    f = {
      kind: "native",
      native,
      jscall: guarded,
      compiled: true,
      name,
      id: ++this.tableSeq,
      source,
      line,
      lastLineDefined,
      nparams,
      vararg,
      params,
      activeLines,
      nups: upvalues.length,
      upvalues,
    } as LuaFunction;
    return f;
  }

  private withCompiledFrame<T>(fn: LuaFunction, args: LuaValue[], body: () => T): T {
    if (this.frames[this.frames.length - 1]?.fn === fn) return body();
    const frame: Frame = {
      name: fn.name ?? "?",
      source: fn.source,
      thread: this.current,
      fn,
      args,
      currentLine: -1,
      varargs: fn.vararg ? args.slice(fn.nparams ?? fn.params?.length ?? 0) : [],
    };
    this.frames.push(frame);
    try {
      this.fireDebugHook("call");
      return body();
    } finally {
      this.fireDebugHook("return");
      this.frames.pop();
    }
  }

  /**
   * Como `fn`, pero el cuerpo es un generador de JS: puede ceder por una
   * coroutine estándar o esperar una Future gestionada. `taskable` marca esta
   * última capacidad para los límites de callbacks del navegador.
   *
   * No lleva `jscall` a propósito: si algo puramente síncrono la llama y la
   * función cede, `runSync` da el error de Lua en vez de tragar la suspensión.
   */
  gfn(
    name: string,
    body: (args: LuaValue[]) => Generator<LuaValue[], LuaValue[], LuaValue[]>,
    source?: string,
    line?: number,
    lastLineDefined?: number,
    nparams?: number,
    vararg?: boolean,
    upvalues: LuaUpvalue[] = [],
    params: string[] = [],
    activeLines: number[] = [],
    taskable = false,
  ): LuaFunction {
    const host = this;
    const guarded = function* (args: LuaValue[]): Gen<LuaValue[]> {
      try {
        return yield* body(args);
      } catch (err) {
        // La pila de JS es el techo: el desbordamiento se traduce al error de
        // Lua con su posición, igual que en `fn`.
        if (err instanceof RangeError) {
          throw new LuaError(`${host.currentSource}:${host.currentLine || 1}: stack overflow`);
        }
        throw host.atError(err);
      }
    };
    return {
      kind: "native",
      native: guarded,
      compiled: true,
      cesora: true,
      taskable,
      name,
      id: ++this.tableSeq,
      source,
      line,
      lastLineDefined,
      nparams,
      vararg,
      params,
      activeLines,
      nups: upvalues.length,
      upvalues,
    } as LuaFunction;
  }

  /** `obj:nombre(args)`: busca el método y pasa `obj` como primer argumento. */
  method(obj: LuaValue, name: string, args: LuaValue[]): LuaValue[] {
    const fn = this.index(obj, toBytes(name), 0, ` (method '${name}')`);
    return this.callAll(fn, [obj, ...args]);
  }

  /**
   * La forma cedente de `method`, para cuerpos traducidos a generador: el
   * método puede ceder y hay que dejarlo subir hasta su scheduler.
   */
  *methodG(obj: LuaValue, name: string, args: LuaValue[]): Gen<LuaValue[]> {
    const fn = yield* this.indexG(obj, toBytes(name), 0, ` (method '${name}')`);
    return yield* this.apply(fn, [obj, ...args]);
  }

  /** Escribir en un `<const>` es el error de Lua, no un TypeError de JS. */
  constAssign(name: string): never {
    throw new LuaError(`attempt to modify a const variable '${name}'`);
  }

  /** Marca la sentencia en curso, para los mensajes de error. */
  at(line: number, locals?: () => LocalAccess[]): void {
    if (!line) return;
    this.currentLine = line;
    const frame = this.frames[this.frames.length - 1];
    if (frame) {
      const newLine = frame.currentLine !== line;
      frame.currentLine = line;
      if (locals) frame.compiledLocals = locals();
      if (newLine) this.fireDebugHook("line", line);
    }
  }

  activeFrame(level: number, thread = this.current): Frame | null {
    if (!Number.isInteger(level) || level < 0) return null;
    const active = this.frames.filter((frame) => frame.thread === thread);
    return active[active.length - 1 - level] ?? null;
  }

  activeLocals(level: number, thread = this.current): LocalAccess[] {
    const frame = this.activeFrame(level, thread);
    if (!frame) return [];
    if (frame.compiledLocals) return frame.compiledLocals;
    if (frame.activeScope && frame.localsScope) return frame.activeScope.activeLocals(frame.localsScope);
    return [];
  }

  setActiveScope(scope: Scope): void {
    const frame = this.frames[this.frames.length - 1];
    if (frame?.fn?.kind === "lua") frame.activeScope = scope;
  }

  setCurrentLine(line: number): void {
    this.currentLine = line;
    const frame = this.frames[this.frames.length - 1];
    if (frame) {
      const newLine = frame.currentLine !== line;
      frame.currentLine = line;
      if (newLine) this.fireDebugHook("line", line);
    }
  }

  private fireDebugHook(event: "call" | "return" | "line" | "count", line?: number): void {
    const thread = this.current;
    const hook = thread.debugHook;
    if (!hook || thread.debugHookRunning) return;
    if (event === "count") {
      if (!thread.debugHookCount) return;
    } else if (!thread.debugHookMask.includes(event === "call" ? "c" : event === "return" ? "r" : "l")) {
      return;
    }
    thread.debugHookRunning = true;
    try {
      this.callAll(hook, [toBytes(event), line === undefined ? null : intVal(BigInt(line))]);
    } finally {
      thread.debugHookRunning = false;
    }
  }

  enterChunk(name: string, args: LuaValue[], environment: LuaValue = this.globals): object {
    const envSlot = this.upvalueSlot({ identity: {}, value: environment });
    const fn: LuaFunction = {
      kind: "lua",
      name: "main",
      source: name,
      compiled: true,
      params: [],
      vararg: true,
      nparams: 0,
      nups: 1,
      upvalues: [{ name: "_ENV", slot: envSlot }],
    };
    const frame: Frame = {
      name: "main",
      source: name,
      thread: this.current,
      fn,
      args,
      currentLine: -1,
      varargs: args,
    };
    this.frames.push(frame);
    return frame;
  }

  leaveChunk(token: object): void {
    const i = this.frames.lastIndexOf(token as Frame);
    if (i >= 0) this.frames.splice(i, 1);
  }

  chunkEnvSlot(token: object): LuaUpvalueSlot {
    return (token as Frame).fn?.upvalues?.[0]?.slot ?? this.globalEnvSlot;
  }

  /** Llamada rápida: función compilada sin generador, si no, `callValue`. */
  call(fn: LuaValue, args: LuaValue[], hint = ""): LuaValue[] {
    if (typeof fn === "object" && fn !== null && (fn as LuaFunction).jscall) {
      return (fn as LuaFunction).jscall!(args);
    }
    return this.runSync(fn, args, hint);
  }

  /** Como `callValue`, pero devolviendo la lista entera (contexto multi-valor). */
  callAll(fn: LuaValue, args: LuaValue[], hint = ""): LuaValue[] {
    if (typeof fn === "object" && fn !== null && (fn as LuaFunction).jscall) {
      return (fn as LuaFunction).jscall!(args);
    }
    return this.runSync(fn, args, hint);
  }

  private runSync(fn: LuaValue, args: LuaValue[], hint: string): LuaValue[] {
    const g = this.apply(fn, args, hint);
    const r = g.next();
    // Sólo se llega aquí cuando algo que NO es generador controla a uno que sí
    // cede: para Lua eso es una frontera C, y así se llama el error.
    if (!r.done) throw luaCCallError("attempt to yield across a C-call boundary");
    return r.value;
  }

  /** Primer valor de una llamada (contexto de un solo valor). */
  one(a: LuaValue[]): LuaValue {
    return a.length ? a[0] : null;
  }

  /** `...` a partir del enésimo parámetro. */
  rest(a: LuaValue[], n: number): LuaValue[] {
    return n <= a.length ? a.slice(n) : [];
  }

  /** Lista de valores de Lua: los últimos pueden ser los de una llamada. */
  list(items: LuaValue[], extra: LuaValue[] | null): LuaValue[] {
    return extra === null ? items : items.concat(extra);
  }

  /**
   * Construye una tabla como hace `eval` de la parte `"table"`: los campos
   * posicionales llenan la parte array (el último se expande si es una
   * llamada) y luego se asignan los campos con clave, con `__newindex`.
   */
  mkTable(pos: LuaValue[], extra: LuaValue[] | null, kv: [LuaValue, LuaValue][]): LuaTable {
    const t = this.newTable();
    let index = 1;
    for (const v of pos) t.rawset(BigInt(index++), v);
    if (extra !== null) {
      for (const v of extra) t.rawset(BigInt(index++), v);
    }
    for (const [k, v] of kv) this.setIndex(t, k, v);
    return t;
  }

  /**
   * Estado de un `for` numérico, con las reglas de `forprep`/`forlimit` de
   * `lvm.c`: entero si el inicio y el paso lo son, límite ajustado al entero
   * más próximo en la dirección del paso, y fin del bucle al desbordar.
   */
  forNew(fromV: LuaValue, toV: LuaValue, stepV: LuaValue): ForState | null {
    let s: ForState;
    if (typeof fromV === "bigint" && typeof stepV === "bigint") {
      const step = stepV;
      if (step === 0n) throw new LuaError("'for' step is zero");
      s = { int: true, i: fromV, limit: forLimit(toV, step), step };
    } else {
      const from = this.optNumber(fromV);
      const to = this.optNumber(toV);
      const step = this.optNumber(stepV);
      if (from === null || to === null || step === null) {
        throw new LuaError("'for' limit must be a number");
      }
      if (step === 0) throw new LuaError("'for' step is zero");
      s = { int: false, i: from, limit: to, step };
    }
    return this.inRange(s) ? s : null;
  }

  /** ¿Debe ejecutarse el cuerpo con el valor actual? */
  private inRange(s: ForState): boolean {
    if (s.int) {
      const i = s.i as bigint;
      const step = s.step as bigint;
      return step > 0n ? i <= (s.limit as bigint) : i >= (s.limit as bigint);
    }
    const i = s.i as number;
    const step = s.step as number;
    return step > 0 ? i <= (s.limit as number) : i >= (s.limit as number);
  }

  /** Siguiente vuelta del `for` numérico, o `null` para terminarlo. */
  forStep(s: ForState): ForState | null {
    if (s.int) {
      const next = (s.i as bigint) + (s.step as bigint);
      // Desbordamiento de 64 bits: el bucle termina, como en el oficial.
      if (next > 9223372036854775807n || next < -9223372036854775808n) return null;
      s.i = intVal(next);
    } else {
      s.i = (s.i as number) + (s.step as number);
    }
    return this.inRange(s) ? s : null;
  }
}

export interface ForState {
  int: boolean;
  i: bigint | number;
  limit: bigint | number;
  step: bigint | number;
}

/** Convierte el límite de un `for` entero, como `forlimit` de `lvm.c`. */
function forLimit(v: LuaValue, step: bigint): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "string") {
    const n = strToNum(v);
    if (n === null) throw new LuaError("'for' limit must be a number");
    v = n;
  }
  if (typeof v === "number") {
    if (v >= 9223372036854775808) return step > 0n ? MAX_INT : -9223372036854775807n;
    if (v < -9223372036854775808) return step > 0n ? MAX_INT : MIN_INT;
    const rounded = step < 0n ? Math.ceil(v) : Math.floor(v);
    return BigInt(rounded);
  }
  throw new LuaError("'for' limit must be a number");
}

// ------------------------------------------------------------------ ayudas

export function hexId(n: number): string {
  return n.toString(16).padStart(8, "0");
}

function isBitOp(op: string): boolean {
  return op === "&" || op === "|" || op === "~" || op === "<<" || op === ">>";
}

export function toBigInt(v: number | bigint): bigint {
  return typeof v === "bigint" ? v : BigInt(v);
}

export function rawCompare(a: LuaValue, b: LuaValue): number | null {
  if (isNum(a) && isNum(b)) return numCompare(a, b);
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  return null;
}
