/**
 * Funciones base de Lua 5.4 y el instalador de toda la librería estándar.
 */

import { LuaError, fromBytes, toBytes } from "./lexer.ts";
import type { LuaHost } from "./luaHost.ts";
import type { LuaFunction, LuaTable, LuaValue } from "./luaValues.ts";
import {
  Scope,
  LuaThread,
  isFunction,
  isInteger,
  isTable,
  intVal,
} from "./luaValues.ts";
import { numToStr, strToNum } from "./luaNum.ts";
import { numEq } from "./luaOps.ts";
import {
  argError,
  checkAny,
  checkFunction,
  checkInteger,
  checkNumber,
  checkString,
  checkTable,
  optInteger,
  optTable,
  typeArgError,
} from "./luaAux.ts";
import { installString } from "./luaString.ts";
import { installTable } from "./luaTable.ts";
import { installMath, installOS, installIO, installUtf8, installCoroutine, installDebug } from "./luaLibs.ts";
import { LuaExit } from "./luaExit.ts";

export function installStdlib(I: LuaHost) {
  installBase(I);
  const string = installString(I);
  const table = installTable(I);
  const math = installMath(I);
  const os = installOS(I);
  const io = installIO(I);
  const utf8 = installUtf8(I);
  const coroutine = installCoroutine(I);
  const debug = installDebug(I);
  const pkg = installPackage(I, { string, table, math, os, io, utf8, coroutine, debug });

  I.globals.rawset("string", string);
  I.globals.rawset("table", table);
  I.globals.rawset("math", math);
  I.globals.rawset("os", os);
  I.globals.rawset("io", io);
  I.globals.rawset("utf8", utf8);
  I.globals.rawset("coroutine", coroutine);
  I.globals.rawset("debug", debug);
  I.globals.rawset("package", pkg);
}

