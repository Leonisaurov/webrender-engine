/**
 * Bibliotecas `math`, `os`, `io`, `utf8`, `coroutine` y `debug`.
 */

import { LuaError, toBytes, fromBytes, luaCCallError } from "./lexer.ts";
import type { LuaHost } from "./luaHost.ts";
import type { LuaFunction, LuaTable, LuaUserdata, LuaValue } from "./luaValues.ts";
import {
  LuaThread,
  MAX_INT,
  MIN_INT,
  intVal,
  isFunction,
  isInteger,
  isTable,
  isUserdata,
  isThread,
  toBig,
} from "./luaValues.ts";
import { numToStr, strToNum, fmtG } from "./luaNum.ts";
import { LuaExit } from "./luaExit.ts";
import {
  argError,
  checkAny,
  checkFunction,
  checkInteger,
  checkNumber,
  checkString,
  checkTable,
  optInteger,
  typeArgError,
} from "./luaAux.ts";

// ------------------------------------------------------------------ math

export function installMath(I: LuaHost): LuaTable {
  const m = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[]) => I.setNative(m, name, fn);
  const randomState: [bigint, bigint, bigint, bigint] = [0n, 0xffn, 0n, 0n];
  seedRandom(randomState, BigInt(Date.now()), BigInt(I.tableSeq));

  put("abs", (args) => {
    // Only an actual Lua integer takes the integer path. Floats and
    // numeric strings use luaL_checknumber, including nonintegral values.
    const n = args[0];
    return [typeof n === "bigint" ? (n < 0n ? intVal(-n) : n) : Math.abs(checkNumber(args, 1, "abs", I))];
  });
  put("ceil", (args) => [floatToIntResult(Math.ceil(checkNumber(args, 1, "ceil", I)))]);
  put("floor", (args) => [floatToIntResult(Math.floor(checkNumber(args, 1, "floor", I)))]);
  put("fmod", (args) => {
    // El binario usa `luaL_checknumber`: `math.fmod(2.5, 1)` es 0.5. Aquí se
    // pedían ENTEROS, así que el prelude (`J.mod`) no podía usarlo con dobles y
    // el intérprete se separaba del Lua oficial.
    const ra = checkNumber(args, 1, "fmod", I);
    const rb = checkNumber(args, 2, "fmod", I);
    // `checkNumber` ya convierte a `number`, así que el canal de origen se mira
    // en los argumentos crudos. Con los DOS del canal entero la cuenta es exacta
    // en bigint, como el int64 del binario; con alguno doble, `%` de JavaScript
    // es el resto TRUNCADO, igual que `fmod`.
    const ia = args[0], ib = args[1];
    if (typeof ia === "bigint" && typeof ib === "bigint") {
      if (ib === 0n) argError(2, "fmod", "zero");
      return [intVal(BigInt.asIntN(64, ia % ib))];
    }
    if (rb === 0) argError(2, "fmod", "zero");
    return [ra % rb];
  });
  put("modf", (args) => {
    const x = checkNumber(args, 1, "modf", I);
    if (x === Infinity) return [x, 0];
    if (x === -Infinity) return [x, 0];
    const ip = x >= 0 ? Math.floor(x) : Math.ceil(x);
    return [isSafeInt(ip) && Number.isFinite(x) ? intOrFloat(ip) : ip, x - ip];
  });
  put("sqrt", (args) => [Math.sqrt(checkNumber(args, 1, "sqrt", I))]);
  put("exp", (args) => [Math.exp(checkNumber(args, 1, "exp", I))]);
  put("log", (args) => {
    const x = checkNumber(args, 1, "log", I);
    if (args.length >= 2 && args[1] !== null) {
      const base = checkNumber(args, 2, "log", I);
      if (base === 2) return [Math.log2(x)];
      if (base === 10) return [Math.log10(x)];
      return [Math.log(x) / Math.log(base)];
    }
    return [Math.log(x)];
  });
  put("pow", (args) => [Math.pow(checkNumber(args, 1, "pow", I), checkNumber(args, 2, "pow", I))]);
  put("sin", (args) => [Math.sin(checkNumber(args, 1, "sin", I))]);
  put("cos", (args) => [Math.cos(checkNumber(args, 1, "cos", I))]);
  put("tan", (args) => [Math.tan(checkNumber(args, 1, "tan", I))]);
  put("asin", (args) => [Math.asin(checkNumber(args, 1, "asin", I))]);
  put("acos", (args) => [Math.acos(checkNumber(args, 1, "acos", I))]);
  put("atan", (args) => {
    const y = checkNumber(args, 1, "atan", I);
    const x = args.length >= 2 && args[1] !== null ? checkNumber(args, 2, "atan", I) : 1;
    return [Math.atan2(y, x)];
  });
  put("deg", (args) => [(checkNumber(args, 1, "deg", I) * 180) / Math.PI]);
  put("rad", (args) => [(checkNumber(args, 1, "rad", I) * Math.PI) / 180]);
  put("tointeger", (args) => {
    const v = args[0] ?? null;
    if (typeof v === "bigint") return [v];
    const n = I.optNumber(v);
    if (n === null) return [null];
    // El borde importa: -2^63 sí es entero, 2^63 ya no. Comparar con la
    // constante de 64 bits en vez de con `Math.abs`, que confunde los dos.
    if (Number.isInteger(n)) {
      const big = BigInt(n);
      if (big >= MIN_INT && big <= MAX_INT) return [intVal(big)];
    }
    return [null];
  });
  put("type", (args) => {
    const v = args[0] ?? null;
    if (typeof v === "bigint") return ["integer"];
    if (typeof v === "number") return ["float"];
    return [null];
  });
  put("ult", (args) => {
    const a = BigInt.asUintN(64, toBigInt(checkInteger(args, 1, "ult", I)));
    const b = BigInt.asUintN(64, toBigInt(checkInteger(args, 2, "ult", I)));
    return [a < b];
  });
  put("max", (args) => {
    if (args.length === 0) argError(1, "max", "value expected");
    let best = args[0] ?? null;
    for (let i = 1; i < args.length; i++) {
      if (I.lt(best, args[i] ?? null)) best = args[i];
    }
    return [best];
  });
  put("min", (args) => {
    if (args.length === 0) argError(1, "min", "value expected");
    let best = args[0] ?? null;
    for (let i = 1; i < args.length; i++) {
      if (I.lt(args[i] ?? null, best)) best = args[i];
    }
    return [best];
  });
  put("random", (args) => {
    if (args.length === 0) return [Number(nextRandom(randomState) >> 11n) / 2 ** 53];
    let low: bigint;
    let high: bigint;
    if (args.length === 1) {
      high = toBigInt(checkInteger(args, 1, "random", I));
      if (high === 0n) return [intVal(nextRandom(randomState))];
      low = 1n;
    } else {
      low = toBigInt(checkInteger(args, 1, "random", I));
      high = toBigInt(checkInteger(args, 2, "random", I));
    }
    if (low > high) argError(1, "random", "interval is empty");
    const range = BigInt.asUintN(64, high - low);
    return [intVal(randomBelow(randomState, range) + low)];
  });
  put("randomseed", (args) => {
    const seed1 = args.length === 0
      ? BigInt(Date.now())
      : BigInt.asUintN(64, toBigInt(checkInteger(args, 1, "randomseed", I)));
    const seed2 = args.length >= 2 && args[1] !== null
      ? BigInt.asUintN(64, toBigInt(checkInteger(args, 2, "randomseed", I)))
      : args.length === 0 ? nextRandom(randomState) : 0n;
    seedRandom(randomState, seed1, seed2);
    return [intVal(seed1), intVal(seed2)];
  });

  m.rawset("pi", Math.PI);
  m.rawset("huge", Infinity);
  m.rawset("maxinteger", intVal(MAX_INT));
  m.rawset("mininteger", intVal(MIN_INT));
  return m;
}

