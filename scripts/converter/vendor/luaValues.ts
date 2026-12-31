/**
 * Valores, tablas, ámbitos e hilos de Lua 5.4.
 *
 * Los enteros se guardan como `number` mientras son exactos y como `bigint`
 * cuando no; las operaciones que desbordan dan la vuelta a 64 bits como en el
 * Lua oficial. Las cadenas son cadenas de bytes (ver lexer.ts).
 */

import { LuaError } from "./lexer.ts";

export type LuaValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | LuaTable
  | LuaUserdata
  | LuaFunction
  | LuaThread;

export interface LuaUpvalueCell {
  identity: object;
  value: LuaValue;
}

export interface LuaUpvalueSlot {
  cell: LuaUpvalueCell;
}

export interface LuaUpvalue {
  name: string;
  slot: LuaUpvalueSlot;
}

export interface LuaFunction {
  kind: "lua" | "native";
  params?: string[];
  vararg?: boolean;
  body?: import("./parser.ts").Stat[];
  closure?: Scope;
  native?: NativeFn;
  /** Cuerpo compilado a JS síncrono: `call` no monta un generador. */
  jscall?: (args: LuaValue[]) => LuaValue[];
  /** Cuerpo traducido a generador de JS: esta función puede ceder. */
  cesora?: boolean;
  /** El cuerpo puede suspenderse con `task.await` y admite despacho gestionado. */
  taskable?: boolean;
  /** El cuerpo es código Lua traducido a JavaScript, no una función C. */
  compiled?: boolean;
  name?: string;
  source?: string;
  line?: number;
  lastLineDefined?: number;
  nparams?: number;
  nups?: number;
  activeLines?: number[];
  id?: number;
  upvalues?: LuaUpvalue[];
}

/** Las funciones nativas son generadores para poder suspenderlas. */
export type NativeFn = (args: LuaValue[]) => Generator<LuaValue[], LuaValue[], LuaValue[]>;

export type LuaKey = string | number | bigint | boolean | LuaTable | LuaUserdata | LuaFunction | LuaThread;

export type ThreadStatus = "suspended" | "running" | "normal" | "dead";

export const MAX_INT = 2n ** 63n - 1n;
export const MIN_INT = -(2n ** 63n);

export function isTable(v: LuaValue): v is LuaTable {
  return v instanceof LuaTable;
}

export function isFunction(v: LuaValue): v is LuaFunction {
  return (
    typeof v === "object" &&
    v !== null &&
    !(v instanceof LuaTable) &&
    !(v instanceof LuaUserdata) &&
    !(v instanceof LuaThread) &&
    ((v as LuaFunction).kind === "lua" || (v as LuaFunction).kind === "native")
  );
}

export function isThread(v: LuaValue): v is LuaThread {
  return v instanceof LuaThread;
}

export function isInteger(v: LuaValue): v is bigint {
  return typeof v === "bigint";
}

/**
 * Enteros de Lua: siempre `bigint`, con vuelta a 64 bits con signo.
 * (Un `number` es siempre un flotante, como en el intérprete oficial.)
 */
export function intVal(n: bigint): bigint {
  return BigInt.asIntN(64, n);
}

export function toBig(v: number | bigint): bigint {
  return typeof v === "bigint" ? v : BigInt(v);
}

/**
 * Un hilo (corrutina). El generador se crea al primer `resume` y se reanuda
 * con `next`, así que un `yield` en el fondo de la pila suspende todo.
 */
export class LuaThread {
  id: number;
  status: ThreadStatus;
  fn: LuaValue;
  gen: Generator<LuaValue[], LuaValue[], LuaValue[]> | null = null;
  /** El hilo que lo reanudó, para `coroutine.status` y las trazas. */
  parent: LuaThread | null;
  started = false;
  /** Error que mató al hilo, si murió por error. */
  error: LuaValue = null;
  /** Murió por error y aún no se han corrido sus `<close>` (ver `LuaHost.aplaza`). */
  muere = false;
  /** Cierres aplazados, ya en orden de cierre (del interior al exterior). */
  closing: LuaValue[] = [];
  /** Llamadas protegidas vivas en este hilo (`pcall`, `xpcall`): ahí sí se cierra. */
  pcalls = 0;
  debugHook: LuaFunction | null = null;
  debugHookMask = "";
  debugHookCount = 0;
  debugHookTicks = 0;
  debugHookRunning = false;

  constructor(id: number, fn: LuaValue = null, parent: LuaThread | null = null) {
    this.id = id;
    this.fn = fn;
    this.parent = parent;
    this.status = "suspended";
  }
}

export class LuaTable {
  arr: LuaValue[] = [];
  hash = new Map<LuaKey, LuaValue>();
  meta: LuaTable | null = null;
  id: number;

  constructor(id: number) {
    this.id = id;
  }

