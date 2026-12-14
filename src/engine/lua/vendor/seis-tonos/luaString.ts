/**
 * Biblioteca `string` de Lua 5.4.
 *
 * Las cadenas son cadenas de bytes: los índices cuentan bytes y `string.byte`
 * devuelve el código de byte, como el Lua real.
 */

import { LuaError } from "./lexer.ts";
import type { LuaHost } from "./luaHost.ts";
import type { LuaTable, LuaValue } from "./luaValues.ts";
import { LuaTable as Table, intVal, isFunction, isTable } from "./luaValues.ts";
import { Pattern, stripAnchor, CAP_POSITION, type Capture } from "./luaPattern.ts";
import { strToNum, quoteNumber, quoteString, fmtG, scaleRound } from "./luaNum.ts";
import {
  argError,
  checkInteger,
  checkNumber,
  checkString,
  checkTable,
  optInteger,
  posRelative,
  strIndex,
  typeArgError,
} from "./luaAux.ts";

export function installString(I: LuaHost) {
  const str = I.newTable();
  const put = (name: string, fn: (args: LuaValue[]) => LuaValue[] | Generator<LuaValue[], LuaValue[], LuaValue[]>) => {
    I.setNative(str, name, fn);
  };
  // La metatabla de las cadenas apunta a esta misma tabla: `("x"):upper()`.
  const method = (name: string, fn: (args: LuaValue[]) => LuaValue[]) => put(name, fn);

  I.stringMeta = I.newTable();
  I.stringMeta.rawset("__index", str);
  I.stringMethods = str;

  method("len", (args) => {
    const s = checkString(args, 1, "len", I);
    return [BigInt(s.length)];
  });

  method("sub", (args) => {
    const s = checkString(args, 1, "sub", I);
    const len = s.length;
    const i = Number(checkInteger(args, 2, "sub", I));
    let j = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "sub", I)) : -1;
    let start = posRelative(i, len);
    let end = posRelative(j, len);
    if (start < 1) start = 1;
    if (end > len) end = len;
    if (start > end) return [""];
    return [s.slice(start - 1, end)];
  });

  method("upper", (args) => {
    const s = checkString(args, 1, "upper", I);
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out += c >= 97 && c <= 122 ? String.fromCharCode(c - 32) : s[i];
    }
    return [out];
  });

  method("lower", (args) => {
    const s = checkString(args, 1, "lower", I);
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : s[i];
    }
    return [out];
  });

  method("rep", (args) => {
    const s = checkString(args, 1, "rep", I);
    const n = Number(checkInteger(args, 2, "rep", I));
    const sep = args.length >= 3 && args[2] !== null ? checkString(args, 3, "rep", I) : "";
    if (n <= 0) return [""];
    if (n === 1) return [s];
    if (s.length * n > 200_000_000) argError(1, "rep", "resulting string too large");
    if (sep === "") return [s.repeat(n)];
    const parts: string[] = [];
    for (let i = 0; i < n; i++) parts.push(s);
    return [parts.join(sep)];
  });

  method("reverse", (args) => {
    const s = checkString(args, 1, "reverse", I);
    return [s.split("").reverse().join("")];
  });

  method("byte", (args) => {
    const s = checkString(args, 1, "byte", I);
    const len = s.length;
    let i = args.length >= 2 && args[1] !== null ? Number(checkInteger(args, 2, "byte", I)) : 1;
    let j = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "byte", I)) : i;
    i = posRelative(i, len);
    j = posRelative(j, len);
    if (i < 1) i = 1;
    if (j > len) j = len;
    const out: LuaValue[] = [];
    for (let k = i; k <= j; k++) out.push(BigInt(s.charCodeAt(k - 1)));
    return out;
  });

  method("char", (args) => {
    let out = "";
    for (let i = 0; i < args.length; i++) {
      const n = Number(checkInteger(args, i + 1, "char", I));
      if (n < 0 || n > 255) argError(i + 1, "char", "value out of range");
      out += String.fromCharCode(n);
    }
    return [out];
  });

  // ------------------------------------------------------------- patrones

  method("find", (args) => {
    const s = checkString(args, 1, "find", I);
    const pat = checkString(args, 2, "find", I);
    const init = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "find", I)) : 1;
    const plain = args.length >= 4 ? I.truthy(args[3]) : false;
    let start = posRelative(init, s.length);
    if (start < 1) start = 1;
    if (start > s.length + 1) return [null];

    if (plain || !/[%^$*+?.(\[\]-]/.test(pat)) {
      const idx = s.indexOf(pat, start - 1);
      if (idx < 0) return [null];
      return [BigInt(idx + 1), BigInt(idx + pat.length)];
    }

    const { anchor, body } = stripAnchor(pat);
    const pm = new Pattern(body, s);
    const res = pm.exec(start - 1, anchor);
    if (res === null) return [null];
    const out: LuaValue[] = [BigInt(res.start + 1), BigInt(res.end)];
    for (const cap of res.captures) {
      if (cap.len === CAP_POSITION) out.push(BigInt(cap.start + 1));
      else out.push(s.slice(cap.start, cap.start + cap.len));
    }
    return out;
  });

  method("match", (args) => {
    const s = checkString(args, 1, "match", I);
    const pat = checkString(args, 2, "match", I);
    const init = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "match", I)) : 1;
    let start = posRelative(init, s.length);
    if (start < 1) start = 1;
    if (start > s.length + 1) return [null];
    const { anchor, body } = stripAnchor(pat);
    const pm = new Pattern(body, s);
    const res = pm.exec(start - 1, anchor);
    if (res === null) return [null];
    if (res.captures.length === 0) return [s.slice(res.start, res.end)];
    return captureValues(res.captures, s);
  });

  method("gmatch", (args) => {
    const s = checkString(args, 1, "gmatch", I);
    const pat = checkString(args, 2, "gmatch", I);
    const pm = new Pattern(pat, s);
    let pos = 0;
    let lastEnd = -1;
    const state = new Table(0);
    void state;
    const iterator: LuaValue = {
      kind: "native",
      name: "for iterator",
      native: function* (): Generator<LuaValue[], LuaValue[], LuaValue[]> {
        while (pos <= s.length) {
          const res = pm.exec(pos, false);
          if (res === null) return [null];
          if (res.end === lastEnd) {
            pos = res.start + 1;
            continue;
          }
          pos = lastEnd = res.end;
          if (res.captures.length === 0) return [s.slice(res.start, res.end)];
          return captureValues(res.captures, s);
        }
        return [null];
      },
    };
    return [iterator];
  });

  method("gsub", (args) => {
    const s = checkString(args, 1, "gsub", I);
    let pat = checkString(args, 2, "gsub", I);
    const repl = args.length >= 3 ? args[2] : null;
    const maxN = args.length >= 4 && args[3] !== null
      ? Number(checkInteger(args, 4, "gsub", I))
      : s.length + 1;
    const replType = I.typeName(repl);
    if (replType !== "string" && replType !== "number" && replType !== "function" && replType !== "table") {
      argError(3, "gsub", "string/function/table expected");
    }

    let anchor = false;
    if (pat.startsWith("^")) {
      anchor = true;
      pat = pat.slice(1);
    }

    const pm = new Pattern(pat, s);
    const out: string[] = [];
    let src = 0;
    let lastMatch = -1;
    let n = 0;
    let changed = false;

    while (n < maxN) {
      const res = pm.exec(src, false);
      if (res === null) break;
      if (res.end === lastMatch) {
        if (src < s.length) out.push(s[src++]);
        else break;
        if (anchor) break;
        continue;
      }
      n++;
      out.push(s.slice(src, res.start));
      out.push(replacementFor(res, s, repl, I));
      changed = true;
      src = lastMatch = res.end;
      if (anchor) break;
    }

    if (!changed) return [s, intVal(BigInt(n))];
    out.push(s.slice(src));
    return [out.join(""), intVal(BigInt(n))];
  });

  method("format", (args) => {
    const fmt = checkString(args, 1, "format", I);
    return [formatString(fmt, args, I)];
  });

  method("dump", () => {
    throw new LuaError("unable to dump given function");
  });

  // ------------------------------------------------------- pack / unpack

  method("pack", (args) => {
    const fmt = checkString(args, 1, "pack", I);
    const [bytes, _] = packBytes(fmt, args.slice(1), I, "pack");
    return [bytes];
  });

  method("packsize", (args) => {
    const fmt = checkString(args, 1, "packsize", I);
    return [packSizeTest(fmt)];
  });

  method("unpack", (args) => {
    const fmt = checkString(args, 1, "unpack", I);
    const data = checkString(args, 2, "unpack", I);
    const pos = args.length >= 3 && args[2] !== null ? Number(checkInteger(args, 3, "unpack", I)) : 1;
    return unpackBytes(fmt, data, pos, I);
  });

  return str;
}