const MASK_64 = (1n << 64n) - 1n;

function rotateLeft64(n: bigint, bits: bigint): bigint {
  return ((n << bits) | (n >> (64n - bits))) & MASK_64;
}

function nextRandom(state: [bigint, bigint, bigint, bigint]): bigint {
  const [s0, s1, s2, s3] = state;
  const result = BigInt.asUintN(64, rotateLeft64(BigInt.asUintN(64, s1 * 5n), 7n) * 9n);
  const t = BigInt.asUintN(64, s1 << 17n);
  state[2] = s2 ^ s0;
  state[3] = s3 ^ s1;
  state[1] = s1 ^ state[2];
  state[0] = s0 ^ state[3];
  state[2] ^= t;
  state[3] = rotateLeft64(state[3], 45n);
  return result;
}

function seedRandom(state: [bigint, bigint, bigint, bigint], seed1: bigint, seed2: bigint): void {
  state[0] = BigInt.asUintN(64, seed1);
  state[1] = 0xffn;
  state[2] = BigInt.asUintN(64, seed2);
  state[3] = 0n;
  for (let i = 0; i < 16; i++) nextRandom(state);
}

function randomBelow(state: [bigint, bigint, bigint, bigint], max: bigint): bigint {
  let mask = max;
  mask |= mask >> 1n;
  mask |= mask >> 2n;
  mask |= mask >> 4n;
  mask |= mask >> 8n;
  mask |= mask >> 16n;
  mask |= mask >> 32n;
  let n = nextRandom(state) & mask;
  while (n > max) n = nextRandom(state) & mask;
  return n;
}

function toBigInt(v: number | bigint): bigint {
  return typeof v === "bigint" ? v : BigInt(v);
}

function isSafeInt(n: number): boolean {
  return Number.isFinite(n) && Math.abs(n) <= 9007199254740991;
}

function intOrFloat(n: number): LuaValue {
  return intVal(BigInt(n));
}

/** `math.floor`/`ceil`: entero si cabe, flotante si no. */
function floatToIntResult(n: number): LuaValue {
  if (!Number.isFinite(n)) return n;
  if (Math.abs(n) <= 9007199254740991) return intVal(BigInt(n));
  return n;
}

// ------------------------------------------------------------------- os

export function installOS(I: LuaHost): LuaTable {
  const os = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[]) => I.setNative(os, name, fn);

  put("time", (args) => {
    const t = args[0] ?? null;
    if (t === null || t === undefined) return [intVal(BigInt(Math.floor(Date.now() / 1000)))];
    const tbl = checkTable(args, 1, "time", I);
    const field = (k: string, def: number, required = false): number => {
      const v = tbl.rawget(k);
      if (v === null) {
        if (required) throw new LuaError(`field '${k}' missing in date table`);
        return def;
      }
      const n = I.toInteger(v);
      return Number(n);
    };
    const year = field("year", 0, true);
    const month = field("month", 0, true);
    const day = field("day", 0, true);
    const hour = field("hour", 12);
    const min = field("min", 0);
    const sec = field("sec", 0);
    const days = daysFromCivil(year, month, day);
    const seconds = days * 86400 + hour * 3600 + min * 60 + sec;
    // El Lua oficial usa mktime: los campos son hora LOCAL, no UTC. Aplicamos
    // el desfase de la zona en ese instante (via timestamp, sin la trampa del
    // 1900 de new Date(año, ...) con años 0-99).
    const offset = new Date(seconds * 1000).getTimezoneOffset() * 60;
    return [intVal(BigInt(seconds + offset))];
  });

  put("clock", () => [(Date.now() - I.clockStart) / 1000]);

  put("difftime", (args) => {
    const a = checkNumber(args, 1, "difftime", I);
    const b = args.length >= 2 && args[1] !== null ? checkNumber(args, 2, "difftime", I) : 0;
    return [a - b];
  });

  put("date", (args) => {
    const fmt = args.length >= 1 && args[0] !== null ? checkString(args, 1, "date", I) : "%c";
    const when = args.length >= 2 && args[1] !== null
      ? Math.floor(checkNumber(args, 2, "date", I))
      : Math.floor(Date.now() / 1000);
    if (fmt.startsWith("!")) return [strftime(fmt.slice(1), when, true)];
    return [strftime(fmt, when, false)];
  });

  put("getenv", (args) => {
    const name = checkString(args, 1, "getenv", I);
    const v = Object.prototype.hasOwnProperty.call(I.env, name) ? I.env[name] : null;
    return [v == null ? null : toBytes(v)];
  });

  put("remove", (args) => {
    const name = checkString(args, 1, "remove", I);
    if (!I.removeFile(name)) return [null, "No such file or directory", 2];
    return [true];
  });

  put("rename", (args) => {
    const oldName = checkString(args, 1, "rename", I);
    const newName = checkString(args, 2, "rename", I);
    if (!I.renameFile(oldName, newName)) return [null, "No such file or directory", 2];
    return [true];
  });

  put("tmpname", () => [toBytes("/tmp/lua_" + Math.random().toString(36).slice(2))]);

  put("execute", (args) => {
    if (args.length === 0 || args[0] === null) return [true];
    return [null, "exit", 127];
  });

  put("exit", (args) => {
    const code = args.length >= 1 && args[0] !== null
      ? Number(checkInteger(args, 1, "exit", I))
      : 0;
    const close = args.length >= 2 ? I.truthy(args[1]) : false;
    throw new LuaExit(code, close);
  });

  put("setlocale", () => ["C"]);
  return os;
}

// ------------------------------------------------------------------- io

interface MemoryFileState {
  name: string;
  data: string;
  cursor: number;
  readable: boolean;
  writable: boolean;
  append: boolean;
  closed: boolean;
  standard: boolean;
  temporary?: boolean;
}

