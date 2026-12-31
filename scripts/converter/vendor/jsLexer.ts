/**
 * Analizador léxico de JavaScript (ECMAScript 2022), escrito en TypeScript
 * para `src/jsToLua.ts` y `scripts/minify.mjs`.
 *
 * No es un lexer de propósito general: lo que importa aquí es que lo que sale
 * permita dos cosas que un simple `replace` no puede hacer sin romper nada:
 *
 *  - **Insertar punto y coma automático (ASI)**: cada token sabe si lleva un
 *    salto de línea delante (`nl`), que es lo que decide si `a\n++b` son dos
 *    sentencias o una expresión.
 *  - **No fundir tokens al minificar**: entre `a` y `b` hace falta espacio,
 *    entre `1` y `e` no siempre, y `a / /re/` no puede quedar `a//re/` (se
 *    vuelve comentario). El token guarda si venía después de comentario
 *    (`sep`) para no perder la separación.
 *
 * Un literal de plantilla se tokeniza **entero**, con sus expresiones
 * anidadas tokenizadas por recursion: así el analizador sintáctico ve una
 * pieza de texto y unas cuantas listas de tokens, y el minificador puede
 * reconstruir el literal sin tocar código a ciegas.
 *
 * Los literales de expresión regular se reconocen (con la heurística de
 * «¿división o regex?» que depende del token anterior) pero no se parsean: el
 * traductor los rechaza, porque los patrones de Lua no son los de JavaScript.
 */

export class JsSyntaxError extends Error {
  line: number;
  col: number;

  constructor(message: string, line: number, col: number) {
    super(`${message} (${line}:${col})`);
    this.name = "JsSyntaxError";
    this.line = line;
    this.col = col;
  }
}

export type TokKind =
  | "num" | "bigint" | "str" | "tmpl" | "name" | "keyword" | "punct" | "regex" | "eof";

export interface Tok {
  k: TokKind;
  /** Texto tal cual está en el fuente (importante para números y cadenas). */
  raw: string;
  /** Valor cocido para cadenas y plantillas. */
  s?: string;
  /** Plantilla: piezas de texto y listas de tokens por expresión. */
  parts?: Array<{ t: "str"; s: string } | { t: "expr"; toks: Tok[] }>;
  /** Bandera de la regex (sólo k === "regex"). */
  flags?: string;
  /** Número entero o flotante (sólo k === "num"). */
  n?: number;
  line: number;
  col: number;
  /** Hubo un salto de línea antes de este token (decide el ASI). */
  nl: boolean;
  /** Hubo un comentario antes (hay que dejar separación al minificar). */
  sep: boolean;
  /** Se podía escribir una expresión justo antes de este token. */
  prevExpr: boolean;
  /** Desplazamiento del primer carácter del token en el fuente. */
  ini?: number;
  /** Desplazamiento del carácter siguiente al último del token. */
  fin?: number;
}

const PUNCT = [
  ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.",
  "++", "--", "**", "<<", ">>",
  "{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/", "%", "&", "|",
  "^", "!", "~", "?", ":", "=", ".", "#", "@",
];

const KEYWORDS = new Set([
  "true", "false", "null",
  "await", "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "export", "extends", "finally", "for",
  "function", "if", "import", "in", "instanceof", "new", "return", "super",
  "switch", "this", "throw", "try", "typeof", "var", "void", "while", "with",
  "yield", "let", "static", "of", "async", "get", "set",
]);

/** Palabras que pueden acabar una expresión y por tanto van seguidas de regex. */
const WORDS_END_EXPR = new Set(["this", "super", "true", "false", "null", "undefined"]);

const esTerminadorLinea = (c: string) => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";
const isIdStart = (c: string) => /^[$_\p{ID_Start}]$/u.test(c);
const isIdPart = (c: string) => /^[$_\u200c\u200d\p{ID_Continue}]$/u.test(c);
const isDigit = (c: string) => c >= "0" && c <= "9";

import type { SourceComment } from "./lexer.ts";

class Lector {
  src: string;
  i = 0;
  line = 1;
  col = 1;

  comments?: SourceComment[];
  constructor(src: string, comments?: SourceComment[]) {
    this.src = src;
    this.comments = comments;
  }

  peek(off = 0): string {
    return this.src[this.i + off] ?? "";
  }

  punto(): string {
    const codigo = this.src.codePointAt(this.i);
    return codigo === undefined ? "" : String.fromCodePoint(codigo);
  }