  rawget(key: LuaValue): LuaValue {
    if (typeof key === "number" || typeof key === "bigint") {
      const k = normNumKey(key);
      if (typeof k === "bigint") {
        if (k >= 1n && k <= BigInt(this.arr.length)) {
          const v = this.arr[Number(k) - 1];
          return v === undefined ? null : v;
        }
      }
      return this.hash.get(k) ?? null;
    }
    if (key === null) return null;
    return this.hash.get(key as LuaKey) ?? null;
  }

  rawset(key: LuaValue, value: LuaValue): void {
    if (typeof key === "number" || typeof key === "bigint") {
      const k = normNumKey(key);
      if (typeof k === "bigint" && k >= 1n && k <= 9007199254740991n) {
        const idx = Number(k) - 1;
        if (idx < this.arr.length) {
          this.arr[idx] = value;
          if (value === null) this.trim();
          return;
        }
        if (idx === this.arr.length) {
          if (value !== null) {
            this.arr.push(value);
            // La clave puede llevar en el hash desde antes de que la parte
            // array llegara hasta aquí (t[3] primero, t[1] y t[2] después).
            // Si no se quita, queda duplicada y `next` vuelve a entregarla
            // después del array: el bucle `pairs` no termina nunca.
            this.hash.delete(k);
            // Y arrastra del hash las claves que continúan la secuencia: es
            // lo que consigue el rehash del Lua oficial al crecer la parte
            // array. Sin esto, # de una tabla ya contigua se queda corto.
            let next = k + 1n;
            while (this.hash.has(next)) {
              this.arr.push(this.hash.get(next) as LuaValue);
              this.hash.delete(next);
              next += 1n;
            }
          }
          return;
        }
      }
      if (value === null) this.hash.delete(k);
      else this.hash.set(k, value);
      return;
    }
    if (key === null) throw new LuaError("table index is nil");
    if (typeof key === "number" && Number.isNaN(key)) {
      throw new LuaError("table index is NaN");
    }
    if (value === null) this.hash.delete(key as LuaKey);
    else this.hash.set(key as LuaKey, value);
  }

  private trim() {
    while (this.arr.length && this.arr[this.arr.length - 1] === null) this.arr.pop();
  }

  /** Devuelve una frontera válida, como el `#` de Lua. */
  len(): number {
    this.trim();
    return this.arr.length;
  }

  keys(): LuaKey[] {
    const out: LuaKey[] = [];
    for (let i = 0; i < this.arr.length; i++) {
      if (this.arr[i] !== null && this.arr[i] !== undefined) out.push(BigInt(i + 1));
    }
    for (const k of this.hash.keys()) out.push(k);
    return out;
  }

  next(key: LuaValue): [LuaKey, LuaValue] | null {
    const count = this.arr.length;
    if (key === null) {
      for (let i = 0; i < count; i++) {
        if (this.arr[i] !== null && this.arr[i] !== undefined) return [BigInt(i + 1), this.arr[i]];
      }
      for (const [k, v] of this.hash) return [k, v];
      return null;
    }
    const nk = normNumKey(key as number | bigint);
    if (typeof nk === "bigint" && nk >= 1n && nk <= BigInt(count)) {
      for (let i = Number(nk); i < count; i++) {
        if (this.arr[i] !== null && this.arr[i] !== undefined) return [BigInt(i + 1), this.arr[i]];
      }
      for (const [k, v] of this.hash) return [k, v];
      return null;
    }
    let found = false;
    for (const [k, v] of this.hash) {
      if (found) return [k, v];
      if (k === nk) found = true;
    }
    return null;
  }
}

/** Objeto opaco del host con metatabla y uservalues como userdata de Lua 5.4. */
export class LuaUserdata {
  meta: LuaTable | null = null;
  uservalues: LuaValue[];
  readonly id: number;
  readonly payload: unknown;

  constructor(id: number, payload: unknown, uservalueCount = 1) {
    if (!Number.isSafeInteger(uservalueCount) || uservalueCount < 0) {
      throw new RangeError("invalid userdata uservalue count");
    }
    this.id = id;
    this.payload = payload;
    this.uservalues = Array.from({ length: uservalueCount }, () => null);
  }
}

export function isUserdata(v: LuaValue): v is LuaUserdata {
  return v instanceof LuaUserdata;
}

/**
 * Las claves numéricas enteras se guardan como `bigint`. Un flotante con valor
 * entero es la misma clave, igual que en Lua.
 */
function normNumKey(k: number | bigint): number | bigint {
  if (typeof k === "bigint") return BigInt.asIntN(64, k);
  if (Number.isNaN(k)) return k;
  if (!Number.isFinite(k)) return k;
  if (Number.isInteger(k) && Math.abs(k) < 9223372036854775808) {
    return intVal(BigInt(k));
  }
  return k;
}