export function installIO(I: LuaHost): LuaTable {
  const io = I.newTable();
  const states = new WeakMap<LuaUserdata, MemoryFileState>();
  const live = (v: LuaValue, fn: string): MemoryFileState => {
    if (!isUserdata(v) || !states.has(v)) typeArgError(1, fn, "file", v, I);
    const state = states.get(v)!;
    if (state.closed) throw new LuaError("attempt to use a closed file");
    return state;
  };
  let temporaryId = 0;

  const readFrom = (state: MemoryFileState, formats: LuaValue[]): LuaValue[] => {
    if (state.closed) throw new LuaError("attempt to use a closed file");
    if (!state.readable) throw new LuaError("attempt to read a file in write-only mode");
    const specs = formats.length ? formats : ["*l"];
    if (state.standard && state.name === "stdin" && state.cursor >= state.data.length) {
      const first = specs[0];
      const all = typeof first === "string" && (first === "*a" || first === "a");
      const input = all && I.console?.readAll
        ? I.console.readAll()
        : I.console?.readLine?.("") ?? null;
      if (input === null) return [null];
      state.data = all ? input : input + "\n";
      state.cursor = 0;
    }
    const readOne = (spec: LuaValue): LuaValue => {
      if (typeof spec === "number" || typeof spec === "bigint") {
        const amount = Number(I.toInteger(spec));
        if (amount < 0) argError(1, "read", "invalid format");
        if (amount === 0) return "";
        if (state.cursor >= state.data.length) return null;
        const result = state.data.slice(state.cursor, state.cursor + amount);
        state.cursor += result.length;
        return result;
      }
      if (typeof spec !== "string") typeArgError(1, "read", "string or number", spec, I);
      const format = spec.startsWith("*") ? spec.slice(1) : spec;
      if (format === "a") {
        const result = state.data.slice(state.cursor);
        state.cursor = state.data.length;
        return result;
      }
      if (format === "l" || format === "L") {
        if (state.cursor >= state.data.length) return null;
        const end = state.data.indexOf("\n", state.cursor);
        if (end < 0) {
          const result = state.data.slice(state.cursor);
          state.cursor = state.data.length;
          return result;
        }
        const result = state.data.slice(state.cursor, end);
        state.cursor = end + 1;
        return format === "L" ? result + "\n" : result;
      }
      if (format === "n") {
        const tail = state.data.slice(state.cursor);
        const white = /^\s*/.exec(tail)![0].length;
        const start = state.cursor + white;
        const number = /^[+-]?(?:0[xX](?:[\da-fA-F]+\.?[\da-fA-F]*|\.[\da-fA-F]+)(?:[pP][+-]?\d+)?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(state.data.slice(start));
        if (!number) {
          state.cursor = start;
          return null;
        }
        const value = strToNum(number[0]);
        if (value === null) return null;
        state.cursor = start + number[0].length;
        return value;
      }
      argError(1, "read", "invalid format");
    };
    const values: LuaValue[] = [];
    for (const spec of specs) {
      const value = readOne(spec);
      values.push(value);
      if (value === null) break;
    }
    return values;
  };

  const writeTo = (state: MemoryFileState, values: LuaValue[]): LuaValue[] => {
    if (state.closed) throw new LuaError("attempt to use a closed file");
    if (!state.writable) throw new LuaError("attempt to write a file in read-only mode");
    let text = "";
    for (const value of values) {
      if (typeof value === "string") text += value;
      else if (typeof value === "number" || typeof value === "bigint") text += numToStr(value);
      else throw new LuaError(`bad argument to 'write' (string expected, got ${I.typeName(value)})`);
    }
    if (state.standard) I.writeOutput(text, state.name === "stderr" ? "stderr" : "stdout");
    else {
      if (state.append) state.cursor = state.data.length;
      state.data = state.data.slice(0, state.cursor) + text + state.data.slice(state.cursor + text.length);
      state.cursor += text.length;
      if (!I.writeFile(state.name, state.data)) throw new LuaError("invalid virtual file path");
    }
    return [];
  };

  const makeFile = (state: MemoryFileState): LuaUserdata => {
    const file = I.newUserdata(null, 0);
    states.set(file, state);
    const methods = I.newTable();
    const meta = I.newTable();
    const close = (): LuaValue[] => {
      if (state.closed) return [null, "attempt to use a closed file"];
      if (state.standard) return [null, "cannot close standard file"];
      state.closed = true;
      if (state.temporary) I.removeFile(state.name);
      return [true];
    };
    I.setNative(methods, "write", (args) => {
      writeTo(state, args.slice(1));
      return [file];
    });
    I.setNative(methods, "read", (args) => readFrom(state, args.slice(1)));
    I.setNative(methods, "lines", (args) => [I.fn("file.lines", () => readFrom(state, args.slice(1)))]);
    I.setNative(methods, "close", close);
    I.setNative(methods, "flush", () => state.closed ? [null, "attempt to use a closed file"] : [true]);
    I.setNative(methods, "setvbuf", () => state.closed ? [null, "attempt to use a closed file"] : [true]);
    I.setNative(methods, "seek", (args) => {
      if (state.closed) return [null, "attempt to use a closed file"];
      const whence = args.length >= 2 && args[1] !== null ? checkString(args, 2, "seek", I) : "cur";
      const offset = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "seek", I)) : 0;
      const base = whence === "set" ? 0 : whence === "cur" ? state.cursor : whence === "end" ? state.data.length : -1;
      if (base < 0) return [null, "invalid option"];
      const position = base + offset;
      if (position < 0) return [null, "Invalid argument"];
      state.cursor = position;
      return [intVal(BigInt(position))];
    });
    meta.rawset("__name", "FILE*");
    meta.rawset("__index", methods);
    I.setNative(meta, "__close", () => {
      const result = close();
      if (result[0] === null) throw new LuaError(String(result[1] ?? "cannot close file"));
      return [];
    });
    file.meta = meta;
    return file;
  };

  const standardFile = (name: string, readable: boolean, writable: boolean) =>
    makeFile({ name, data: "", cursor: 0, readable, writable, append: false, closed: false, standard: true });
  const stdout = standardFile("stdout", false, true);
  const stderr = standardFile("stderr", false, true);
  const stdin = standardFile("stdin", true, false);
  let currentInput = stdin;
  let currentOutput = stdout;

  const closeFile = (file: LuaValue): LuaValue[] => {
    const state = live(file, "close");
    if (state.standard) return [null, "cannot close standard file"];
    state.closed = true;
    if (state.temporary) I.removeFile(state.name);
    return [true];
  };
  const writeCurrent = (args: LuaValue[]) => {
    const state = live(currentOutput, "write");
    writeTo(state, args);
    return [currentOutput];
  };
  const openFile = (name: string, mode: string, loaded?: string | null): LuaUserdata | null => {
    if (!/^[rwa](?:\+|b|\+b|b\+)?$/.test(mode)) return null;
    const baseMode = mode[0];
    const contents = loaded === undefined ? I.readFile(name) : loaded;
    const exists = contents !== null;
    if (baseMode === "r" && !exists) return null;
    const readable = baseMode === "r" || mode.includes("+");
    const writable = baseMode !== "r" || mode.includes("+");
    const data = baseMode === "w" ? "" : contents ?? "";
    if (baseMode === "w" && !I.writeFile(name, data)) return null;
    const state: MemoryFileState = {
      name, data, cursor: baseMode === "a" ? data.length : 0,
      readable, writable, append: baseMode === "a", closed: false, standard: false,
    };
    return makeFile(state);
  };
  const iterator = (file: LuaUserdata, formats: LuaValue[]): LuaFunction => {
    const state = live(file, "lines");
    return I.fn("file.lines", () => readFrom(state, formats));
  };

  io.rawset("stdout", stdout);
  io.rawset("stderr", stderr);
  io.rawset("stdin", stdin);
  I.setNative(io, "write", writeCurrent);
  I.setNative(io, "read", (args) => readFrom(live(currentInput, "read"), args));
  I.setNative(io, "lines", (args) => {
    const name = args.length >= 1 && args[0] !== null ? checkString(args, 1, "lines", I) : null;
    if (name === null) return [iterator(currentInput, args)];
    const file = openFile(name, "r");
    if (file === null) throw new LuaError(`cannot open ${name}: No such file or directory`);
    return [iterator(file, args.slice(1)), null, null, file];
  });
  I.setNative(io, "close", (args) => closeFile(args[0] ?? currentOutput));
  I.setNative(io, "flush", () => live(currentOutput, "flush").closed ? [null] : [true]);
  I.setNative(io, "open", (args) => {
    const name = checkString(args, 1, "open", I);
    const mode = args.length >= 2 && args[1] !== null ? checkString(args, 2, "open", I) : "r";
    const file = openFile(name, mode);
    return file === null ? [null, `cannot open ${name}: No such file or directory`, 2] : [file];
  });
  I.setNative(io, "openAsync", (args) => {
    const name = checkString(args, 1, "openAsync", I);
    const mode = args.length >= 2 && args[1] !== null ? checkString(args, 2, "openAsync", I) : "r";
    if (args.length < 3 || args[2] === null) {
      const operation = (async (): Promise<LuaValue[]> => {
        const contents = mode[0] === "r" || mode[0] === "a"
          ? await I.readFileAsync(name)
          : undefined;
        const file = openFile(name, mode, contents);
        return file === null
          ? [null, `cannot open ${name}: No such file or directory`, 2]
          : [file, null];
      })();
      return [I.createFuture(I.trackPending(operation))];
    }
    const callback = checkFunction(args, 3, "openAsync", I);
    const operation = (async () => {
      let callbackArgs: LuaValue[];
      try {
        const contents = mode[0] === "r" || mode[0] === "a"
          ? await I.readFileAsync(name)
          : undefined;
        const file = openFile(name, mode, contents);
        callbackArgs = file === null
          ? [null, `cannot open ${name}: No such file or directory`, 2]
          : [file, null];
      } catch (err) {
        callbackArgs = [null, err instanceof Error ? err.message : String(err), 2];
      }
      I.dispatchCallback(callback, callbackArgs, 4000, (error) => {
        const message = fromBytes(I.stringify(error));
        I.warnings.push(`io.openAsync callback failed: ${message}`);
        try {
          I.console?.write(`[lua] error in io.openAsync callback: ${message}\n`, "stderr");
        } catch {
          // El error original del callback no debe convertirse en otro rechazo sin manejar.
        }
      });
    })().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      I.warnings.push(`io.openAsync callback failed: ${message}`);
      try {
        I.console?.write(`[lua] error in io.openAsync callback: ${message}\n`, "stderr");
      } catch {
        // El error original del callback no debe convertirse en otro rechazo sin manejar.
      }
    });
    I.trackPending(operation);
    return [true];
  });
  const setDefault = (args: LuaValue[], kind: "input" | "output"): LuaValue[] => {
    const previous = kind === "input" ? currentInput : currentOutput;
    if (args.length === 0 || args[0] === null) return [previous];
    const v = args[0];
    let file: LuaUserdata | null;
    if (typeof v === "string") {
      file = openFile(v, kind === "input" ? "r" : "w");
      if (file === null) throw new LuaError(`cannot open ${v}: No such file or directory`);
    } else if (isUserdata(v) && states.has(v)) {
      live(v, kind);
      file = v;
    } else {
      typeArgError(1, kind, "file or string", v, I);
    }
    if (kind === "input") currentInput = file;
    else currentOutput = file;
    return [file];
  };
  I.setNative(io, "input", (args) => setDefault(args, "input"));
  I.setNative(io, "output", (args) => setDefault(args, "output"));
  I.setNative(io, "popen", () => [null, "not supported"]);
  I.setNative(io, "tmpfile", () => {
    const name = `@tmp/${++temporaryId}`;
    I.writeFile(name, "");
    return [makeFile({ name, data: "", cursor: 0, readable: true, writable: true, append: false, closed: false, standard: false, temporary: true })];
  });
  I.setNative(io, "type", (args) => {
    const v = args[0] ?? null;
    if (!isUserdata(v) || !states.has(v)) return [null];
    return [states.get(v)!.closed ? "closed file" : "file"];
  });
  return io;
}