function installBase(I: LuaHost) {
  const g = I.globals;
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>) => {
    I.setNative(g, name, fn);
  };

  g.rawset("_G", g);
  g.rawset("_VERSION", "Lua 5.4");

  put("print", (args) => {
    const parts = args.map((a) => I.toStr(a));
    I.out.push(parts.join("\t") + "\n");
    return [];
  });

  put("type", (args) => [I.typeName(checkAny(args, 1, "type"))]);

  put("tostring", (args) => {
    const v = checkAny(args, 1, "tostring");
    return [I.toStr(v)];
  });

  put("tonumber", (args) => {
    const v = args[0] ?? null;
    if (args.length >= 2 && args[1] !== null) {
      const base = Number(checkInteger(args, 2, "tonumber", I));
      if (base < 2 || base > 36) argError(2, "tonumber", "base out of range");
      // Con base, el primer argumento tiene que ser cadena (Lua lo exige) y
      // admite signo y huecos alrededor: `tonumber("  -1010 ", 2)` es -10.
      if (typeof v !== "string") typeArgError(1, "tonumber", "string", v, I);
      const text = v.trim().toLowerCase();
      const m = /^([-+]?)([0-9a-z]+)$/.exec(text);
      if (m === null) return [null];
      let n = 0n;
      const b = BigInt(base);
      for (const ch of m[2]) {
        const d = parseInt(ch, 36);
        if (d >= base) return [null];
        n = n * b + BigInt(d);
      }
      if (m[1] === "-") n = -n;
      return [intVal(BigInt.asIntN(64, n))];
    }
    if (typeof v === "number" || typeof v === "bigint") return [v];
    // Sin base, `tonumber` no falla nunca: lo que no es número da nil, igual
    // que en Lua, incluidos nil, booleanos, tablas y funciones.
    if (typeof v === "string") return [strToNum(v)];
    return [null];
  });

  put("error", (args) => {
    const v = args[0] ?? null;
    const level = args.length >= 2 && args[1] !== null ? Number(checkInteger(args, 2, "error", I)) : 1;
    if (typeof v === "string") {
      // Como `luaG_errormsg`: la cadena misma lleva la posición delante.
      const text = level > 0 ? I.errorPrefix() + v : v;
      const err = new LuaError(text);
      err.value = text;
      err.atPosition = true;
      throw err;
    }
    const err = new LuaError(I.toStr(v));
    err.value = v;
    err.atPosition = true;
    throw err;
  });

  put("assert", (args) => {
    const v = args[0] ?? null;
    if (I.truthy(v)) return args;
    const raw = args.length >= 2 ? args[1] : "assertion failed!";
    const text = typeof raw === "string" ? I.errorPrefix() + raw : I.toStr(raw);
    const err = new LuaError(text);
    err.value = typeof raw === "string" ? text : raw;
    err.atPosition = true;
    throw err;
  });

  put("pcall", function* (args) {
    const fn = args[0] ?? null;
    // `luaB_pcall` es `luaD_pcall`: frontera protegida, donde Lua sí cierra;
    // mientras vive nada se aplaza (`LuaHost.aplaza`).
    const hilo = I.current;
    hilo.pcalls++;
    I.fronteraC = true;
    try {
      const values = yield* I.apply(fn, args.slice(1));
      return [true, ...values];
    } catch (err) {
      if (err instanceof LuaExit) throw err;
      return [false, I.errorValue(err)];
    } finally {
      hilo.pcalls--;
    }
  });

  put("xpcall", function* (args) {
    const fn = args[0] ?? null;
    const handler = args[1] ?? null;
    const hilo = I.current;
    hilo.pcalls++;
    I.fronteraC = true;
    try {
      const values = yield* I.apply(fn, args.slice(2));
      return [true, ...values];
    } catch (err) {
      if (err instanceof LuaExit) throw err;
      let original: LuaValue[];
      I.fronteraC = true;
      try {
        original = yield* I.apply(handler, [I.errorValue(err)]);
      } catch {
        return [false, "error in error handling"];
      }
      return [false, original[0] ?? null];
    } finally {
      hilo.pcalls--;
    }
  });

  put("select", (args) => {
    const n = args[0] ?? null;
    if (n === "#") return [intVal(BigInt(args.length - 1))];
    const idx = Number(checkInteger(args, 1, "select", I));
    if (idx === 0 || idx < -args.length) argError(1, "select", "index out of range");
    const from = idx > 0 ? idx : args.length + idx;
    return args.slice(from);
  });

  put("next", (args) => {
    const t = checkTable(args, 1, "next", I);
    const key = args[1] ?? null;
    const entry = t.next(key);
    if (entry === null) return [null];
    return [entry[0], entry[1]];
  });

  put("pairs", (args) => {
    const t = checkTable(args, 1, "pairs", I);
    const mm = I.metaOf(t, "__pairs");
    if (mm !== null) {
      const r = I.callValue(mm, [t]);
      return [r[0] ?? null, r[1] ?? null, r[2] ?? null];
    }
    return [g.rawget("next"), t, null];
  });

  put("ipairs", (args) => {
    const t = checkAny(args, 1, "ipairs");
    const iterator: LuaValue = {
      kind: "native",
      name: "ipairsaux",
      native: function* (a: LuaValue[]) {
        const tbl = a[0] ?? null;
        const i = (a[1] === null || a[1] === undefined ? 0n : I.toInteger(a[1])) + 1n;
        const v = I.index(tbl, i);
        return v === null ? [null] : [i, v];
      },
    };
    return [iterator, t, 0];
  });

  put("rawget", (args) => {
    const t = checkTable(args, 1, "rawget", I);
    return [t.rawget(args[1] ?? null)];
  });

  put("rawset", (args) => {
    const t = checkTable(args, 1, "rawset", I);
    t.rawset(args[1] ?? null, args[2] ?? null);
    return [t];
  });

  put("rawlen", (args) => {
    const v = args[0] ?? null;
    if (typeof v === "string") return [intVal(BigInt(v.length))];
    if (isTable(v)) return [intVal(BigInt(v.len()))];
    return typeArgError(1, "rawlen", "table or string", v, I);
  });

  put("rawequal", (args) => {
    const a = args[0] ?? null;
    const b = args[1] ?? null;
    if (a === b) return [true];
    if ((typeof a === "number" || typeof a === "bigint") &&
        (typeof b === "number" || typeof b === "bigint")) {
      return [numEq(a, b)];
    }
    return [false];
  });

  put("setmetatable", (args) => {
    const t = checkTable(args, 1, "setmetatable", I);
    const meta = args[1] ?? null;
    if (meta !== null && !isTable(meta)) typeArgError(2, "setmetatable", "nil or table", meta, I);
    if (t.meta !== null && t.meta.rawget("__metatable") !== null) {
      throw new LuaError("cannot change a protected metatable");
    }
    t.meta = meta as LuaTable | null;
    return [t];
  });

  put("getmetatable", (args) => {
    const meta = I.getMetatable(args[0] ?? null);
    if (meta === null) return [null];
    const protectedMeta = meta.rawget("__metatable");
    return [protectedMeta !== null ? protectedMeta : meta];
  });

  put("collectgarbage", (args) => {
    const what = args.length >= 1 && args[0] !== null ? checkString(args, 1, "collectgarbage", I) : "collect";
    switch (what) {
      case "collect": return [0];
      case "stop": return [0];
      case "restart": return [0];
      case "count": return [0];
      case "step": return [true];
      case "isrunning": return [true];
      case "incremental": return ["generational"];
      case "generational": return ["generational"];
      default: argError(1, "collectgarbage", "invalid option");
    }
  });

  put("warn", (args) => {
    const parts: string[] = [];
    for (let i = 0; i < args.length; i++) parts.push(checkString(args, i + 1, "warn", I));
    I.warnings.push(parts.join(""));
    return [];
  });

  // ------------------------------------------------------------ load/dofile

  const loadString = (source: string, chunkName: string): { fn: LuaFunction | null; error: string | null } => {
    try {
      return { fn: I.compile(source, chunkName), error: null };
    } catch (err) {
      return { fn: null, error: err instanceof Error ? err.message : String(err) };
    }
  };

  put("load", function* (args) {
    const chunk = args[0] ?? null;
    const nameArg = args.length >= 2 && args[1] !== null ? checkString(args, 2, "load", I) : null;
    const mode = args.length >= 3 && args[2] !== null ? checkString(args, 3, "load", I) : "bt";
    if (mode !== "t" && mode !== "bt" && mode !== "b") {
      argError(3, "load", "invalid mode");
    }
    if (mode.startsWith("b") && mode === "b") {
      return [null, "binary chunks are not supported"];
    }
    let source: string | null = null;
    let chunkName = nameArg ?? "=(load)";
    if (typeof chunk === "string") {
      source = chunk;
    } else if (typeof chunk === "function") {
      const parts: string[] = [];
      for (;;) {
        const piece = yield* I.apply(chunk, []);
        const v = piece[0] ?? null;
        if (v === null) break;
        if (typeof v !== "string") return [null, "reader function must return a string"];
        parts.push(v);
      }
      source = parts.join("");
      chunkName = nameArg ?? "=(load)";
    } else {
      typeArgError(1, "load", "function or string", chunk, I);
    }
    const { fn, error } = loadString(source, chunkName);
    if (fn === null) return [null, error ?? "syntax error"];
    return [fn];
  });

  put("loadfile", (args) => {
    const file = args.length >= 1 && args[0] !== null ? checkString(args, 1, "loadfile", I) : null;
    if (file === null) return [null, "cannot read stdin"];
    const source = I.loader ? I.loader(file) : null;
    if (source === null) return [null, `cannot open ${file}`];
    const { fn, error } = loadString(source, "@" + file);
    if (fn === null) return [null, error ?? "syntax error"];
    return [fn];
  });

  put("dofile", function* (args) {
    const file = args.length >= 1 && args[0] !== null ? checkString(args, 1, "dofile", I) : null;
    if (file === null) return [null, "cannot read stdin"];
    const source = I.loader ? I.loader(file) : null;
    if (source === null) {
      throw new LuaError(`cannot open ${file}`);
    }
    const fn = I.compile(source, "@" + file);
    return yield* I.apply(fn, []);
  });

  put("require", function* (args) {
    const name = checkString(args, 1, "require", I);
    if (I.packageLoaded === null) I.packageLoaded = I.newTable();
    const cached = I.packageLoaded.rawget(name);
    if (cached !== null && cached !== undefined) return [cached];

    const pkg = I.globals.rawget("package") as LuaTable | null;
    const searchers = pkg ? pkg.rawget("searchers") as LuaTable | null : null;
    const errors: string[] = [];
    if (searchers !== null) {
      const n = searchers.len();
      for (let i = 1; i <= n; i++) {
        const searcher = searchers.rawget(i);
        const res = yield* I.apply(searcher, [name]);
        const loaderFn = res[0] ?? null;
        if (isFunction(loaderFn)) {
          const extra = res[1] ?? null;
          const value = (yield* I.apply(loaderFn, [name, extra]))[0] ?? true;
          const stored = value === null ? true : value;
          I.packageLoaded.rawset(name, stored);
          return [stored, extra];
        }
        if (typeof loaderFn === "string") errors.push(loaderFn);
      }
    }
    throw new LuaError(`module '${name}' not found:` + errors.map((e) => "\n\t" + e).join(""));
  });

  if (I.loader === null) {
    // Sin cargador de archivos, `dofile` da un error legible.
  }
}

