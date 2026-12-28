/**
 * Mundo de valores de Lua 5.4: tablas, metatablas, operadores, llamadas y la
 * librería estándar. Es todo lo que necesita un programa Lua *ya traducido* a
 * JavaScript: las sentencias y los bucles los escribe el traductor
 * (`emit.ts`) como JS de verdad, y aquí vive sólo la semántica de los valores.
 *
 * `Interpreter` (interp.ts) extiende esta clase con el walk-AST, que es lo que
 * se usa en el servidor para ejecutar la página sin traducirla. El navegador
 * carga esta clase y no el walk-AST ni el analizador.
 *
 * Los enteros son `bigint`, los flotantes `number`, las cadenas son cadenas de
 * bytes (ver lexer.ts) y `nil` es `null`.
 */

import { LuaError, toBytes, luaCCallError } from "./lexer.ts";
import {
  type LuaFunction,
  type LuaValue,
  Scope,
  LuaTable,
  LuaThread,
  LuaUserdata,
  intVal,
  isFunction,
  isInteger,
  isTable,
  isThread,
  isUserdata,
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
  line?: number;
}

export class LuaHost {
  globals: LuaTable;
  out: string[] = [];
  warnings: string[] = [];
  env: Record<string, string | undefined> = {};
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
  packageLoaded: LuaTable | null = null;
  /** Registro de la librería estándar (metatablas de tipos). */
  registry: LuaTable;
  clockStart = Date.now();
  /** Línea de la sentencia en curso, para los mensajes de error. */
  currentLine = 0;
  /** Nombre legible del chunk en curso. */
  currentSource = "?";
  /** Ámbito raíz: las globales viven en `globals`, no en el mapa del ámbito. */
  rootScope: Scope;

  constructor() {
    this.globals = this.newTable();
    this.mainThread = new LuaThread(++this.tableSeq, null);
    this.mainThread.status = "running";
    this.current = this.mainThread;
    this.registry = this.newTable();
    this.stringMeta = this.newTable();
    this.stringMeta.rawset("__index", this.newTable());
    this.rootScope = new Scope(null);
    this.rootScope.fallback = this.globals;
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
  }