function captureValues(caps: Capture[], s: string): LuaValue[] {
  return caps.map((c) =>
    c.len === CAP_POSITION ? BigInt(c.start + 1) : s.slice(c.start, c.start + c.len),
  );
}

function replacementFor(
  res: { start: number; end: number; captures: Capture[] },
  s: string,
  repl: LuaValue,
  I: LuaHost,
): string {
  const whole = s.slice(res.start, res.end);
  if (typeof repl === "string" || typeof repl === "number" || typeof repl === "bigint") {
    return expandReplacement(typeof repl === "string" ? repl : I.toStr(repl), res, s, whole);
  }
  if (isFunction(repl)) {
    const caps = res.captures.length ? captureValues(res.captures, s) : [whole];
    const out = I.callValue(repl, caps)[0] ?? null;
    if (out === null || out === false) return whole;
    return I.toStr(out);
  }
  if (!isTable(repl)) return whole;
  // Tabla: la primera captura (o la coincidencia entera) es la clave.
  const key = res.captures.length ? captureValues(res.captures, s)[0] : whole;
  const out = I.index(repl, key);
  if (out === null || out === false) return whole;
  return I.toStr(out);
}

function expandReplacement(
  template: string,
  res: { captures: Capture[] },
  s: string,
  whole: string,
): string {
  let out = "";
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    if (c !== "%") {
      out += c;
      continue;
    }
    const n = template[++i];
    if (n === undefined) throw new LuaError("invalid use of '%' in replacement string");
    if (n === "%") out += "%";
    else if (n === "0") out += whole;
    else if (n >= "1" && n <= "9") {
      const cap = res.captures[Number(n) - 1];
      if (!cap) throw new LuaError(`invalid capture index %${n}`);
      out += cap.len === CAP_POSITION ? String(cap.start + 1) : s.slice(cap.start, cap.start + cap.len);
    } else {
      throw new LuaError(`invalid use of '%' in replacement string`);
    }
  }
  return out;
}

