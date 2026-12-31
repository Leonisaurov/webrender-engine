/**
 * Analizador léxico de Lua 5.4.
 *
 * Las cadenas se guardan como "cadenas de bytes": cada unidad de la cadena de
 * JavaScript es un byte (0..255). Así `#s` cuenta bytes, `string.byte`
 * devuelve lo que devuelve Lua y los literales UTF-8 del fuente se conservan
 * tal cual.
 */

export type TokKind = "name" | "number" | "string" | "keyword" | "op" | "eof";

export interface SourceComment { line: number; text: string }

export interface Token {
  kind: TokKind;
  text: string;
  line: number;
  num?: number | bigint;
  str?: string;
}

export class LuaError extends Error {
  line: number;
  value: unknown;
  /** Nivel de `error(msg, level)`: 0 no añade posición. */
  level = 1;
  /** Ya lleva `chunk:línea:` delante y no hay que repetirlo. */
  atPosition = false;
  /**
   * Nombre del metamétodo... no: nombre *corto* de la función que falló.
   *
   * El binario escribe `bad argument #1 to 'coroutine.close'` cuando quien llama
   * es otra C (`pcall(coroutine.close, ...)`), pero `bad argument #1 to 'close'`
   * cuando llama código Lua — y en ese segundo caso es cuando el mensaje
   * recibe además `chunk:línea:`. Así que la regla cabe toda en `atError`: el
   * que añade la posición es el que destapa el nombre corto.
   */
  nombreCorto?: string;
  traceback?: string;
  constructor(message: string, line = 0, value?: unknown) {
    super(message);
    this.line = line;
    this.value = value;
  }
}

export function luaError(message: string, line = 0): LuaError {
  return new LuaError(message, line);
}

/**
 * Error que lanza la propia C de Lua sin posición: `attempt to yield from
 * outside a coroutine` y `attempt to yield across a C-call boundary` salen así,
 * pelados, del binario. Con `atPosition` el traductor y `apply` no les añaden
 * la línea del llamador.
 */
export function luaCCallError(message: string): LuaError {
  const err = new LuaError(message);
  err.atPosition = true;
  return err;
}

const KEYWORDS = new Set([
  "and", "break", "do", "else", "elseif", "end", "false", "for", "function",
  "goto", "if", "in", "local", "nil", "not", "or", "repeat", "return", "then",
  "true", "until", "while",
]);

const OPS = [
  "...", "..", "==", "~=", "<=", ">=", "//", "::", "<<", ">>",
  "+", "-", "*", "/", "%", "^", "#", "&", "~", "|", "<", ">", "=",
  "(", ")", "{", "}", "[", "]", ";", ":", ",", ".",
];

const isDigit = (c: string) => c >= "0" && c <= "9";
const isHex = (c: string) =>
  (c >= "0" && c <= "9") || (c >= "a" && c <= "f") || (c >= "A" && c <= "F");
const isAlpha = (c: string) =>
  (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";

/** Convierte texto UTF-8 a la cadena de bytes de Lua. */
export function toBytes(text: string): string {
  if (!/[^\x00-\x7f]/.test(text)) return text;
  const out: string[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(String.fromCharCode(cp));
    else if (cp < 0x800) {
      out.push(String.fromCharCode(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f)));
    } else if (cp < 0x10000) {
      out.push(String.fromCharCode(
        0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f)));
    } else {
      out.push(String.fromCharCode(
        0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f)));
    }
  }
  return out.join("");
}

/** Convierte una cadena de bytes de Lua a texto UTF-8. */
export function fromBytes(bytes: string): string {
  if (!/[\x80-\xff]/.test(bytes)) return bytes;
  const out: string[] = [];
  for (let i = 0; i < bytes.length; ) {
    const b = bytes.charCodeAt(i);
    if (b < 0x80) {
      out.push(String.fromCharCode(b));
      i += 1;
    } else if (b >= 0xc0 && b < 0xe0) {
      out.push(String.fromCharCode(((b & 0x1f) << 6) | (bytes.charCodeAt(i + 1) & 0x3f)));
      i += 2;
    } else if (b >= 0xe0 && b < 0xf0) {
      out.push(String.fromCharCode(
        ((b & 0x0f) << 12) | ((bytes.charCodeAt(i + 1) & 0x3f) << 6) |
        (bytes.charCodeAt(i + 2) & 0x3f)));
      i += 3;
    } else {
      out.push(String.fromCodePoint(
        ((b & 0x07) << 18) | ((bytes.charCodeAt(i + 1) & 0x3f) << 12) |
        ((bytes.charCodeAt(i + 2) & 0x3f) << 6) | (bytes.charCodeAt(i + 3) & 0x3f)));
      i += 4;
    }
  }
  return out.join("");
}