// ----------------------------------------------------------------- utf8

export function installUtf8(I: LuaHost): LuaTable {
  const u = I.newTable();
  const put = (
    name: string,
    fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>,
  ) => I.setNative(u, name, fn);

  u.rawset("charpattern", "[\u0000-\u007F\u00C2-\u00FD][\u0080-\u00BF]*");

  put("char", (args) => {
    let out = "";
    for (let i = 0; i < args.length; i++) {
      const cp = Number(checkInteger(args, i + 1, "char", I));
      if (cp < 0 || cp > 0x7fffffff) argError(i + 1, "char", "value out of range");
      out += encodeUtf8(cp);
    }
    return [out];
  });

  put("codepoint", (args) => {
    const s = checkString(args, 1, "codepoint", I);
    const i = args.length >= 2 && args[1] !== null ? Number(checkInteger(args, 2, "codepoint", I)) : 1;
    let j = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "codepoint", I)) : i;
    const len = s.length;
    let start = i > 0 ? i - 1 : len + i;
    let end = j > 0 ? j - 1 : len + j;
    if (start < 0) start = 0;
    if (end >= len) end = len - 1;
    const out: LuaValue[] = [];
    let k = start;
    while (k <= end) {
      const [cp, size] = decodeUtf8(s, k);
      if (cp < 0) return [null]; // la posición inicial no es un carácter
      out.push(intVal(BigInt(cp)));
      k += size;
    }
    return out;
  });

  put("len", (args) => {
    const s = checkString(args, 1, "len", I);
    const i = args.length >= 2 && args[1] !== null ? Number(checkInteger(args, 2, "len", I)) : 1;
    let j = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "len", I)) : -1;
    let start = i > 0 ? i - 1 : s.length + i;
    let end = j > 0 ? j : s.length + j + 1;
    if (start < 0 || start > s.length) argError(2, "len", "initial position out of bounds");
    if (end > s.length) argError(3, "len", "final position out of bounds");
    let count = 0;
    let k = start;
    while (k < end) {
      const [cp, size] = decodeUtf8(s, k);
      if (cp < 0) return [null, intVal(BigInt(k + 1))];
      k += size;
      count++;
    }
    return [intVal(BigInt(count))];
  });

  put("offset", (args) => {
    const s = checkString(args, 1, "offset", I);
    const n = Number(checkInteger(args, 2, "offset", I));
    const i = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "offset", I)) : n >= 0 ? 1 : s.length + 1;
    const len = s.length;
    let pos = i >= 0 ? i : len + i + 1;
    if (pos < 1 || pos > len + 1) argError(3, "offset", "position out of bounds");
    const isCont = (p: number) => p > 0 && p <= len && (s.charCodeAt(p - 1) & 0xc0) === 0x80;
    if (n === 0) {
      while (pos > 1 && isCont(pos)) pos--;
      return [intVal(BigInt(pos))];
    }
    if (isCont(pos)) argError(3, "offset", "initial position is a continuation byte");
    if (n > 0) {
      let count = 1;
      while (count < n) {
        if (pos > len) return [null];
        pos++;
        while (pos <= len && isCont(pos)) pos++;
        count++;
      }
      while (pos <= len && isCont(pos)) pos++;
      return [pos <= len + 1 ? intVal(BigInt(pos)) : null];
    }
    let count = -1;
    while (count > n) {
      if (pos <= 1) return [null];
      pos--;
      while (pos > 1 && isCont(pos)) pos--;
      count--;
    }
    return [intVal(BigInt(pos))];
  });

  put("codes", function* (args) {
    const s = checkString(args, 1, "codes", I);
    let pos = 0;
    const iterator: LuaValue = {
      kind: "native",
      name: "utf8.codes",
      native: function* () {
        if (pos >= s.length) return [null];
        const bytePos = pos + 1;
        const [cp, size] = decodeUtf8(s, pos);
        if (cp < 0) throw new LuaError("invalid UTF-8 code");
        pos += size;
        return [intVal(BigInt(bytePos)), intVal(BigInt(cp))];
      },
    };
    return [iterator, s, 0];
  });

  return u;
}