// ------------------------------------------------------------- string.format

const FLAGS = "-+#0 ";

export function formatString(fmt: string, args: LuaValue[], I: LuaHost): string {
  let out = "";
  let arg = 1;
  let i = 0;
  while (i < fmt.length) {
    const c = fmt[i];
    if (c !== "%") {
      out += c;
      i++;
      continue;
    }
    i++;
    if (fmt[i] === "%") {
      out += "%";
      i++;
      continue;
    }
    const specStart = i;
    while (i < fmt.length && (FLAGS.includes(fmt[i]) || /[0-9.]/.test(fmt[i]))) i++;
    const conv = fmt[i++];
    const spec = fmt.slice(specStart, i - 1);
    if (conv === undefined) throw new LuaError("invalid conversion '%' to 'format'");
    arg++;
    if (arg > args.length) argError(arg, "format", "no value");
    const value = args[arg - 1] ?? null;

    switch (conv) {
      case "c": {
        validateSpec(spec, "-", false);
        const n = Number(I.toInteger(value));
        out += String.fromCharCode(n & 0xff);
        break;
      }
      case "d":
      case "i": {
        validateSpec(spec, "-+0 ", true);
        const n = I.toInteger(value);
        out += applyIntSpec(spec, n.toString(), n < 0 || n < 0n);
        break;
      }
      case "u": {
        validateSpec(spec, "-0", true);
        const n = BigInt.asUintN(64, toBigIntChecked(value, I));
        out += applyIntSpec(spec, n.toString(), false);
        break;
      }
      case "o":
      case "x":
      case "X": {
        validateSpec(spec, "-#0", true);
        const n = toBigIntChecked(value, I);
        let text = n.toString(conv === "o" ? 8 : 16);
        if (conv === "X") text = text.toUpperCase();
        if (spec.includes("#")) {
          if (conv === "o") text = "0" + text;
          else text = (conv === "X" ? "0X" : "0x") + text;
        }
        out += applyIntSpec(spec.replace("#", ""), text, false);
        break;
      }
      case "e":
      case "E":
      case "f":
      case "g":
      case "G": {
        validateSpec(spec, "-+#0 ", true);
        out += applyFloatSpec(spec, conv, I.toNum(value));
        break;
      }
      case "a":
      case "A": {
        validateSpec(spec, "-+#0 ", true);
        out += applyFloatSpec(spec, conv, I.toNum(value));
        break;
      }
      case "q": {
        if (spec !== "") throw new LuaError("specifier '%q' cannot have modifiers");
        out += quoteValue(value, I);
        break;
      }
      case "s": {
        validateSpec(spec, "-", true);
        let text = I.toStr(value);
        if (spec !== "") text = applyStrSpec(spec, text);
        out += text;
        break;
      }
      default:
        throw new LuaError(`invalid conversion '%${spec}${conv}' to 'format'`);
    }
  }
  return out;
}