  avanza(n = 1): string {
    let sal = "";
    for (let k = 0; k < n && this.i < this.src.length; k++) {
      const c = this.src[this.i++];
      sal += c;
      if (esTerminadorLinea(c)) {
        if (c !== "\n" || this.src[this.i - 2] !== "\r") this.line++;
        this.col = 1;
      } else {
        this.col++;
      }
    }
    return sal;
  }

  /** Salta espacios y comentarios. Devuelve {nl, sep}. */
  hueco(): { nl: boolean; sep: boolean } {
    let nl = false;
    let sep = false;
    for (;;) {
      const c = this.peek();
      // U+2028 y U+2029 son separadores de línea en JavaScript y también
      // cuentan para el ASI; sin listarlos aquí, `a = 1\u2028b = 2` se leía
      // como una sola sentencia.
      if (
        esTerminadorLinea(c) || c === " " || c === "\t" || c === "\f" ||
        c === "\v" || c === "\u00a0" || c === "\ufeff"
      ) {
        if (esTerminadorLinea(c)) nl = true;
        this.avanza();
        continue;
      }
      if (c === "/" && this.peek(1) === "/") {
        sep = true;
        const line = this.line;
        const start = this.i + 2;
        while (
          this.i < this.src.length && !esTerminadorLinea(this.peek())
        ) this.avanza();
        this.comments?.push({ line, text: this.src.slice(start, this.i) });
        continue;
      }
      if (c === "/" && this.peek(1) === "*") {
        sep = true;
        const line = this.line;
        this.avanza(2);
        const start = this.i;
        for (;;) {
          if (this.peek() === "*" && this.peek(1) === "/") {
            this.comments?.push({ line, text: this.src.slice(start, this.i) });
            this.avanza(2);
            break;
          }
          if (this.i >= this.src.length) throw new JsSyntaxError("comentario sin cerrar", this.line, this.col);
          if (esTerminadorLinea(this.peek())) nl = true;
          this.avanza();
        }
        continue;
      }
      return { nl, sep };
    }
  }

  /** Tokeniza hasta el `}` que cierra el nivel de llaves actual (para `${…}`). */
  hastaLlave(topExpr: boolean): { toks: Tok[]; cerrada: boolean } {
    const toks: Tok[] = [];
    let profundidad = 0;
    for (;;) {
      const { nl, sep } = this.hueco();
      if (this.i >= this.src.length) throw new JsSyntaxError("plantilla sin cerrar", this.line, this.col);
      if (this.peek() === "}" && profundidad === 0) {
        this.avanza();
        return { toks, cerrada: true };
      }
      const t = this.siguiente(nl, sep, topExpr && toks.length === 0);
      if (t.k === "eof") throw new JsSyntaxError("plantilla sin cerrar", this.line, this.col);
      if (t.k === "punct" && "([{)]}".includes(t.raw)) {
        if ("[{(".includes(t.raw)) profundidad++;
        else profundidad--;
      }
      toks.push(t);
    }
  }

  plantilla(nl: boolean, sep: boolean, regexPermitida: boolean): Tok {
    const line = this.line;
    const col = this.col;
    const rawIni = this.i;
    this.avanza(); // `
    const partes: Array<{ t: "str"; s: string } | { t: "expr"; toks: Tok[] }> = [];
    let texto = "";
    for (;;) {
      const c = this.peek();
      if (c === "") throw new JsSyntaxError("plantilla sin cerrar", line, col);
      if (c === "`") {
        this.avanza();
        if (texto !== "" || partes.length === 0) partes.push({ t: "str", s: texto });
        return {
          k: "tmpl", raw: this.src.slice(rawIni, this.i), parts: partes,
          line, col, nl, sep, prevExpr: !regexPermitida,
        };
      }
      if (c === "\\") {
        texto += this.escapeSeq();
        continue;
      }
      if (c === "$" && this.peek(1) === "{") {
        this.avanza(2);
        partes.push({ t: "str", s: texto });
        texto = "";
        const { toks } = this.hastaLlave(true);
        partes.push({ t: "expr", toks });
        continue;
      }
      texto += this.avanza();
    }
  }