function encodeUtf8(cp: number): string {
  if (cp < 0x80) return String.fromCharCode(cp);
  const size = cp < 0x800 ? 2 : cp < 0x10000 ? 3 : cp < 0x200000 ? 4 : cp < 0x4000000 ? 5 : 6;
  const bytes = new Array<number>(size);
  let rest = cp;
  for (let i = size - 1; i > 0; i--) {
    bytes[i] = 0x80 | (rest % 0x40);
    rest = Math.floor(rest / 0x40);
  }
  bytes[0] = [0, 0, 0xc0, 0xe0, 0xf0, 0xf8, 0xfc][size] | rest;
  return String.fromCharCode(...bytes);
}

function decodeUtf8(s: string, at: number): [number, number] {
  const b = s.charCodeAt(at);
  if (b < 0x80) return [b, 1];
  if (b >= 0xc2 && b < 0xe0) {
    const b2 = s.charCodeAt(at + 1);
    if ((b2 & 0xc0) !== 0x80) return [-1, 0];
    return [((b & 0x1f) << 6) | (b2 & 0x3f), 2];
  }
  if (b >= 0xe0 && b < 0xf0) {
    const b2 = s.charCodeAt(at + 1);
    const b3 = s.charCodeAt(at + 2);
    if (
      (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80 ||
      (b === 0xe0 && b2 < 0xa0) || (b === 0xed && b2 >= 0xa0)
    ) return [-1, 0];
    return [((b & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f), 3];
  }
  if (b >= 0xf0 && b < 0xf5) {
    const b2 = s.charCodeAt(at + 1);
    const b3 = s.charCodeAt(at + 2);
    const b4 = s.charCodeAt(at + 3);
    if (
      (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80 || (b4 & 0xc0) !== 0x80 ||
      (b === 0xf0 && b2 < 0x90) || (b === 0xf4 && b2 > 0x8f)
    ) return [-1, 0];
    return [((b & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f), 4];
  }
  return [-1, 0];
}

// ------------------------------------------------------------ coroutine

export function installCoroutine(I: LuaHost): LuaTable {
  const co = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>) => {
    I.setNative(co, name, fn);
  };

  put("create", (args) => {
    const fn = checkFunction(args, 1, "coroutine.create", I);
    const thread = new LuaThread(++I.tableSeq, fn, I.current);
    return [thread];
  });

  put("resume", function* (args) {
    const thread = args[0];
    if (!isThread(thread)) typeArgError(1, "coroutine.resume", "thread", thread, I);
    return yield* resumeThread(I, thread, args.slice(1));
  });

  put("yield", function* (args) {
    if (I.current === I.mainThread) {
      // El binario lanza este sin posicion (lo raisea la propia C de
      // `coroutine.yield`), asi que se marca como ya compuesto para que ni
      // `atError` ni `guarded` le anadan la linea del llamador.
      throw luaCCallError("attempt to yield from outside a coroutine");
    }
    const incoming = yield args;
    return incoming;
  });

  put("status", (args) => {
    const thread = args[0];
    if (!isThread(thread)) typeArgError(1, "coroutine.status", "thread", thread, I);
    if (thread === I.current) return ["running"];
    if (thread.status === "dead") return ["dead"];
    if (thread.status === "suspended") return ["suspended"];
    return ["normal"];
  });

  put("running", () => [I.current, I.current === I.mainThread]);

  // `coroutine.isyieldable([co])`: sin argumento, el hilo en curso; con él, si
  // ESE hilo podría ceder. Comprobado contra el binario: un hilo muerto, uno
  // suspendido y uno recién creado son todos cedentes; el principal no.
  put("isyieldable", (args) => {
    if (args.length === 0) return [I.current !== I.mainThread];
    const thread = args[0];
    if (!isThread(thread)) typeArgError(1, "coroutine.isyieldable", "thread", thread, I);
    return [thread !== I.mainThread];
  });

  put("wrap", (args) => {
    const fn = checkFunction(args, 1, "coroutine.wrap", I);
    const thread = new LuaThread(++I.tableSeq, fn, I.current);
    const wrapped: LuaValue = {
      kind: "native",
      name: "coroutine.wrap",
      native: function* (inner: LuaValue[]) {
        // `luaB_auxwrap` escribe `luaL_where(L, 1)` delante, y eso sólo añade
        // algo si quien llama es código Lua (una C no tiene línea).
        const desdeC = I.enC;
        const res = yield* resumeThread(I, thread, inner);
        if (res[0] === false) {
          let valor = res[1] ?? null;
          // `luaB_auxwrap` sí llama a `lua_closethread` (a diferencia de
          // `coroutine.resume`): lo aplazado corre ya, y si un cierre falla su
          // error sustituye al de muerte. Manda el valor original (una tabla si
          // el cuerpo hizo `error({t=1})`) y la posición sólo va ante cadena.
          if (thread.muere || thread.closing.length) {
            const fallo = I.drenar(thread, valor);
            if (fallo !== null) valor = fallo;
            thread.muere = false;
            thread.error = null;
          }
          if (typeof valor === "string" && !desdeC) valor = I.errorPrefix() + valor;
          const err = new LuaError(typeof valor === "string" ? valor : I.toStr(valor));
          err.value = valor;
          err.atPosition = true;
          throw err;
        }
        return res.slice(1);
      },
    };
    return [wrapped];
  });

  // `coroutine.close`, con los tres casos de `luaE_resetthread` medidos contra el
  // binario (y escritos en AGENTS), corriendo «dentro» del hilo cerrado:
  //   · suspendido → corre sus `<close>` con nil como error en vuelo;
  //   · muerto por error → corre los aplazados con el mensaje de muerte y da
  //     `(false, mensaje)`: aridad 2, y ése es el del último `__close` que falló;
  //   · ya reiniciado → `(true)`: aridad 1.
  put("close", (args) => {
    const thread = args[0];
    if (!isThread(thread)) typeArgError(1, "coroutine.close", "thread", thread, I);
    if (thread === I.current) throw new LuaError("cannot close a running coroutine");
    if (thread.status === "running") throw new LuaError("cannot close a normal coroutine");
    const gen = thread.gen;
    thread.gen = null;
    const muri = thread.muere;
    const muerte = thread.error;
    thread.muere = false;
    thread.error = null;
    thread.status = "dead";
    thread.pcalls = 0;
    const linea = I.currentLine;
    const anterior = I.current;
    I.current = thread;
    try {
      if (gen !== null) {
        // Suspendido: sus `<close>` vivos siguen en los marcos del generador, y
        // `gen.return(null)` entra por sus `finally`.
        try {
          const r = gen.return([]);
          if (!r.done) {
            // Un `__close` que cede mientras se cierra: `luaD_callnoyield` lo
            // prohíbe, y ese es el error que da el binario.
            return [false, "attempt to yield across a C-call boundary"];
          }
        } catch (err) {
          return [false, I.errorValue(err)];
        }
        const resto = thread.closing.length ? I.drenar(thread, null) : null;
        return resto === null ? [true] : [false, resto];
      }
      // Muerto: la lista que el error dejó pendiente es lo que hay que correr.
      const fallo = thread.closing.length || muri ? I.drenar(thread, muri ? muerte : null) : null;
      if (muri) return [false, fallo === null ? muerte : fallo];
      return fallo === null ? [true] : [false, fallo];
    } finally {
      I.current = anterior;
      I.currentLine = linea;
    }
  });

  return co;
}

export function installTask(I: LuaHost): LuaTable {
  const task = I.newTable();
  I.setNative(task, "spawn", (args) => [I.spawnTask(checkFunction(args, 1, "task.spawn", I), args.slice(1))]);
  I.setNative(task, "await", function* (args) {
    if (!args.length) typeArgError(1, "task.await", "future", void 0, I);
    return yield* I.awaitFuture(args[0] ?? null);
  });
  I.setNative(task, "status", (args) => {
    if (!I.isTaskHandle(args[0])) typeArgError(1, "task.status", "task", args[0], I);
    return I.taskStatus(args[0]);
  });
  I.setNative(task, "result", (args) => {
    if (!I.isTaskHandle(args[0])) typeArgError(1, "task.result", "task", args[0], I);
    return I.taskResult(args[0]);
  });
  I.setNative(task, "cancel", (args) => {
    if (!I.isTaskHandle(args[0])) typeArgError(1, "task.cancel", "task", args[0], I);
    return [I.cancelTask(args[0])];
  });
  return task;
}

function* resumeThread(I: LuaHost, thread: LuaThread, args: LuaValue[]): Generator<LuaValue[], LuaValue[], LuaValue[]> {
  if (thread.status === "dead") return [false, "cannot resume dead coroutine"];
  if (thread.status === "running" || thread.status === "normal") {
    return [false, "cannot resume non-suspended coroutine"];
  }
  const previous = I.current;
  // La línea y el presupuesto de reloj son del hilo que reanuda: el cuerpo de
  // la corutina mueve `currentLine` a su antojo y al volver hay que
  // recuperarla, si no los errores del llamador salen con otra línea.
  const linea = I.currentLine;
  thread.status = "running";
  I.current = thread;
  try {
    if (!thread.started) {
      thread.started = true;
      thread.gen = I.apply(thread.fn, args);
      const first = thread.gen.next();
      return finishResume(I, thread, first);
    }
    const gen = thread.gen!;
    const next = gen.next(args);
    return finishResume(I, thread, next);
  } catch (err) {
    thread.status = "dead";
    thread.gen = null;
    // Murió sin frontera protegida por encima, así que no se cerró nada: los
    // `<close>` que atravesó quedan pendientes aquí, con este mensaje, hasta
    // `coroutine.close` (regla de `lua_resume`, ver `LuaHost.aplaza`).
    const valor = I.errorValue(err);
    thread.error = valor;
    thread.muere = true;
    return [false, valor];
  } finally {
    I.current = previous;
    I.currentLine = linea;
  }
}

function finishResume(
  I: LuaHost,
  thread: LuaThread,
  result: IteratorResult<LuaValue[], LuaValue[]>,
): LuaValue[] {
  if (result.done) {
    thread.status = "dead";
    thread.gen = null;
    return [true, ...result.value];
  }
  thread.status = "suspended";
  return [true, ...result.value];
}

// --------------------------------------------------------------- debug

export function installDebug(I: LuaHost): LuaTable {
  const d = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[]) => I.setNative(d, name, fn);

  put("traceback", (args) => {
    const hasThread = isThread(args[0] ?? null);
    const thread = hasThread ? args[0] as LuaThread : I.current;
    const offset = hasThread ? 1 : 0;
    const msg = args[offset] === undefined || args[offset] === null ? "" : I.toStr(args[offset]);
    const level = args[offset + 1] === undefined || args[offset + 1] === null
      ? 1
      : Number(checkInteger(args, offset + 2, "traceback", I));
    return [I.traceback(msg, level, thread)];
  });
  put("getinfo", (args) => {
    const hasThread = isThread(args[0] ?? null);
    const thread = hasThread ? args[0] as LuaThread : I.current;
    const offset = hasThread ? 1 : 0;
    const target = args[offset] ?? null;
    const options = args.length > offset + 1 && args[offset + 1] !== null
      ? checkString(args, offset + 2, "getinfo", I)
      : "flnS";
    let fn: LuaFunction;
    let activeLine = -1;
    let activeName: string | null = null;
    if (isFunction(target)) {
      fn = target;
      const active = [...I.frames].reverse().find((frame) => frame.thread === thread && frame.fn === fn);
      if (active) {
        activeLine = active.currentLine;
        activeName = active.name;
      }
    } else if (typeof target === "number" || typeof target === "bigint") {
      const level = Number(I.toInteger(target));
      if (thread !== I.current && level === 0 && thread.started && thread.status === "suspended") {
        const coroutine = I.globals.rawget("coroutine");
        const yieldFn = isTable(coroutine) ? coroutine.rawget("yield") : null;
        if (!isFunction(yieldFn)) return [null];
        fn = yieldFn;
      } else {
        const frame = I.activeFrame(thread !== I.current ? level - 1 : level, thread);
        if (!frame?.fn) return [null];
        fn = frame.fn;
        activeLine = frame.currentLine;
        activeName = frame.name;
      }
    } else {
      return [null];
    }
    const t = I.newTable();
    const compiledLua = fn.kind === "lua" || fn.compiled === true;
    if (options.includes("S")) {
      const source = compiledLua ? luaSource(fn.source) : "=[C]";
      t.rawset("what", compiledLua ? "Lua" : "C");
      t.rawset("source", source);
      t.rawset("short_src", shortSource(source));
      t.rawset("linedefined", intVal(BigInt(compiledLua ? fn.line ?? 0 : -1)));
      t.rawset("lastlinedefined", intVal(BigInt(compiledLua ? fn.lastLineDefined ?? fn.line ?? 0 : -1)));
    }
    if (options.includes("l")) t.rawset("currentline", intVal(BigInt(activeLine)));
    if (options.includes("n")) {
      const name = activeName && activeName !== "?" ? activeName : null;
      t.rawset("name", name && name !== "?" ? toBytes(name) : null);
      t.rawset("namewhat", name && name !== "?" ? "local" : "");
    }
    if (options.includes("u")) {
      t.rawset("nups", intVal(BigInt(fn.nups ?? fn.upvalues?.length ?? 0)));
      t.rawset("nparams", intVal(BigInt(compiledLua ? fn.nparams ?? fn.params?.length ?? 0 : 0)));
      t.rawset("isvararg", compiledLua ? !!fn.vararg : true);
    }
    if (options.includes("f")) t.rawset("func", fn);
    if (options.includes("t")) t.rawset("istailcall", false);
    if (options.includes("L")) t.rawset("activelines", activeLines(I, fn));
    return [t];
  });
  put("getmetatable", (args) => {
    const meta = I.getMetatable(args[0] ?? null);
    return [meta];
  });
  put("setmetatable", (args) => {
    const v = args[0] ?? null;
    const meta = args[1] ?? null;
    if (meta !== null && !isTable(meta)) typeArgError(2, "setmetatable", "nil or table", meta, I);
    I.setDebugMetatable(v, meta as LuaTable | null);
    return [v];
  });
  put("getregistry", () => [I.registry]);
  put("getupvalue", (args) => {
    const fn = checkFunction(args, 1, "getupvalue", I);
    const index = Number(checkInteger(args, 2, "getupvalue", I)) - 1;
    const upvalue = fn.upvalues?.[index];
    return upvalue ? [toBytes(upvalue.name), upvalue.slot.cell.value] : [null];
  });
  put("setupvalue", (args) => {
    const fn = checkFunction(args, 1, "setupvalue", I);
    const index = Number(checkInteger(args, 2, "setupvalue", I)) - 1;
    const upvalue = fn.upvalues?.[index];
    if (!upvalue) return [null];
    upvalue.slot.cell.value = args[2] ?? null;
    return [toBytes(upvalue.name)];
  });
  put("upvalueid", (args) => {
    const fn = checkFunction(args, 1, "upvalueid", I);
    const index = Number(checkInteger(args, 2, "upvalueid", I)) - 1;
    const upvalue = fn.upvalues?.[index];
    return upvalue ? [upvalue.slot.cell.identity as LuaValue] : [null];
  });
  put("upvaluejoin", (args) => {
    const first = checkFunction(args, 1, "upvaluejoin", I);
    const firstIndex = Number(checkInteger(args, 2, "upvaluejoin", I)) - 1;
    const second = checkFunction(args, 3, "upvaluejoin", I);
    const secondIndex = Number(checkInteger(args, 4, "upvaluejoin", I)) - 1;
    const a = first.upvalues?.[firstIndex];
    const b = second.upvalues?.[secondIndex];
    if (!a || !b) throw new LuaError("invalid upvalue index");
    a.slot.cell = b.slot.cell;
    return [];
  });
  put("getlocal", (args) => {
    const hasThread = isThread(args[0] ?? null);
    const thread = hasThread ? args[0] as LuaThread : I.current;
    const offset = hasThread ? 1 : 0;
    const target = args[offset] ?? null;
    const index = Number(checkInteger(args, offset + 2, "getlocal", I));
    if (isFunction(target)) {
      if (index < 1 || index > (target.params?.length ?? 0)) return [null];
      return [toBytes(target.params![index - 1])];
    }
    if (typeof target !== "number" && typeof target !== "bigint") return [null];
    const level = Number(I.toInteger(target));
    if (thread !== I.current && level === 0) return [null];
    const frame = I.activeFrame(thread !== I.current ? level - 1 : level, thread);
    if (!frame) return [null];
    if (index < 0) {
      const vi = -index - 1;
      const value = frame.varargs?.[vi];
      return value === undefined ? [null] : ["(*vararg)", value];
    }
    const local = I.activeLocals(level, thread)[index - 1];
    return local ? [toBytes(local.name), local.get()] : [null];
  });
  put("setlocal", (args) => {
    const hasThread = isThread(args[0] ?? null);
    const thread = hasThread ? args[0] as LuaThread : I.current;
    const offset = hasThread ? 1 : 0;
    const target = args[offset] ?? null;
    if (typeof target !== "number" && typeof target !== "bigint") return [null];
    const level = Number(I.toInteger(target));
    const index = Number(checkInteger(args, offset + 2, "setlocal", I));
    if (thread !== I.current && level === 0) return [null];
    const frame = I.activeFrame(thread !== I.current ? level - 1 : level, thread);
    if (!frame) return [null];
    if (index < 0) {
      const vi = -index - 1;
      if (!frame.varargs || vi >= frame.varargs.length) return [null];
      frame.varargs[vi] = args[offset + 2] ?? null;
      return ["(*vararg)"];
    }
    const local = I.activeLocals(level, thread)[index - 1];
    if (!local) return [null];
    local.set(args[offset + 2] ?? null);
    return [toBytes(local.name)];
  });
  put("sethook", (args) => {
    const offset = isThread(args[0] ?? null) ? 1 : 0;
    const thread = offset ? args[0] as LuaThread : I.current;
    const hook = args[offset] ?? null;
    if (hook === null) {
      thread.debugHook = null;
      thread.debugHookMask = "";
      thread.debugHookCount = 0;
      thread.debugHookTicks = 0;
      return [];
    }
    const fn = checkFunction([hook], 1, "sethook", I);
    const mask = args[offset + 1] === undefined || args[offset + 1] === null
      ? ""
      : checkString(args, offset + 2, "sethook", I);
    const count = args[offset + 2] === undefined || args[offset + 2] === null
      ? 0
      : Number(checkInteger(args, offset + 3, "sethook", I));
    if (count < 0 || !Number.isSafeInteger(count)) argError(offset + 3, "sethook", "count cannot be negative");
    thread.debugHook = fn;
    thread.debugHookMask = mask;
    thread.debugHookCount = count;
    thread.debugHookTicks = 0;
    return [];
  });
  put("gethook", (args) => {
    const thread = isThread(args[0] ?? null) ? args[0] as LuaThread : I.current;
    return thread.debugHook
      ? [thread.debugHook, thread.debugHookMask, intVal(BigInt(thread.debugHookCount))]
      : [null, "", 0n];
  });
  put("getuservalue", (args) => {
    const value = args[0] ?? null;
    if (!isUserdata(value)) typeArgError(1, "getuservalue", "userdata", value, I);
    const index = args[1] === undefined || args[1] === null
      ? 1
      : Number(checkInteger(args, 2, "getuservalue", I));
    return [index < 1 || index > value.uservalues.length ? null : value.uservalues[index - 1]];
  });
  put("setuservalue", (args) => {
    const value = args[0] ?? null;
    if (!isUserdata(value)) typeArgError(1, "setuservalue", "userdata", value, I);
    const index = args[2] === undefined || args[2] === null
      ? 1
      : Number(checkInteger(args, 3, "setuservalue", I));
    if (index < 1 || index > value.uservalues.length) return [null];
    value.uservalues[index - 1] = args[1] ?? null;
    return [value];
  });
  put("setcstacklimit", (args) => {
    const limit = Number(checkInteger(args, 1, "setcstacklimit", I));
    if (limit < 1 || !Number.isSafeInteger(limit)) argError(1, "setcstacklimit", "invalid C stack limit");
    const previous = I.maxDepth;
    I.maxDepth = limit;
    return [intVal(BigInt(previous))];
  });
  put("debug", () => {
    const console = I.console;
    if (!console?.readLine || !I.hasDebugEvaluator()) {
      throw new LuaError("debug.debug is unavailable without an interactive Lua console");
    }
    console.write("Entering interactive mode (type 'continue' to resume).\n", "stderr");
    while (true) {
      const line = console.readLine("lua> ");
      if (line === null || line === "continue" || line === "cont") break;
      try {
        I.evaluateDebug(line);
      } catch (err) {
        console.write(`${err instanceof Error ? err.message : String(err)}\n`, "stderr");
      }
    }
    return [];
  });
  return d;
}

function luaSource(source: string | undefined): string {
  if (source === undefined) return "=(unknown)";
  return source.startsWith("=") || source.startsWith("@") ? source : `=${source}`;
}

function shortSource(source: string): string {
  const short = source.startsWith("=") || source.startsWith("@") ? source.slice(1) : source;
  return short.length <= 60 ? short : `...${short.slice(-57)}`;
}

function activeLines(I: LuaHost, fn: LuaFunction): LuaTable {
  const lines = I.newTable();
  const found = new Set<number>(fn.activeLines ?? []);
  const visit = (stats: unknown): void => {
    if (!Array.isArray(stats)) return;
    for (const raw of stats) {
      if (typeof raw !== "object" || raw === null) continue;
      const stat = raw as { line?: number; body?: unknown; branches?: { body: unknown }[]; orelse?: unknown };
      if (typeof stat.line === "number" && stat.line > 0) found.add(stat.line);
      visit(stat.body);
      stat.branches?.forEach((branch) => visit(branch.body));
      visit(stat.orelse);
    }
  };
  visit(fn.body);
  for (const line of found) lines.rawset(BigInt(line), true);
  return lines;
}

// ------------------------------------------------------------- fechas

/** Días desde 1970-01-01 para una fecha civil (algoritmo de Howard Hinnant). */
function daysFromCivil(year: number, month: number, day: number): number {
  let y = year;
  const m = month;
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function civilFromDays(z0: number): [number, number, number] {
  const z = z0 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [y + (m <= 2 ? 1 : 0), m, d];
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];

function strftime(fmt: string, when: number, utc: boolean): string {
  const d = new Date(when * 1000);
  const get = (name: string): number => {
    switch (name) {
      case "year": return utc ? d.getUTCFullYear() : d.getFullYear();
      case "month": return (utc ? d.getUTCMonth() : d.getMonth()) + 1;
      case "day": return utc ? d.getUTCDate() : d.getDate();
      case "hour": return utc ? d.getUTCHours() : d.getHours();
      case "min": return utc ? d.getUTCMinutes() : d.getMinutes();
      case "sec": return utc ? d.getUTCSeconds() : d.getSeconds();
      case "wday": return (utc ? d.getUTCDay() : d.getDay()) + 1;
      case "yday": {
        const start = Date.UTC(get("year"), 0, 1) / 1000;
        const now = Date.UTC(get("year"), get("month") - 1, get("day")) / 1000;
        return Math.floor((now - start) / 86400) + 1;
      }
      case "isdst": return 0;
    }
    return 0;
  };
  let out = "";
  for (let i = 0; i < fmt.length; i++) {
    if (fmt[i] !== "%") {
      out += fmt[i];
      continue;
    }
    const c = fmt[++i];
    switch (c) {
      case "a": out += WEEKDAYS[get("wday") - 1].slice(0, 3); break;
      case "A": out += WEEKDAYS[get("wday") - 1]; break;
      case "b": case "h": out += MONTHS[get("month") - 1].slice(0, 3); break;
      case "B": out += MONTHS[get("month") - 1]; break;
      case "c": out += strftime("%a %b %e %H:%M:%S %Y", when, utc); break;
      case "C": out += String(Math.floor(get("year") / 100)).padStart(2, "0"); break;
      case "d": out += String(get("day")).padStart(2, "0"); break;
      case "D": out += strftime("%m/%d/%y", when, utc); break;
      case "e": out += String(get("day")).padStart(2, " "); break;
      case "F": out += strftime("%Y-%m-%d", when, utc); break;
      case "H": out += String(get("hour")).padStart(2, "0"); break;
      case "I": out += String(((get("hour") + 11) % 12) + 1).padStart(2, "0"); break;
      case "j": out += String(get("yday")).padStart(3, "0"); break;
      case "m": out += String(get("month")).padStart(2, "0"); break;
      case "M": out += String(get("min")).padStart(2, "0"); break;
      case "n": out += "\n"; break;
      case "p": out += get("hour") < 12 ? "AM" : "PM"; break;
      case "r": out += strftime("%I:%M:%S %p", when, utc); break;
      case "R": out += strftime("%H:%M", when, utc); break;
      case "S": out += String(get("sec")).padStart(2, "0"); break;
      case "t": out += "\t"; break;
      case "T": out += strftime("%H:%M:%S", when, utc); break;
      case "u": out += String(get("wday") === 1 ? 7 : get("wday") - 1); break;
      case "w": out += String(get("wday") - 1); break;
      case "x": out += strftime("%m/%d/%y", when, utc); break;
      case "X": out += strftime("%H:%M:%S", when, utc); break;
      case "y": out += String(get("year") % 100).padStart(2, "0"); break;
      case "Y": out += String(get("year")); break;
      case "z": {
        const offset = utc ? 0 : -d.getTimezoneOffset();
        const sign = offset < 0 ? "-" : "+";
        const abs = Math.abs(offset);
        out += `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}${String(abs % 60).padStart(2, "0")}`;
        break;
      }
      case "Z": out += utc ? "UTC" : "local"; break;
      case "%": out += "%"; break;
      default: out += "%" + c;
    }
  }
  return toBytes(out);
}

export { civilFromDays, fmtG };