function toBigIntChecked(v: LuaValue, I: LuaHost): bigint {
  const n = I.toInteger(v);
  return typeof n === "bigint" ? n : BigInt(n);
}

function quoteValue(v: LuaValue, I: LuaHost): string {
  if (typeof v === "string") return quoteString(v);
  if (typeof v === "number" || typeof v === "bigint") return quoteNumber(v);
  if (v === null) return "nil";
  if (typeof v === "boolean") return v ? "true" : "false";
  return I.toStr(v);
}

function validateSpec(spec: string, allowed: string, precision: boolean) {
  let i = 0;
  while (i < spec.length && FLAGS.includes(spec[i])) {
    if (!allowed.includes(spec[i])) {
      throw new LuaError(`invalid conversion specification: '%${spec}'`);
    }
    i++;
  }
  while (i < spec.length && /[0-9]/.test(spec[i])) i++;
  if (i < spec.length && spec[i] === ".") {
    if (!precision) throw new LuaError(`invalid conversion specification: '%${spec}'`);
    i++;
    while (i < spec.length && /[0-9]/.test(spec[i])) i++;
  }
  if (i !== spec.length) throw new LuaError(`invalid conversion specification: '%${spec}'`);
}

interface Spec {
  left: boolean;
  plus: boolean;
  space: boolean;
  zero: boolean;
  width: number;
  prec: number | null;
}

function parseSpec(spec: string): Spec {
  const s: Spec = { left: false, plus: false, space: false, zero: false, width: 0, prec: null };
  let i = 0;
  while (i < spec.length && FLAGS.includes(spec[i])) {
    if (spec[i] === "-") s.left = true;
    else if (spec[i] === "+") s.plus = true;
    else if (spec[i] === " ") s.space = true;
    else if (spec[i] === "0") s.zero = true;
    i++;
  }
  let w = "";
  while (i < spec.length && /[0-9]/.test(spec[i])) w += spec[i++];
  if (w) s.width = parseInt(w, 10);
  if (i < spec.length && spec[i] === ".") {
    i++;
    let p = "";
    while (i < spec.length && /[0-9]/.test(spec[i])) p += spec[i++];
    s.prec = p ? parseInt(p, 10) : 0;
  }
  return s;
}

function pad(body: string, s: Spec, numericZero: boolean): string {
  if (body.length >= s.width) return body;
  const padLen = s.width - body.length;
  if (s.left) return body + " ".repeat(padLen);
  if (s.zero && numericZero) {
    const sign = body[0] === "-" || body[0] === "+" || body[0] === " " ? body[0] : "";
    const rest = sign ? body.slice(1) : body;
    return sign + "0".repeat(padLen) + rest;
  }
  return " ".repeat(padLen) + body;
}

function applyIntSpec(spec: string, digits: string, negative: boolean): string {
  const s = parseSpec(spec);
  let body = digits;
  if (negative) body = "-" + body;
  else if (s.plus) body = "+" + body;
  else if (s.space) body = " " + body;
  return pad(body, s, true);
}

function applyStrSpec(spec: string, text: string): string {
  const s = parseSpec(spec);
  let body = text;
  if (s.prec !== null) body = body.slice(0, s.prec);
  return pad(body, s, false);
}