export class Lexer {
  src: string;
  pos = 0;
  line = 1;
  tokens: Token[] = [];

  private comments?: SourceComment[];
  constructor(src: string, comments?: SourceComment[]) {
    this.comments = comments;
    // Un `#!` inicial se ignora, como en el intérprete oficial.
    this.src = src.startsWith("#!") ? src.replace(/^#![^\n]*/, "") : src;
  }

  private peek(offset = 0): string {
    return this.src[this.pos + offset] ?? "";
  }

  private advance(n = 1) {
    for (let i = 0; i < n; i++) {
      if (this.src[this.pos] === "\n") this.line++;
      this.pos++;
    }
  }

  /** Devuelve el nivel de una apertura larga `[=*[`, o -1. */
  private longBracketLevel(): number {
    if (this.peek() !== "[") return -1;
    let i = 1;
    while (this.peek(i) === "=") i++;
    return this.peek(i) === "[" ? i - 1 : -1;
  }

  private readLongString(level: number, line: number): string {
    this.advance(level + 2);
    if (this.peek() === "\r") this.advance();
    if (this.peek() === "\n") this.advance();
    const close = "]" + "=".repeat(level) + "]";
    const start = this.pos;
    while (this.pos < this.src.length) {
      if (this.src.startsWith(close, this.pos)) {
        const text = this.src.slice(start, this.pos);
        this.advance(close.length);
        return text;
      }
      this.advance();
    }
    throw luaError("unfinished long string", line);
  }

  private readString(quote: string, line: number): string {
    this.advance();
    const out: string[] = [];
    for (;;) {
      const c = this.peek();
      if (c === "") throw luaError("unfinished string", line);
      if (c === quote) {
        this.advance();
        return out.join("");
      }
      if (c === "\n") throw luaError("unfinished string", line);
      if (c !== "\\") {
        out.push(c);
        this.advance();
        continue;
      }
      this.advance();
      const e = this.peek();
      switch (e) {
        case "a": out.push("\x07"); this.advance(); break;
        case "b": out.push("\b"); this.advance(); break;
        case "f": out.push("\f"); this.advance(); break;
        case "n": out.push("\n"); this.advance(); break;
        case "r": out.push("\r"); this.advance(); break;
        case "t": out.push("\t"); this.advance(); break;
        case "v": out.push("\v"); this.advance(); break;
        case "\\": out.push("\\"); this.advance(); break;
        case '"': out.push('"'); this.advance(); break;
        case "'": out.push("'"); this.advance(); break;
        case "\n": out.push("\n"); this.advance(); break;
        case "x": {
          this.advance();
          let hex = "";
          while (hex.length < 2 && isHex(this.peek())) {
            hex += this.peek();
            this.advance();
          }
          if (!hex) throw luaError("hexadecimal digit expected", this.line);
          out.push(String.fromCharCode(parseInt(hex, 16)));
          break;
        }
        case "z": {
          this.advance();
          while (/[ \t\r\n\v\f]/.test(this.peek())) this.advance();
          break;
        }
        case "u": {
          this.advance();
          if (this.peek() !== "{") throw luaError("missing '{' in \\u{xxxx}", this.line);
          this.advance();
          let hex = "";
          while (isHex(this.peek())) {
            hex += this.peek();
            this.advance();
          }
          if (this.peek() !== "}") throw luaError("missing '}' in \\u{xxxx}", this.line);
          this.advance();
          const cp = parseInt(hex || "0", 16);
          if (cp > 0x7fffffff) throw luaError("UTF-8 value too large", this.line);
          out.push(toBytes(String.fromCodePoint(cp)));
          break;
        }
        default: {
          if (isDigit(e)) {
            let dec = "";
            while (dec.length < 3 && isDigit(this.peek())) {
              dec += this.peek();
              this.advance();
            }
            const byte = parseInt(dec, 10);
            if (byte > 255) throw luaError("decimal escape too large", this.line);
            out.push(String.fromCharCode(byte));
            break;
          }
          throw luaError(`invalid escape sequence '\\${e}'`, this.line);
        }
      }
    }
  }

  private readNumber(line: number): Token {
    const start = this.pos;
    let isFloat = false;
    let isHexNum = false;
    if (this.peek() === "0" && (this.peek(1) === "x" || this.peek(1) === "X")) {
      isHexNum = true;
      this.advance(2);
      while (isHex(this.peek())) this.advance();
      if (this.peek() === ".") {
        isFloat = true;
        this.advance();
        while (isHex(this.peek())) this.advance();
      }
      if (this.peek() === "p" || this.peek() === "P") {
        isFloat = true;
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") this.advance();
        while (isDigit(this.peek())) this.advance();
      }
    } else {
      while (isDigit(this.peek())) this.advance();
      if (this.peek() === ".") {
        isFloat = true;
        this.advance();
        while (isDigit(this.peek())) this.advance();
      }
      if (this.peek() === "e" || this.peek() === "E") {
        isFloat = true;
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") this.advance();
        while (isDigit(this.peek())) this.advance();
      }
    }
    const text = this.src.slice(start, this.pos);

    if (isFloat) {
      const value = isHexNum ? parseHexFloat(text) : Number(text);
      if (Number.isNaN(value)) throw luaError(`malformed number near '${text}'`, line);
      return { kind: "number", text, line, num: value };
    }
    if (isHexNum) {
      const value = BigInt.asIntN(64, BigInt(text));
      return { kind: "number", text, line, num: value };
    }
    const big = BigInt(text);
    const min = -(2n ** 63n);
    const max = 2n ** 63n - 1n;
    if (big < min || big > max) {
      return { kind: "number", text, line, num: Number(text) };
    }
    return { kind: "number", text, line, num: big };
  }

  /** Lee tokens hasta el final. */
  tokenize(): Token[] {
    const out: Token[] = [];
    let line = 1;
    for (;;) {
      const c = this.peek();
      if (c === "") {
        out.push({ kind: "eof", text: "<eof>", line: this.line });
        this.tokens = out;
        return out;
      }
      if (c === "\n" || c === "\r" || c === " " || c === "\t" || c === "\v" || c === "\f") {
        this.advance();
        continue;
      }
      line = this.line;

      if (c === "-" && this.peek(1) === "-") {
        this.advance(2);
        const level = this.longBracketLevel();
        if (level >= 0) {
          const text = this.readLongString(level, line);
          this.comments?.push({ line, text });
          continue;
        }
        const start = this.pos;
        while (this.peek() !== "" && this.peek() !== "\n") this.advance();
        this.comments?.push({ line, text: this.src.slice(start, this.pos) });
        continue;
      }

      if (isAlpha(c)) {
        const start = this.pos;
        while (isAlpha(this.peek()) || isDigit(this.peek())) this.advance();
        const text = this.src.slice(start, this.pos);
        out.push({
          kind: KEYWORDS.has(text) ? "keyword" : "name",
          text,
          line,
        });
        continue;
      }

      if (isDigit(c) || (c === "." && isDigit(this.peek(1)))) {
        out.push(this.readNumber(line));
        continue;
      }

      if (c === '"' || c === "'") {
        const str = this.readString(c, line);
        out.push({ kind: "string", text: str, line, str: toBytes(str) });
        continue;
      }

      if (c === "[") {
        const level = this.longBracketLevel();
        if (level >= 0) {
          const str = this.readLongString(level, line);
          out.push({ kind: "string", text: str, line, str: toBytes(str) });
          continue;
        }
      }

      const op = OPS.find((o) => this.src.startsWith(o, this.pos));
      if (op) {
        this.advance(op.length);
        out.push({ kind: "op", text: op, line });
        continue;
      }

      throw luaError(`unexpected symbol near '${c}'`, line);
    }
  }
}

/** Interpreta un literal hexadecimal con exponente binario, como 0x1p4. */
function parseHexFloat(text: string): number {
  const m = /^0[xX]([0-9a-fA-F]*)(?:\.([0-9a-fA-F]*))?(?:[pP]([-+]?\d+))?$/.exec(text);
  if (!m) return NaN;
  const intPart = m[1] ? parseInt(m[1], 16) : 0;
  const fracDigits = m[2] ?? "";
  let frac = 0;
  for (let i = 0; i < fracDigits.length; i++) {
    frac += parseInt(fracDigits[i], 16) / 16 ** (i + 1);
  }
  const exp = m[3] ? parseInt(m[3], 10) : 0;
  return (intPart + frac) * 2 ** exp;
}

export function tokenize(src: string, comments?: SourceComment[]): Token[] {
  return new Lexer(src, comments).tokenize();
}