  /** Procesa una secuencia de escape empezando en `\`. */
  escapeSeq(): string {
    const line = this.line;
    const col = this.col;
    this.avanza(); // \
    const c = this.avanza();
    switch (c) {
      case "n": return "\n";
      case "t": return "\t";
      case "r": return "\r";
      case "b": return "\b";
      case "f": return "\f";
      case "v": return "\v";
      case "\u2028":
      case "\u2029": return "";
      case "0":
        if (isDigit(this.peek())) return "\0";
        return "\0";
      case "x": {
        const h = this.avanza(2);
        return String.fromCharCode(parseInt(h, 16));
      }
      case "u": {
        if (this.peek() === "{") {
          this.avanza();
          let h = "";
          while (this.peek() !== "}") h += this.avanza();
          this.avanza();
          return String.fromCodePoint(parseInt(h, 16));
        }
        const h = this.avanza(4);
        return String.fromCharCode(parseInt(h, 16));
      }
      case "\n": return "";
      case "\r": return this.peek() === "\n" ? (this.avanza(), "") : "";
      default:
        if (c >= "1" && c <= "7") {
          // Escapes octales: no existen en modo estricto.
          throw new JsSyntaxError("escape octal no permitido en modo estricto", line, col);
        }
        return c;
    }
  }

  cadena(nl: boolean, sep: boolean): Tok {
    const comilla = this.peek();
    const line = this.line;
    const col = this.col;
    const ini = this.i;
    this.avanza();
    let s = "";
    for (;;) {
      const c = this.peek();
      if (c === "" || esTerminadorLinea(c)) {
        throw new JsSyntaxError("cadena sin cerrar", line, col);
      }
      if (c === "\\") {
        s += this.escapeSeq();
        continue;
      }
      if (c === comilla) {
        this.avanza();
        return { k: "str", raw: this.src.slice(ini, this.i), s, line, col, nl, sep, prevExpr: false };
      }
      s += this.avanza();
    }
  }

  numero(nl: boolean, sep: boolean): Tok {
    const line = this.line;
    const col = this.col;
    const ini = this.i;
    let big = false;
    if (this.peek() === "0" && /[xXbBoO]/.test(this.peek(1))) {
      const base = this.peek(1).toLowerCase() === "x" ? 16 : this.peek(1).toLowerCase() === "b" ? 2 : 8;
      this.avanza(2);
      const digs: string[] = [];
      for (;;) {
        const c = this.peek();
        if (c === "_") {
          this.avanza();
          continue;
        }
        if (/[0-9a-fA-F]/.test(c) && parseInt(c, 16) < (base === 16 ? 16 : base === 8 ? 8 : 2)) {
          digs.push(this.avanza());
          continue;
        }
        break;
      }
      const txt = digs.join("");
      if (this.peek() === "n") {
        this.avanza();
        big = true;
      }
      const raw = this.src.slice(ini, this.i);
      return {
        k: big ? "bigint" : "num", raw, n: big ? undefined : parseInt(txt, base),
        s: big ? txt : undefined, line, col, nl, sep, prevExpr: false,
      } as Tok;
    }
    let esFlotante = false;
    while (isDigit(this.peek()) || this.peek() === "_") this.avanza();
    if (this.peek() === "." ) {
      // Cuidado con `1..toString` y con `1.5`: sólo es punto decimal si viene dígito
      // o si el número no va seguido de `.` otra vez.
      if (isDigit(this.peek(1))) {
        esFlotante = true;
        this.avanza();
        while (isDigit(this.peek()) || this.peek() === "_") this.avanza();
      } else if (this.peek(1) !== ".") {
        esFlotante = true;
        this.avanza();
      }
    }
    if (/[eE]/.test(this.peek()) && (isDigit(this.peek(1)) || ((this.peek(1) === "+" || this.peek(1) === "-") && isDigit(this.peek(2))))) {
      esFlotante = true;
      this.avanza();
      if (/[+-]/.test(this.peek())) this.avanza();
      while (isDigit(this.peek())) this.avanza();
    }
    if (this.peek() === "n") {
      this.avanza();
      const raw = this.src.slice(ini, this.i);
      return { k: "bigint", raw, s: raw.slice(0, -1).replace(/_/g, ""), line, col, nl, sep, prevExpr: false };
    }
    const raw = this.src.slice(ini, this.i);
    return { k: "num", raw, n: Number(raw.replace(/_/g, "")), line, col, nl, sep, prevExpr: false };
  }

  /** Dividía o expresión regular: depende de lo que había antes. */
  regex(nl: boolean, sep: boolean): Tok {
    const line = this.line;
    const col = this.col;
    const ini = this.i;
    this.avanza();
    let dentroClase = false;
    for (;;) {
      const c = this.peek();
      if (c === "" || esTerminadorLinea(c)) throw new JsSyntaxError("expresión regular sin cerrar", line, col);
      if (c === "\\") {
        if (esTerminadorLinea(this.peek(1))) throw new JsSyntaxError("expresión regular sin cerrar", line, col);
        this.avanza(2);
        continue;
      }
      if (c === "[") dentroClase = true;
      else if (c === "]") dentroClase = false;
      else if (c === "/" && !dentroClase) {
        this.avanza();
        break;
      }
      this.avanza();
    }
    let flags = "";
    while (/[a-z]/.test(this.peek())) flags += this.avanza();
    return { k: "regex", raw: this.src.slice(ini, this.i), flags, line, col, nl, sep, prevExpr: false };
  }