function applyFloatSpec(spec: string, conv: string, x: number): string {
  const s = parseSpec(spec);
  const prec = s.prec;
  // El `switch` cubre f/e/E/g/G (y a/A salen antes); el valor inicial es sólo
  // para que el compilador vea la asignación. Un `conv` desconocido no llega
  // aquí: `applySpec` sólo enruta los de coma flotante.
  let digits = "";
  let expo = "";
  switch (conv) {
    case "f":
      digits = scaleRound(x, prec ?? 6);
      break;
    case "e":
    case "E": {
      const p = prec ?? 6;
      const text = x.toExponential(p);
      const at = text.indexOf("e");
      digits = text.slice(0, at);
      const raw = text.slice(at + 1);
      const e = parseInt(raw, 10);
      expo = "e" + (e < 0 ? "-" : "+") + String(Math.abs(e)).padStart(2, "0");
      break;
    }
    case "g":
    case "G": {
      const p = prec === 0 ? 1 : prec ?? 6;
      const g = fmtG(x, p);
      const at = g.indexOf("e");
      if (at >= 0) {
        digits = g.slice(0, at);
        expo = "e" + g.slice(at + 1);
      } else {
        digits = g;
      }
      break;
    }
    case "a":
    case "A":
      return hexFloatText(s, x, conv === "A");
  }
  let sign = "";
  if (digits.startsWith("-")) {
    sign = "-";
    digits = digits.slice(1);
  } else if (s.plus) sign = "+";
  else if (s.space) sign = " ";
  if (conv === "E" || conv === "G") expo = expo.toUpperCase();
  const body = sign + digits + expo;
  return pad(body, s, true);
}

function hexFloatText(s: Spec, x: number, upper: boolean): string {
  const sign = x < 0 || Object.is(x, -0) ? "-" : s.plus ? "+" : s.space ? " " : "";
  const ax = Math.abs(x);
  let text: string;
  if (ax === 0) text = "0x0p+0";
  else {
    const buf = new DataView(new ArrayBuffer(8));
    buf.setFloat64(0, ax);
    const bits = buf.getBigUint64(0);
    const expoBits = Number((bits >> 52n) & 0x7ffn);
    const mant = bits & ((1n << 52n) - 1n);
    const e = expoBits - 1023;
    text = `0x1.${mant.toString(16).padStart(13, "0").replace(/0+$/, "")}p${e >= 0 ? "+" : ""}${e}`;
    if (text.includes(".")) text = text.replace(/\.p/, "p");
  }
  if (s.prec !== null && !text.includes("x0p")) {
    const [mant, exp] = text.slice(2).split("p");
    const [int, frac = ""] = mant.split(".");
    text = "0x" + int + (s.prec > 0 ? "." + frac.padEnd(s.prec, "0").slice(0, s.prec) : "") + "p" + exp;
  }
  if (upper) text = text.toUpperCase();
  return pad(sign + text, s, true);
}

// ------------------------------------------------------------ pack / unpack

function packSizeTest(fmt: string): number {
  let size = 0;
  let i = 0;
  while (i < fmt.length) {
    const c = fmt[i];
    if (c === " ") {
      i++;
      continue;
    }
    if ("bBhHlLjJTiIfdn".includes(c)) {
      size += ({ b: 1, B: 1, h: 2, H: 2, l: 8, L: 8, j: 8, J: 8, T: 8, i: 4, I: 4, f: 4, d: 8, n: 8 } as Record<string, number>)[c];
      i++;
      continue;
    }
    throw new LuaError(`invalid format option '${c}'`);
  }
  return size;
}

export function packBytes(fmt: string, values: LuaValue[], I: LuaHost, fn: string): [string, boolean] {
  let out = "";
  let argi = 0;
  let i = 0;
  const littleEndian = (() => {
    const b = new Uint8Array(new Uint16Array([1]).buffer);
    return b[0] === 1;
  })();
  let big = !littleEndian;
  const sizes: Record<string, number> = { b: 1, B: 1, h: 2, H: 2, l: 8, L: 8, j: 8, J: 8, T: 8, i: 4, I: 4, f: 4, d: 8, n: 8 };
  while (i < fmt.length) {
    const c = fmt[i++];
    if (c === " ") continue;
    if (c === "<") { big = false; continue; }
    if (c === ">") { big = true; continue; }
    if (c === "=") { big = !littleEndian; continue; }
    if (c === "!") {
      while (i < fmt.length && /[0-9]/.test(fmt[i])) i++;
      continue;
    }
    if (c === "x") { out += "\u0000"; continue; }
    if (c === "c" || c === "z" || c === "s") {
      const n = Number(checkInteger(values, ++argi, fn, I));
      const text = checkString(values, ++argi, fn, I);
      if (c === "c") {
        if (text.length > n) argError(argi, fn, "string longer than given size");
        out += text + "\u0000".repeat(n - text.length);
      } else {
        if (c === "s" && text.length + 8 > n) argError(argi, fn, "string longer than given size");
        out += text;
        if (c === "s") out += uintToBytes(BigInt(text.length), big, 8);
        else out += "\u0000";
      }
      continue;
    }
    const size = sizes[c];
    if (size === undefined) throw new LuaError(`invalid format option '${c}'`);
    const v = values[++argi] ?? null;
    if (c === "f") {
      const buf = new DataView(new ArrayBuffer(4));
      buf.setFloat32(0, I.toNum(v), big);
      out += bytesOf(buf);
      continue;
    }
    if (c === "d" || c === "n") {
      const buf = new DataView(new ArrayBuffer(8));
      buf.setFloat64(0, I.toNum(v), big);
      out += bytesOf(buf);
      continue;
    }
    let n = toBigIntChecked(v, I);
    if (c === "b" || c === "h" || c === "l" || c === "j" || c === "i") {
      // Con signo: se trunca al tamaño.
      const bits = BigInt(size * 8);
      n = BigInt.asIntN(Number(bits), n);
    } else if (c === "B" || c === "H" || c === "L" || c === "J" || c === "I") {
      n = BigInt.asUintN(64, n);
    }
    out += uintToBytes(n, big, size);
  }
  return [out, false];
}

