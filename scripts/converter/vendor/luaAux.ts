/**
 * Ayudas para implementar la librería estándar: comprobación de argumentos,
 * conversión de índices y mensajes de error como los de `luaL_argerror`.
 */

import { LuaError } from "./lexer.ts";
import type { LuaHost } from "./luaHost.ts";
import type { LuaFunction, LuaValue } from "./luaValues.ts";
import { isTable, LuaTable, isInteger } from "./luaValues.ts";
import { strToNum } from "./luaNum.ts";

/** Error de argumento: `bad argument #n to 'fn' (msg)`. */
export function argError(n: number, fn: string, message: string): never {
  throw new LuaError(`bad argument #${n} to '${fn}' (${message})`);
}

export function typeArgError(
  n: number,
  fn: string,
  expected: string,
  got: LuaValue | undefined,
  I: LuaHost,
): never {
  // Sin argumento, `luaL_typename` dice "no value" (no "nil"): es lo que imprime
  // el binario en `bad argument #1 to 'coroutine.create'`.
  const tipo = got === undefined ? "no value" : I.typeName(got);
  const err = new LuaError(`bad argument #${n} to '${fn}' (${expected} expected, got ${tipo})`);
  const punto = fn.lastIndexOf(".");
  if (punto >= 0) err.nombreCorto = fn.slice(punto + 1);
  throw err;
}

export function checkAny(args: LuaValue[], n: number, fn: string): LuaValue {
  if (n > args.length) argError(n, fn, "value expected");
  return args[n - 1] ?? null;
}

export function checkString(args: LuaValue[], n: number, fn: string, I: LuaHost): string {
  const v = n <= args.length ? args[n - 1] : null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "bigint") return I.toStr(v);
  return typeArgError(n, fn, "string", v, I);
}

/** Cadena o número: `luaL_checknumber` acepta cadenas numéricas. */
export function checkNumber(args: LuaValue[], n: number, fn: string, I: LuaHost): number {
  const v = n <= args.length ? args[n - 1] : null;
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") {
    const x = strToNum(v);
    if (x !== null) return Number(x);
  }
  return typeArgError(n, fn, "number", v, I);
}

export function checkInteger(args: LuaValue[], n: number, fn: string, I: LuaHost): number | bigint {
  const v = n <= args.length ? args[n - 1] : null;
  if (typeof v === "bigint") return v;
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string") {
    const x = strToNum(v);
    if (x !== null && isInteger(x)) return x;
    if (x !== null) argError(n, fn, "number has no integer representation");
  }
  return typeArgError(n, fn, "number", v, I);
}

export function optInteger(args: LuaValue[], n: number, fn: string, I: LuaHost, def: number | bigint): number | bigint {
  const v = n <= args.length ? args[n - 1] : null;
  if (v === null || v === undefined) return def;
  return checkInteger(args, n, fn, I);
}

export function checkTable(args: LuaValue[], n: number, fn: string, I: LuaHost): LuaTable {
  const v = n <= args.length ? args[n - 1] : null;
  if (isTable(v)) return v;
  return typeArgError(n, fn, "table", v, I);
}

export function optTable(args: LuaValue[], n: number, fn: string, I: LuaHost): LuaTable | null {
  const v = n <= args.length ? args[n - 1] : null;
  if (v === null || v === undefined) return null;
  return checkTable(args, n, fn, I);
}

export function checkFunction(args: LuaValue[], n: number, fn: string, I: LuaHost): LuaFunction {
  const v = n <= args.length ? args[n - 1] : undefined;
  if (typeof v === "object" && v !== null && "kind" in (v as object)) return v as LuaFunction;
  return typeArgError(n, fn, "function", v, I);
}

/** Índice relativo a una cadena: `posrelatI`. */
export function posRelative(pos: number, len: number): number {
  if (pos >= 0) return pos;
  if (pos < -len) return 0;
  return len + pos + 1;
}

/** Índice normalizado a base 0; -1 si cae fuera. */
export function strIndex(pos: number, len: number): number {
  const p = posRelative(pos, len);
  if (p < 1 || p > len + 1) return -1;
  return p - 1;
}

export function toInt(v: LuaValue, I: LuaHost): number {
  const x = I.toInteger(v);
  return Number(x);
}