  siguiente(nl: boolean, sep: boolean, regexPermitida: boolean): Tok {
    const c = this.peek();
    if (c === "") {
      return { k: "eof", raw: "", line: this.line, col: this.col, nl, sep, prevExpr: false };
    }
    if (c === '"' || c === "'") return this.cadena(nl, sep);
    if (c === "`") return this.plantilla(nl, sep, regexPermitida);
    if (isDigit(c) || (c === "." && isDigit(this.peek(1)))) return this.numero(nl, sep);
    if (isIdStart(this.punto())) {
      const line = this.line;
      const col = this.col;
      const ini = this.i;
      let punto = this.punto();
      while (isIdPart(punto)) {
        this.avanza(punto.length);
        punto = this.punto();
      }
      const raw = this.src.slice(ini, this.i);
      const kw = KEYWORDS.has(raw);
      return { k: kw ? "keyword" : "name", raw, line, col, nl, sep, prevExpr: true };
    }
    if (c === "/") {
      // Aquí ya se descartaron // y /* en hueco().
      if (regexPermitida) return this.regex(nl, sep);
      // `/=`, `//=` no existe, pero `/=`, `<<=`, `>>=`, `>>>=`… se prueban ANTES
      // que la `/` suelta: si no, `a /= 2` salía `/` y `=` y el analizador decía
      // «no sé empezar una expresión con "="».
      if (this.src.startsWith("/=", this.i)) {
        const line = this.line;
        const col = this.col;
        this.avanza(2);
        return { k: "punct", raw: "/=", line, col, nl, sep, prevExpr: false };
      }
      const line = this.line;
      const col = this.col;
      this.avanza();
      return { k: "punct", raw: "/", line, col, nl, sep, prevExpr: false };
    }
    for (const p of PUNCT) {
      if (this.src.startsWith(p, this.i)) {
        const line = this.line;
        const col = this.col;
        this.avanza(p.length);
        return { k: "punct", raw: p, line, col, nl, sep, prevExpr: false };
      }
    }
    throw new JsSyntaxError(`carácter inesperado ${JSON.stringify(c)}`, this.line, this.col);
  }
}

/**
 * ¿Termina un operando el token anterior? Si no, una `/` abre una expresión
 * regular. El caso ambiguo es `}` (bloque o literal de objeto): se decide por
 * división, que es lo que significa `({}) / 2` y lo que casi nunca significa
 * el otro. Importa poco: el traductor rechaza las regex, así que la decisión
 * sólo afecta al minificador.
 */
function terminaOperando(t: Tok | null): boolean {
  if (!t) return false;
  if (t.k === "num" || t.k === "bigint" || t.k === "str" || t.k === "tmpl" || t.k === "regex") return true;
  if (t.k === "name") return true; // identificadores
  if (t.k === "keyword") return WORDS_END_EXPR.has(t.raw); // this, super, true…
  // `}` también: tras un bloque o un literal de objeto, una `/` es división
  // (`console.log({a:1} / 2)`), que es lo que dice el comentario de abajo. Sin
  // esto el lector abría una regex y fallaba con «expresión regular sin cerrar»
  // en un programa válido. Un `/re/` que empiece tras `}` queda como división,
  // que es el límite documentado: el traductor rechaza las regex de todos modos.
  if (t.k === "punct") {
    return t.raw === ")" || t.raw === "]" || t.raw === "}" || t.raw === "++" || t.raw === "--";
  }
  return false;
}

/** Tokeniza un fuente completo. El último token siempre es `eof`. */
export function tokenizeJs(src: string, comments?: SourceComment[]): Tok[] {
  const r = new Lector(src, comments);
  const toks: Tok[] = [];
  let prev: Tok | null = null;
  for (;;) {
    const { nl, sep } = r.hueco();
    const ini = r.i;
    const t = r.siguiente(nl, sep, !terminaOperando(prev));
    t.ini = ini;
    t.fin = r.i;
    t.prevExpr = terminaOperando(prev);
    toks.push(t);
    if (t.k === "eof") break;
    prev = t;
  }
  return toks;
}