function uintToBytes(n: bigint, big: boolean, size: number): string {
  const buf = new Uint8Array(size);
  let v = BigInt.asUintN(size * 8, n);
  for (let k = 0; k < size; k++) {
    const byte = Number(v & 0xffn);
    buf[big ? size - 1 - k : k] = byte;
    v >>= 8n;
  }
  return String.fromCharCode(...buf);
}

function bytesOf(buf: DataView): string {
  const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  return String.fromCharCode(...bytes);
}

function unpackBytes(fmt: string, data: string, pos: number, I: LuaHost): LuaValue[] {
  const out: LuaValue[] = [];
  let at = pos - 1;
  let i = 0;
  const littleEndian = (() => {
    const b = new Uint8Array(new Uint16Array([1]).buffer);
    return b[0] === 1;
  })();
  let big = !littleEndian;
  const sizes: Record<string, number> = { b: 1, B: 1, h: 2, H: 2, l: 8, L: 8, j: 8, J: 8, T: 8, i: 4, I: 4, f: 4, d: 8, n: 8 };
  while (i < fmt.length) {
    const c = fmt[i++];
    if (c === " ") continue;
    if (c === "<") { big = false; continue; }
    if (c === ">") { big = true; continue; }
    if (c === "=") { big = !littleEndian; continue; }
    if (c === "!") {
      while (i < fmt.length && /[0-9]/.test(fmt[i])) i++;
      continue;
    }
    if (c === "x") { at++; continue; }
    if (c === "z") {
      let end = at;
      while (end < data.length && data[end] !== "\u0000") end++;
      out.push(data.slice(at, end));
      at = end + 1;
      continue;
    }
    if (c === "s") {
      const len = Number(readUint(data, at, big, 8));
      at += 8;
      out.push(data.slice(at, at + len));
      at += len;
      continue;
    }
    const size = sizes[c];
    if (size === undefined) throw new LuaError(`invalid format option '${c}'`);
    if (at + size > data.length) throw new LuaError("data string too short");
    if (c === "f") {
      out.push(readFloat(data, at, big, 4));
      at += 4;
      continue;
    }
    if (c === "d" || c === "n") {
      out.push(readFloat(data, at, big, 8));
      at += 8;
      continue;
    }
    const signed = "bhlji".includes(c);
    out.push(intVal(readUint(data, at, big, size, signed)));
    at += size;
  }
  out.push(BigInt(at + 1));
  return out;
}

function readUint(data: string, at: number, big: boolean, size: number, signed = false): bigint {
  let v = 0n;
  for (let k = 0; k < size; k++) {
    const byte = data.charCodeAt(big ? at + k : at + size - 1 - k) & 0xff;
    v = (v << 8n) | BigInt(byte);
  }
  if (signed) return BigInt.asIntN(size * 8, v);
  return v;
}

function readFloat(data: string, at: number, big: boolean, size: number): number {
  const bytes = new Uint8Array(size);
  for (let k = 0; k < size; k++) bytes[k] = data.charCodeAt(at + k) & 0xff;
  const buf = new DataView(bytes.buffer);
  return size === 4 ? buf.getFloat32(0, big) : buf.getFloat64(0, big);
}

export { strToNum };