function installPackage(I: LuaHost, libs: Record<string, LuaTable>): LuaTable {
  const pkg = I.newTable();
  pkg.rawset("config", "/\n;\n?\n!\n-\n");
  pkg.rawset("path", "./?.lua;./?/init.lua");
  pkg.rawset("cpath", "");
  pkg.rawset("loaded", I.newTable());

  const preload: LuaTable = I.newTable();
  pkg.rawset("preload", preload);

  const searchers = I.newTable();
  // 1: preload
  I.setNative(searchers, "1", (args) => {
    const name = args[0] ?? null;
    const loader = preload.rawget(name as LuaValue);
    if (loader === null) return [`\n\tno field package.preload['${I.toStr(name)}']`];
    return [loader, null];
  });
  // 2: archivos Lua del paquete cargador
  I.setNative(searchers, "2", (args) => {
    const name = args[0] ?? null;
    if (typeof name !== "string") return [`\n\tinvalid module name`];
    const file = name.replace(/\./g, "/") + ".lua";
    if (I.loader === null) return [`\n\tno file '${file}'`];
    const source = I.loader(file);
    if (source === null) return [`\n\tno file '${file}'`];
    let fn: LuaFunction | null = null;
    try {
      fn = I.compile(source, "@" + file);
    } catch (err) {
      throw err;
    }
    return [fn, file];
  });
  // 3 y 4: bibliotecas en C, no disponibles.
  I.setNative(searchers, "3", (args) => [`\n\tno C module '${I.toStr(args[0] ?? null)}'`]);
  I.setNative(searchers, "4", (args) => [`\n\tno C root module '${I.toStr(args[0] ?? null)}'`]);
  pkg.rawset("searchers", searchers);

  // `libs` ya están en los globales; `package.loaded` las refleja.
  const loaded = pkg.rawget("loaded") as LuaTable;
  for (const [name, value] of Object.entries(libs)) {
    loaded.rawset(name, value);
    if (I.packageLoaded !== null) I.packageLoaded.rawset(name, value);
  }
  I.packageLoaded = loaded;

  return pkg;
}

/** Convierte un `Buffer`/`Uint8Array` del host a cadena de bytes de Lua. */
export function bytesToString(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
}

export { fromBytes, toBytes, intVal };