export class Scope {
  vars = new Map<string, LuaValue>();
  localNames: string[] = [];
  upvalues = new Map<string, LuaUpvalueSlot>();
  private cells = new Map<string, LuaUpvalueCell>();
  parent: Scope | null;
  /** Argumentos extra de una función vararg, vistos por `...`. */
  varargs: LuaValue[] | null = null;
  /**
   * Tabla de globales (`_ENV`). Solo la usa el ámbito raíz: una variable que
   * no existe en ningún ámbito se lee y se escribe ahí.
   */
  fallback: LuaTable | null = null;
  /**
   * Locales `<close>` declaradas aquí, para cerrarlas al salir del bloque.
   * `pc` es el índice de la sentencia que las declaró: un `goto` hacia atrás
   * dentro del mismo bloque cierra sólo las que van después de la etiqueta.
   */
  toClose: { name: string; value: LuaValue; pc?: number }[] = [];
  /** Nombres `<const>` declarados aquí: asignarles es el error de Lua. */
  consts = new Set<string>();

  constructor(parent: Scope | null = null) {
    this.parent = parent;
  }

  has(name: string): boolean {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) return true;
      if (s.upvalues.has(name)) return true;
      s = s.parent;
    }
    const globals = this.environment();
    return globals ? globals.rawget(name) !== null : false;
  }

  get(name: string): LuaValue {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) return s.vars.get(name)!;
      const upvalue = s.upvalues.get(name);
      if (upvalue) return upvalue.cell.value;
      s = s.parent;
    }
    const globals = this.environment();
    return globals ? globals.rawget(name) : null;
  }

  getVarargs(): LuaValue[] {
    let s: Scope | null = this;
    while (s) {
      if (s.varargs) return s.varargs;
      s = s.parent;
    }
    return [];
  }

  /** Verdadero si el nombre es una local (no una global) visible aquí. */
  isLocal(name: string): boolean {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) return true;
      if (s.upvalues.has(name)) return true;
      s = s.parent;
    }
    return false;
  }

  set(name: string, value: LuaValue) {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) {
        s.vars.set(name, value);
        return;
      }
      const upvalue = s.upvalues.get(name);
      if (upvalue) {
        upvalue.cell.value = value;
        return;
      }
      s = s.parent;
    }
    const globals = this.environment();
    if (globals) globals.rawset(name, value);
    else this.root().vars.set(name, value);
  }

  /** ¿El nombre es una `<const>` visible desde aquí? */
  isConst(name: string): boolean {
    let s: Scope | null = this;
    while (s) {
      if (s.consts.has(name)) return true;
      if (s.vars.has(name)) return false;
      s = s.parent;
    }
    return false;
  }

  declare(name: string, value: LuaValue) {
    const cell = this.cells.get(name);
    if (cell) {
      Object.defineProperty(cell, "value", { value: cell.value, writable: true });
      this.cells.delete(name);
    }
    if (!this.vars.has(name)) this.localNames.push(name);
    this.vars.set(name, value);
  }

  activeLocals(functionScope: Scope): { name: string; get(): LuaValue; set(value: LuaValue): void }[] {
    const chain: Scope[] = [];
    let scope: Scope | null = this;
    while (scope) {
      chain.push(scope);
      if (scope === functionScope) break;
      scope = scope.parent;
    }
    if (chain[chain.length - 1] !== functionScope) return [];
    const locals: { name: string; get(): LuaValue; set(value: LuaValue): void }[] = [];
    for (const active of chain.reverse()) {
      for (const name of active.localNames) {
        if (!active.vars.has(name)) continue;
        locals.push({
          name,
          get: () => active.vars.get(name) ?? null,
          set: (value) => active.vars.set(name, value),
        });
      }
    }
    return locals;
  }

  /** Celda estable para closures, `debug.upvalueid` y `debug.upvaluejoin`. */
  upvalueCell(name: string): LuaUpvalueCell | null {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) {
        let cell = s.cells.get(name);
        if (!cell) {
          cell = { identity: {} } as LuaUpvalueCell;
          Object.defineProperty(cell, "value", {
            get: () => s!.vars.get(name) ?? null,
            set: (value: LuaValue) => s!.vars.set(name, value),
            configurable: true,
          });
          s.cells.set(name, cell);
        }
        return cell;
      }
      const upvalue = s.upvalues.get(name);
      if (upvalue) return upvalue.cell;
      s = s.parent;
    }
    return null;
  }

  private environment(): LuaTable | null {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has("_ENV")) {
        const env = s.vars.get("_ENV")!;
        return env instanceof LuaTable ? env : null;
      }
      const upvalue = s.upvalues.get("_ENV");
      if (upvalue) {
        const env = upvalue.cell.value;
        return env instanceof LuaTable ? env : null;
      }
      s = s.parent;
    }
    return this.root().fallback;
  }

  root(): Scope {
    let s: Scope = this;
    while (s.parent) s = s.parent;
    return s;
  }
}
