/**
 * Números de Lua: conversión de cadenas, formato `%g` y `tostring`.
 *
 * Los enteros son `bigint` (siempre) y los flotantes son `number`. Así el
 * intérprete distingue `1` de `1.0`, como el Lua real.
 */

import { MAX_INT, MIN_INT, intVal } from "./luaValues.ts";

/**
 * Redondeo decimal como el de C: se redondea el valor *exacto* del flotante
 * (mitad a par), no una aproximación en coma flotante. Así `%.1f` de 1.25 da
 * `1.2`, igual que `printf`.
 */
export function scaleRound(x: number, digits: number): string {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0 || Object.is(x, -0)) {
    const zero = digits > 0 ? "0." + "0".repeat(digits) : "0";
    return Object.is(x, -0) ? "-" + zero : zero;
  }
  const ax = Math.abs(x);
  // Descomposición binaria exacta de un double: ax = m * 2^e2.
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, ax);
  const bits = view.getBigUint64(0);
  const expoBits = Number((bits >> 52n) & 0x7ffn);
  let m = bits & ((1n << 52n) - 1n);
  let e2: number;
  if (expoBits === 0) e2 = -1074;
  else {
    m |= 1n << 52n;
    e2 = expoBits - 1075;
  }
  // Queremos round(m * 2^e2 * 10^digits) como entero.
  let num = m;
  let den = 1n;
  if (e2 >= 0) num <<= BigInt(e2);
  else den <<= BigInt(-e2);
  if (digits >= 0) num *= 10n ** BigInt(digits);
  else den *= 10n ** BigInt(-digits);
  let q = num / den;
  const r2 = (num % den) * 2n;
  if (r2 > den || (r2 === den && q % 2n === 1n)) q += 1n;
  let text = q.toString();
  const negative = x < 0;
  if (digits > 0) {
    while (text.length <= digits) text = "0" + text;
    text = text.slice(0, text.length - digits) + "." + text.slice(text.length - digits);
  }
  return (negative ? "-" : "") + text;
}

/** `%.Ng` de C, para N dígitos significativos. */
export function fmtG(x: number, prec: number): string {
  if (prec < 1) prec = 1;
  if (Number.isNaN(x)) return "nan";
  if (x === Infinity) return "inf";
  if (x === -Infinity) return "-inf";
  const neg = x < 0 || Object.is(x, -0);
  const sign = neg ? "-" : "";
  const body = Math.abs(x).toExponential(Math.max(0, prec - 1));
  const at = body.indexOf("e");
  const mant = trimZeros(body.slice(0, at));
  const expo = parseInt(body.slice(at + 1), 10);
  void body;
  // `%g` usa notación científica si el exponente es < -4 o >= precisión.
  const useExpo = expo < -4 || expo >= prec;
  let text: string;
  if (useExpo) {
    const abs = Math.abs(expo);
    text = `${mant}e${expo < 0 ? "-" : "+"}${abs < 10 ? "0" + abs : abs}`;
  } else {
    text = trimZeros(scaleRound(Math.abs(x), Math.max(0, prec - 1 - expo)));
  }
  return sign + text;
}

function trimZeros(text: string): string {
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

/** `tostring` de un flotante: `%.14g` y luego `.0` si parece entero. */
export function floatToStr(x: number): string {
  const out = fmtG(x, 14);
  if (out === "inf" || out === "-inf" || out === "nan" || out === "-nan") return out;
  if (/[.eEnN]/.test(out)) return out;
  return out + ".0";
}

/** `tostring` de un número Lua (entero o flotante). */
export function numToStr(x: number | bigint): string {
  return typeof x === "bigint" ? x.toString() : floatToStr(x);
}

/**
 * Convierte una cadena a número como `tonumber`, o null.
 * Rechaza `inf`/`nan`, como el Lua oficial.
 */
export function strToNum(s: string): number | bigint | null {
  const text = s.trim();
  if (text === "") return null;
  if (/[nN]/.test(text)) return null;

  // Enteros decimales y hexadecimales, con vuelta a 64 bits.
  const m = /^([-+]?)(?:(\d+)|0[xX]([0-9a-fA-F]+))$/.exec(text);
  if (m) {
    let big: bigint;
    if (m[3] !== undefined) big = BigInt("0x" + m[3]);
    else big = BigInt(m[2]);
    if (m[1] === "-") big = -big;
    // El hexadecimal da la vuelta sobre 64 bits (`0x10000000000000000` es 0,
    // `0xffffffffffffffff` es -1); el decimal que no cabe se vuelve flotante
    // y pierde precisión, que es lo que hace `tonumber("18446744073709551615")`.
    if (m[3] !== undefined) return intVal(BigInt.asIntN(64, big));
    if (big < MIN_INT || big > MAX_INT) return Number(big);
    return intVal(big);
  }

  // Flotantes: decimales con exponente o hexadecimales con `p`.
  if (/^[-+]?0[xX]/.test(text)) {
    const value = hexFloat(text);
    return value === null ? null : value;
  }
  if (!/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (Number.isNaN(value)) return null;
  // Un decimal en el rango entero sigue siendo flotante: "3" aquí ya se
  // resolvió como entero, así que solo quedan formas con punto o exponente.
  return value;
}

function hexFloat(text: string): number | null {
  const sign = text.startsWith("-") ? -1 : 1;
  const body = text.replace(/^[-+]/, "");
  const m = /^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([-+]?\d+))?$/.exec(body);
  if (!m) return null;
  if (m[1] === "" && (m[2] ?? "") === "") return null;
  const intPart = m[1] ? parseInt(m[1], 16) : 0;
  let frac = 0;
  const digits = m[2] ?? "";
  for (let i = 0; i < digits.length; i++) frac += parseInt(digits[i], 16) / 16 ** (i + 1);
  const exp = m[3] ? parseInt(m[3], 10) : 0;
  return sign * (intPart + frac) * 2 ** exp;
}

/** Igual que `strToNum`; nombre que usa el intérprete al coercionar. */
export const strToNumLoose = strToNum;

/** Comprueba que una cadena sea un entero válido para `tonumber`. */
export function strToInt(s: string): number | bigint | null {
  const n = strToNum(s);
  if (n === null) return null;
  if (typeof n === "bigint") return n;
  // `Number(MAX_INT)` redondea a 2^63, así que la comparación se hace en
  // bigint: 9223372036854775808.0 no cabe y debe dar nil, no -2^63.
  if (Number.isInteger(n)) {
    const big = BigInt(n);
    if (big >= MIN_INT && big <= MAX_INT) return big;
  }
  return null;
}

/** Formatea un número como `%q` de Lua (literal reconstruible). */
export function quoteNumber(x: number | bigint): string {
  if (typeof x === "bigint") return x.toString();
  if (Number.isInteger(x) && Math.abs(x) < 1e15) return floatToStr(x);
  if (x === Infinity) return "1e9999";
  if (x === -Infinity) return "-1e9999";
  if (Number.isNaN(x)) return "(0/0)";
  const s = fmtG(x, 17);
  return s.includes(".") || s.includes("e") ? s : s + ".0";
}

/** Formatea una cadena como literal de Lua (`%q`). */
export function quoteString(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const code = s.charCodeAt(i);
    if (c === '"' || c === "\\" || c === "\n") {
      out += "\\" + c;
    } else if (code < 32 || code === 127) {
      const next = s[i + 1] ?? "";
      if (next >= "0" && next <= "9") out += "\\" + String(code).padStart(3, "0");
      else out += "\\" + String(code);
    } else {
      out += c;
    }
  }
  return out + '"';
}
