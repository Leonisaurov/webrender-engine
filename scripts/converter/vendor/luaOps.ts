/**
 * Operaciones primitivas de Lua 5.4 sobre números y cadenas.
 *
 * Los enteros son `bigint` y dan la vuelta a 64 bits con signo, igual que
 * `lua_Integer`. Los flotantes son `number` (double). La comparación entre
 * ambos es exacta, como en `ltnum`/`lenum` de `lvm.c`.
 */

import { MAX_INT, MIN_INT, type LuaValue, intVal, toBig } from "./luaValues.ts";
import { numToStr } from "./luaNum.ts";

export const ARITH_META: Record<string, string> = {
  "+": "__add",
  "-": "__sub",
  "*": "__mul",
  "/": "__div",
  "//": "__idiv",
  "%": "__mod",
  "^": "__pow",
  "&": "__band",
  "|": "__bor",
  "~": "__bxor",
  "<<": "__shl",
  ">>": "__shr",
};

export const COMPARE_META: Record<string, string> = {
  "==": "__eq",
  "<": "__lt",
  "<=": "__le",
};

export function isNum(v: LuaValue): v is number | bigint {
  return typeof v === "number" || typeof v === "bigint";
}

/** Igualdad numérica exacta entre entero y flotante. */
export function numEq(a: number | bigint, b: number | bigint): boolean {
  if (typeof a === "bigint" && typeof b === "bigint") return a === b;
  if (typeof a === "number" && typeof b === "number") return a === b;
  const i = typeof a === "bigint" ? a : (b as bigint);
  const f = typeof a === "bigint" ? (b as number) : (a as number);
  if (!Number.isInteger(f)) return false;
  if (f < -9223372036854775808 || f >= 9223372036854775808) return false;
  return BigInt(f) === BigInt.asIntN(64, i);
}

/** -1, 0, 1 o null si no son comparables. */
export function numCompare(a: number | bigint, b: number | bigint): number | null {
  if (typeof a === "bigint" && typeof b === "bigint") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "bigint") return cmpIntFloat(a, b as number);
  return negate(cmpIntFloat(b as bigint, a as number));
}

function negate(n: number | null): number | null {
  return n === null ? null : -n;
}

function cmpIntFloat(i: bigint, f: number): number | null {
  if (Number.isNaN(f)) return null;
  if (f === Infinity) return -1;
  if (f === -Infinity) return 1;
  if (f >= 9223372036854775808) return -1;
  if (f < -9223372036854775808) return 1;
  // `Math.floor` es exacto en este rango; si `i` es menor que el suelo de `f`,
  // entonces es menor que `f`.
  const floor = Math.floor(f);
  const b = BigInt(floor);
  const ic = BigInt.asIntN(64, i);
  if (ic < b) return -1;
  if (ic > b) return 1;
  return f === floor ? 0 : -1;
}

/** Texto de un valor en una concatenación, o null si no es convertible. */
export function concatStr(v: LuaValue): string | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "bigint") return numToStr(v);
  return null;
}

export function intDiv(x: bigint, y: bigint): bigint {
  let q = x / y;
  if (x % y !== 0n && (x < 0n) !== (y < 0n)) q -= 1n;
  return BigInt.asIntN(64, q);
}

export function intMod(x: bigint, y: bigint): bigint {
  let r = x % y;
  if (r !== 0n && (r < 0n) !== (y < 0n)) r += y;
  return BigInt.asIntN(64, r);
}

/** Desplazamiento lógico de 64 bits, como `luaV_shiftl`. */
export function shiftLeft(x: bigint, n: bigint): bigint {
  if (n < 0n) return shiftRight(x, -n);
  if (n >= 64n) return 0n;
  return intVal(BigInt.asUintN(64, x) << n);
}

export function shiftRight(x: bigint, n: bigint): bigint {
  if (n < 0n) return shiftLeft(x, -n);
  if (n >= 64n) return 0n;
  return intVal(BigInt.asUintN(64, x) >> n);
}

/** Aplica un operador aritmético a dos enteros, con vuelta a 64 bits. */
export function intArith(op: string, a: bigint, b: bigint): LuaValue {
  const x = BigInt.asIntN(64, a);
  const y = BigInt.asIntN(64, b);
  switch (op) {
    case "+": return intVal(x + y);
    case "-": return intVal(x - y);
    case "*": return intVal(x * y);
    case "//":
      if (y === 0n) throw new RangeError("attempt to divide by zero");
      return intVal(intDiv(x, y));
    case "%":
      if (y === 0n) throw new RangeError("attempt to perform 'n%%0'");
      return intVal(intMod(x, y));
    case "&": return intVal(BigInt.asIntN(64, x & y));
    case "|": return intVal(BigInt.asIntN(64, x | y));
    case "~": return intVal(BigInt.asIntN(64, x ^ y));
    case "<<": return shiftLeft(x, y);
    case ">>": return shiftRight(x, y);
  }
  throw new RangeError(`unsupported integer operator '${op}'`);
}

/** Aplica un operador aritmético a dos flotantes. */
export function floatArith(op: string, a: number, b: number): number {
  switch (op) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": return a * b;
    case "/": return a / b;
    case "//": return Math.floor(a / b);
    case "%": {
      if (b === 0) return NaN;
      if (a === Infinity) return NaN;
      let r = a % b;
      if (r !== 0 && (r < 0) !== (b < 0)) r += b;
      return r;
    }
    case "^": return Math.pow(a, b);
  }
  throw new RangeError(`unsupported float operator '${op}'`);
}

export { MAX_INT, MIN_INT, toBig };