  /**
   * Empieza una ejecución: un chunk en el servidor, un manejador de evento o
   * un temporizador en la página. Vuelve a armar la comprobación de reloj, que
   * va por bloques de `timeStride` pasos para no llamar a `Date.now()` en cada
   * sentencia.
   */
  beginRun(millis = this.maxMillis): void {
    this.steps = 0;
    this.deadline = Date.now() + millis;
    this.nextTimeCheck = 0;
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

  newUserdata(payload: unknown, meta: LuaTable | null = null): LuaUserdata {
    return new LuaUserdata(++this.tableSeq, payload, meta);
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
    if (isThread(v)) return "thread";
    if (isFunction(v)) return "function";
    return "userdata";
  }

  toStr(v: LuaValue): string {
    if (typeof v === "string") return v;
    if (isTable(v)) {
      const mm = this.metaOf(v, "__tostring");
      if (mm !== null) {
        const s = this.callValue(mm, [v])[0] ?? null;
        if (typeof s === "string") return s;
        if (typeof s === "number" || typeof s === "bigint") return numToStr(s);
        throw new LuaError("'__tostring' must return a string");
      }
      const name = this.metaOf(v, "__name");
      return `${typeof name === "string" ? name : "table"}: 0x${hexId(v.id)}`;
    }
    if (isThread(v)) return `thread: 0x${hexId(v.id)}`;
    if (isFunction(v)) return `function: 0x${hexId(v.id ?? 0)}`;
    if (isUserdata(v)) {
      const mm = this.metaOf(v, "__tostring");
      if (mm !== null) {
        const s = this.callValue(mm, [v])[0] ?? null;
        if (typeof s === "string") return s;
        if (typeof s === "number" || typeof s === "bigint") return numToStr(s);
        throw new LuaError("'__tostring' must return a string");
      }
      const name = this.metaOf(v, "__name");
      return `${typeof name === "string" ? name : "userdata"}: 0x${hexId(v.id)}`;
    }
    if (v === null) return "nil";
    if (typeof v === "boolean") return v ? "true" : "false";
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
    return meta ? meta.rawget(event) : null;
  }

  getMetatable(v: LuaValue): LuaTable | null {
    if (isTable(v)) return v.meta;
    if (isUserdata(v)) return v.meta;
    if (typeof v === "string") return this.stringMeta;
    return null;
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

  length(v: LuaValue): bigint {
    if (typeof v === "string") return BigInt(v.length);
    if (isTable(v)) {
      const mm = this.metaOf(v, "__len");
      if (mm !== null) return this.toInteger(this.callValue(mm, [v])[0] ?? null);
      return BigInt(v.len());
    }
    const mm = this.metaOf(v, "__len");
    if (mm !== null) return this.toInteger(this.callValue(mm, [v])[0] ?? null);
    throw new LuaError(`attempt to get length of a ${this.typeName(v)} value`);
  }

  // ------------------------------------------------------------ operadores

  eq(a: LuaValue, b: LuaValue): boolean {
    if (a === b) return true;
    if (isNum(a) && isNum(b)) return numEq(a, b);
    if (isTable(a) && isTable(b)) {
      const mm = this.metaOf(a, "__eq") ?? this.metaOf(b, "__eq");
      if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
    }
    if (isUserdata(a) && isUserdata(b)) {
      const mm = this.metaOf(a, "__eq") ?? this.metaOf(b, "__eq");
      if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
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

  le(a: LuaValue, b: LuaValue): boolean {
    const ord = rawCompare(a, b);
    if (ord !== null) return ord <= 0;
    const mm = this.metaOf(a, "__le") ?? this.metaOf(b, "__le");
    if (mm !== null) return this.truthy(this.callValue(mm, [a, b])[0] ?? null);
    const ltmm = this.metaOf(a, "__lt") ?? this.metaOf(b, "__lt");
    if (ltmm !== null) return !this.truthy(this.callValue(ltmm, [b, a])[0] ?? null);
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
    this.frames.push({ name: fn.name ?? "?", source: fn.source });
    try {
      if (fn.kind === "native") return yield* fn.native!(args);
      return yield* this.runLua(fn, args);
    } finally {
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
    if (t === null || t === this.mainThread || t.pcalls > 0) return false;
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

  setGlobal(name: string, value: LuaValue) {
    this.globals.rawset(name, value);
  }

  getGlobal(name: string): LuaValue {
    return this.globals.rawget(name);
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

  traceback(message: string): string {
    const lines = [message, "stack traceback:"];
    for (let i = this.frames.length - 1, n = 0; i >= 0 && n < 12; i--, n++) {
      lines.push(`\t${this.frames[i].name}`);
    }
    return lines.join("\n");
  }

  /**
   * Ejecuta el cuerpo de una función Lua. Aquí no hay AST que recorrer: lo
   * hace `Interpreter` (servidor) o el código generado (página). Una página
   * traducida a JS nunca llega a esto, porque sus funciones ya son JS.
   */
  *runLua(fn: LuaFunction, args: LuaValue[]): Gen<LuaValue[]> {
    throw new LuaError(
      `this page's Lua was compiled to JavaScript, which cannot run the ` +
      `interpreted function '${fn.name ?? "?"}'`,
    );
  }

  /**
   * Compila un chunk a una función, sin ejecutarlo. Aquí no hay analizador: lo
   * aporta `Interpreter` (servidor); en la página `load` no existe y esto
   * nunca se llama, pero la firma vive en el host para que `stdlib.ts` hable
   * de un solo tipo.
   */
  compile(_source: string, _chunkName = "=(load)"): LuaFunction {
    throw new LuaError("load is not available on this page");
  }

  // ------------------------------------------------------------ API de host

  /**
   * Crea un valor-función Lua a partir de una función JS generada por el
   * traductor. Es `kind: "native"` para el intérprete, pero con `jscall`
   * además: las llamadas desde código compilado no montan un generador.
   */
  fn(name: string, body: (args: LuaValue[]) => LuaValue[], source?: string): LuaFunction {
    const host = this;
    // Un error dentro de código compilado lleva la posición igual que en una
    // función Lua interpretada: `apply` no lo ve (no pasa por él), así que se
    // añade aquí.
    const guarded = (args: LuaValue[]): LuaValue[] => {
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
    };
    const native = function* (args: LuaValue[]) {
      return guarded(args);
    };
    const f = {
      kind: "native",
      native,
      jscall: guarded,
      compiled: true,
      name,
      id: ++this.tableSeq,
      source,
    } as LuaFunction;
    return f;
  }

  /**
   * Como `fn`, pero el cuerpo es un generador de JS: la función puede ceder.
   * Lo decide `emit.ts` con su análisis de alcanzabilidad de `coroutine.yield`;
   * lo que no llega a ninguna corutina sigue saliendo con `fn`, que es más
   * rápido (bucle de 3M de vueltas: ~240 ms sin generador).
   *
   * No lleva `jscall` a propósito: si algo puramente síncrono la llama y la
   * función cede, `runSync` da el error de Lua en vez de tragar la suspensión.
   */
  gfn(
    name: string,
    body: (args: LuaValue[]) => Generator<LuaValue[], LuaValue[], LuaValue[]>,
    source?: string,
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
      name,
      id: ++this.tableSeq,
      source,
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
    const fn = this.index(obj, toBytes(name), 0, ` (method '${name}')`);
    return yield* this.apply(fn, [obj, ...args]);
  }

  /** Escribir en un `<const>` es el error de Lua, no un TypeError de JS. */
  constAssign(name: string): never {
    throw new LuaError(`attempt to modify a const variable '${name}'`);
  }

  /** Marca la sentencia en curso, para los mensajes de error. */
  at(line: number): void {
    if (line) this.currentLine = line;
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
