/**
 * Biblioteca `table` de Lua 5.4.
 */

import { LuaError } from "./lexer.ts";
import type { LuaHost } from "./luaHost.ts";
import type { LuaTable, LuaValue } from "./luaValues.ts";
import { isTable, intVal } from "./luaValues.ts";
import { strToNum } from "./luaNum.ts";
import { argError, checkInteger, checkTable, optInteger } from "./luaAux.ts";

export function installTable(I: LuaHost): LuaTable {
  const t = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[]) => I.setNative(t, name, fn);

  put("insert", (args) => {
    const tbl = checkTable(args, 1, "insert", I);
    const n = tbl.len();
    if (args.length === 2) {
      tbl.rawset(n + 1, args[1] ?? null);
      return [];
    }
    const pos = Number(checkInteger(args, 2, "insert", I));
    if (pos < 1 || pos > n + 1) argError(2, "insert", "position out of bounds");
    for (let i = n + 1; i > pos; i--) {
      tbl.rawset(i, tbl.rawget(i - 1));
    }
    tbl.rawset(pos, args[2] ?? null);
    return [];
  });

  put("remove", (args) => {
    const tbl = checkTable(args, 1, "remove", I);
    const n = tbl.len();
    const pos = Number(optInteger(args, 2, "remove", I, n));
    if (n === 0 && (args.length < 2 || args[1] === null)) return [null];
    if (n + 1 === pos) {
      const v = tbl.rawget(n);
      tbl.rawset(n, null);
      return [v];
    }
    if (n > 0 && (pos < 1 || pos > n + 1)) argError(2, "remove", "position out of bounds");
    const removed = tbl.rawget(pos);
    for (let i = pos; i < n; i++) {
      tbl.rawset(i, tbl.rawget(i + 1));
    }
    tbl.rawset(n, null);
    return [removed];
  });

  put("concat", (args) => {
    const tbl = checkTable(args, 1, "concat", I);
    const sep = args.length >= 2 && args[1] !== null ? I.toStr(args[1]) : "";
    const i = Number(optInteger(args, 3, "concat", I, 1));
    const j = Number(optInteger(args, 4, "concat", I, tbl.len()));
    const parts: string[] = [];
    for (let k = i; k <= j; k++) {
      const v = tbl.rawget(k);
      if (typeof v === "string") parts.push(v);
      else if (typeof v === "number" || typeof v === "bigint") parts.push(I.toStr(v));
      else throw new LuaError(`invalid value (at index ${k}) in table for 'concat'`);
    }
    return [parts.join(sep)];
  });

  put("unpack", (args) => {
    const tbl = checkTable(args, 1, "unpack", I);
    const i = Number(optInteger(args, 2, "unpack", I, 1));
    const j = Number(optInteger(args, 3, "unpack", I, tbl.len()));
    const out: LuaValue[] = [];
    if (j - i >= 1_000_000) throw new LuaError("too many results to unpack");
    for (let k = i; k <= j; k++) out.push(tbl.rawget(k));
    return out;
  });

  put("pack", (args) => {
    const t = I.newTable();
    for (let i = 0; i < args.length; i++) t.rawset(i + 1, args[i]);
    t.rawset("n", intVal(BigInt(args.length)));
    return [t];
  });

  put("sort", (args) => {
    const tbl = checkTable(args, 1, "sort", I);
    const comp = args.length >= 2 ? args[1] ?? null : null;
    if (comp !== null && typeof comp !== "object") argError(2, "sort", "function expected");
    const n = tbl.len();
    const items = new Array<LuaValue>(n);
    for (let i = 0; i < n; i++) items[i] = tbl.rawget(i + 1);

    const less = (a: LuaValue, b: LuaValue): boolean => {
      if (comp !== null) return I.truthy(I.callValue(comp, [a, b])[0] ?? null);
      return I.lt(a, b);
    };
    items.sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
    for (let i = 0; i < n; i++) tbl.rawset(i + 1, items[i]);
    return [];
  });

  put("move", (args) => {
    const a1 = checkTable(args, 1, "move", I);
    const f = Number(checkInteger(args, 2, "move", I));
    const e = Number(checkInteger(args, 3, "move", I));
    const tpos = Number(checkInteger(args, 4, "move", I));
    const a2 = args.length >= 5 && args[4] !== null ? checkTable(args, 5, "move", I) : a1;
    if (e >= f) {
      if (tpos > f && tpos <= e && a1 === a2) {
        for (let i = e - f; i >= 0; i--) a2.rawset(tpos + i, a1.rawget(f + i));
      } else {
        for (let i = 0; i <= e - f; i++) a2.rawset(tpos + i, a1.rawget(f + i));
      }
    }
    return [a2];
  });

  return t;
}

/** Convierte un entero de Lua a `number` sin sorpresas. */
export function asIndex(v: LuaValue, I: LuaHost): number {
  const n = I.toInteger(v);
  return Number(n);
}

export { strToNum };
