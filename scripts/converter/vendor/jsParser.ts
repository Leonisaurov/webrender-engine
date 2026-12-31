/**
 * Analizador sintáctico de JavaScript sobre los tokens de `jsLexer.ts`.
 *
 * Hace lo que hace falta para poder **traducir a Lua sin aproximar**: produce
 * un AST explícito, con las decisiones del lenguaje ya resueltas (ASI,
 * `case`/`default`, patrones de desestructuración, encadenamiento opcional) y
 * guarda la línea de cada sentencia para que los mensajes digan dónde están.
 *
 * El AST es propio, no ESTree: ESTree describe hasta lo que este proyecto no
 * piensa traducir, y duplicar ese vocabulario sería pagar complejidad sin
 * recibir nada. Los tipos están más abajo; el estilo (`k:` en vez de `type:`,
 * campos cortos) sigue al de `parser.ts`, que es el analizador de Lua.
 *
 * El analizador **no rechaza** casi nada: rechazar es trabajo del traductor,
 * que sabe qué puede traducir bien. Aquí sólo hay errores de sintaxis, y la
 * información que el traductor necesita y el parser es el único que puede dar:
 * si `x` es un nombre declarado en el ámbito, si una función usa `this`, si un
 * parámetro tiene valor por defecto, si un bucle modifica su contador...
 */

import type { Tok } from "./jsLexer.ts";
import { JsSyntaxError, tokenizeJs } from "./jsLexer.ts";

export type Pos = { line: number; col: number };

// ---------------------------------------------------------------- AST

export type JPat =
  | { k: "name"; name: string }
  | { k: "def"; pat: JPat; def: JExpr }
  | { k: "rest"; pat: JPat }
  | { k: "arr"; items: Array<JPat | null> }
  | { k: "obj"; props: Array<{ key: JExpr; computed: boolean; pat: JPat }> };

export type JArg = { spread: boolean; e: JExpr; /** hoyo de `[1,,3]`: ranura sin valor */ hueco?: boolean };

export interface JFn {
  k: "fn";
  arrow: boolean;
  name: string | null;
  /** Texto fuente exacto (`String(fn)` de JavaScript lo imprime tal cual). */
  src?: string;
  params: JPat[];
  /** Cuerpo: sentencias, o una expresión (flecha de una sola expresión). */
  body: JStat[] | JExpr;
  async: boolean;
  generator: boolean;
  /** Método de objeto o de clase: recibe `self` implícito. */
  method: boolean;
  /** Línea del `function`/flecha, para los mensajes. */
  line?: number;
  /** Se rellena abajo en el parser: usa `this` de forma directa. */
  usaThis: boolean;
  /** Usa `arguments` (imposible de traducir fielmente). */
  usaArguments: boolean;
}

export interface JClsMember {
  kind: "method" | "field" | "get" | "set" | "staticMethod" | "staticField" | "ctor";
  key: JExpr;
  computed: boolean;
  fn?: JFn;
  value?: JExpr | null;
  static: boolean;
  line: number;
}

export type JExpr =
  | { k: "num"; v: number; line: number }
  | { k: "bigint"; v: string; line: number }
  | { k: "str"; v: string; raw?:string; line: number }
  | { k: "tmpl"; parts: Array<{ s: string } | { e: JExpr }>; line: number }
  | { k: "bool"; v: boolean; line: number }
  | { k: "null"; line: number }
  | { k: "undef"; line: number }
  | { k: "regex"; src: string; flags: string; line: number }
  | { k: "name"; name: string; line: number }
  | { k: "this"; line: number }
  | { k: "super"; line: number }
  | { k: "arr"; items: JArg[]; line: number }
  | {
      k: "obj";
      props: Array<
        | { kind: "prop"; key: JExpr; computed: boolean; value: JExpr; shorthand: boolean }
        | { kind: "fn"; key: JExpr; computed: boolean; fn: JFn; modo: "get" | "set" | "method" }
      >;
      line: number;
    }
  | JFn
  | { k: "class"; cls: JClass; line: number }
  | { k: "member"; obj: JExpr; prop: JExpr; computed: boolean; optional: boolean; line: number }
  | { k: "call"; callee: JExpr; args: JArg[]; optional: boolean; line: number }
  | { k: "new"; callee: JExpr; args: JArg[]; line: number }
  | { k: "un"; op: string; e: JExpr; line: number }
  | { k: "bin"; op: string; l: JExpr; r: JExpr; line: number }
  | { k: "logic"; op: "&&" | "||" | "??"; l: JExpr; r: JExpr; line: number }
  | { k: "cond"; c: JExpr; a: JExpr; b: JExpr; line: number }
  | { k: "assign"; op: string; target: JExpr; value: JExpr; line: number }
  | { k: "upd"; op: "++" | "--"; e: JExpr; pre: boolean; line: number }
  | { k: "seq"; items: JExpr[]; line: number }
  | { k: "spread"; e: JExpr; line: number }
  | { k: "paren"; e: JExpr; line: number }
  | { k: "seqTag"; e: JExpr; tag: string; line: number };

export interface JClass {
  name: string | null;
  superClass: JExpr | null;
  members: JClsMember[];
  /** Texto fuente exacto: `String(clase)` imprime esto, no «class». */
  src?: string;
}

export type JStat =
  | { k: "decl"; kind: "var" | "let" | "const"; decls: Array<{ id: JPat; init: JExpr | null }>; line: number }
  | { k: "expr"; e: JExpr; line: number }
  | { k: "if"; c: JExpr; then: JStat; alt: JStat | null; line: number }
  | { k: "block"; body: JStat[]; line: number }
  | { k: "while"; c: JExpr; body: JStat; line: number }
  | { k: "dowhile"; c: JExpr; body: JStat; line: number }
  | { k: "for"; init: JStat | null; test: JExpr | null; update: JExpr | null; body: JStat; line: number }
  | { k: "forof"; left: JStat; right: JExpr; body: JStat; await: boolean; line: number }
  | { k: "forin"; left: JStat; right: JExpr; body: JStat; line: number }
  | { k: "return"; value: JExpr | null; line: number }
  | { k: "break"; label: string | null; line: number }
  | { k: "continue"; label: string | null; line: number }
  | { k: "throw"; e: JExpr; line: number }
  | { k: "try"; block: JStat; handler: { param: JPat | null; body: JStat } | null; final: JStat | null; line: number }
  | { k: "switch"; d: JExpr; cases: Array<{ test: JExpr | null; body: JStat[] }>; line: number }
  | { k: "label"; name: string; body: JStat; line: number }
  | { k: "fn"; name: string; fn: JFn; line: number }
  | { k: "class"; name: string; cls: JClass; line: number }
  | { k: "empty"; line: number }
  | { k: "debugger"; line: number }
  | { k: "import"; src: string; line: number }
  | { k: "export"; que: string; line: number };

export interface JProgram {
  body: JStat[];
}

// ---------------------------------------------------------------- parser

const BINPRE: Record<string, number> = {
  "??": 1, "||": 2, "&&": 3,
  "|": 4, "^": 5, "&": 6,
  "==": 7, "!=": 7, "===": 7, "!==": 7,
  "<": 8, ">": 8, "<=": 8, ">=": 8, in: 8, instanceof: 8,
  "<<": 9, ">>": 9, ">>>": 9,
  "+": 10, "-": 10,
  "*": 11, "/": 11, "%": 11,
};
const PRE_EXP = 12; // ** y los unarios van aparte

const ASSIGN = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "<<=", ">>=", ">>>=", "&=", "|=", "^=", "&&=", "||=", "??="]);

class Parser {
  toks: Tok[];
  i = 0;
  /** Pila de nombres en el ámbito: para decidir si `of` cierra un for-of. */
  private lineaActual = 1;

  private sinIn = false;

  /** Fuente original, para copiar el texto de una función (`String(fn)`). */
  fuente: string | null = null;

  constructor(toks: Tok[]) {
    this.toks = toks;
  }

  peek(off = 0): Tok {
    return this.toks[Math.min(this.i + off, this.toks.length - 1)];
  }

  get fin(): boolean {
    return this.peek().k === "eof";
  }

  es(raw: string, off = 0): boolean {
    const t = this.peek(off);
    return (t.k === "punct" || t.k === "keyword" || t.k === "name") && t.raw === raw;
  }

  kw(name: string, off = 0): boolean {
    const t = this.peek(off);
    return (t.k === "keyword" || t.k === "name") && t.raw === name;
  }

  come(raw: string): Tok {
    if (!this.es(raw)) this.err(`se esperaba ${JSON.stringify(raw)}`, this.peek());
    return this.toks[this.i++];
  }

  viene(raw: string): boolean {
    if (this.es(raw)) {
      this.i++;
      return true;
    }
    return false;
  }

  vieneKw(name: string): boolean {
    if (this.kw(name)) {
      this.i++;
      return true;
    }
    return false;
  }

  err(msg: string, t: Tok = this.peek()): never {
    throw new JsSyntaxError(msg, t.line, t.col);
  }

  /** Punto y coma: real, o insertado por ASI. */
  puntoYComa(): void {
    if (this.es(";")) {
      this.i++;
      return;
    }
    const t = this.peek();
    if (t.k === "eof" || this.es("}") || t.nl) return;
    this.err("se esperaba `;`", t);
  }

  // -------------------------------------------------------- programas

  programa(): JProgram {
    const body: JStat[] = [];
    while (!this.fin) body.push(this.sentencia());
    return { body };
  }

  bloque(): Extract<JStat, { k: "block" }> {
    const t = this.come("{");
    const body: JStat[] = [];
    while (!this.es("}")) {
      if (this.fin) this.err("bloque sin cerrar", t);
      body.push(this.sentencia());
    }
    this.i++;
    return { k: "block", body, line: t.line };
  }

  // -------------------------------------------------------- sentencias

  sentencia(): JStat {
    const t = this.peek();
    if (this.es("{")) return this.bloque();
    if (t.k === "keyword") {
      switch (t.raw) {
        case "const":
        case "let":
        case "var":
          return this.declaracion();
        case "if":
          return this.si();
        case "while":
          return this.mientras();
        case "do":
          return this.hasta();
        case "for":
          return this.para();
        case "function":
          return this.declFunc(false);
        case "class":
          return this.declClase();
        case "return": {
          this.i++;
          const nx = this.peek();
          if (this.es(";") || this.es("}") || nx.nl || this.fin) {
            this.viene(";");
            return { k: "return", value: null, line: t.line };
          }
          const v = this.expresion();
          this.puntoYComa();
          return { k: "return", value: v, line: t.line };
        }
        case "break":
        case "continue": {
          this.i++;
          let label: string | null = null;
          if (!this.es(";") && !this.es("}") && !this.peek().nl && !this.fin && this.peek().k === "name") {
            label = this.toks[this.i++].raw;
          }
          this.puntoYComa();
          return { k: t.raw as "break", label, line: t.line };
        }
        case "throw": {
          this.i++;
          const e = this.expresion();
          this.puntoYComa();
          return { k: "throw", e, line: t.line };
        }
        case "try":
          return this.intento();
        case "switch":
          return this.conmutador();
        case "debugger":
          this.i++;
          this.puntoYComa();
          return { k: "debugger", line: t.line };
        case "import": {
          this.i++;
          if (this.es("(") || this.es(".")) {
            // `import(...)` y `import.meta`: expresión, no sentencia.
            this.i = this.i - 1;
            break;
          }
          while (!this.es(";") && !this.fin) this.i++;
          this.puntoYComa();
          return { k: "import", src: "", line: t.line };
        }
        case "export": {
          this.i++;
          const q = this.peek().raw;
          while (!this.es(";") && !this.fin && !this.es("}")) this.i++;
          if (this.es("}")) while (!this.es(";") && !this.fin) this.i++;
          this.puntoYComa();
          return { k: "export", que: q, line: t.line };
        }
        case "async": {
          if (this.kw("function", 1)) {
            this.i++;
            return this.declFunc(true, t);
          }
          break;
        }
        default:
          break;
      }
    }
    if (t.k === "eof") {
      this.i++;
      return { k: "empty", line: t.line };
    }
    // Etiqueta: `nombre: sentencia`
    if (t.k === "name" && this.es(":", 1)) {
      this.i += 2;
      const body = this.sentencia();
      return { k: "label", name: t.raw, body, line: t.line };
    }
    if (this.es(";")) {
      this.i++;
      return { k: "empty", line: t.line };
    }
    const e = this.expresion();
    this.puntoYComa();
    return { k: "expr", e, line: t.line };
  }

  declaracion(): JStat {
    const t = this.come(this.peek().raw);
    const kind = t.raw as "var" | "let" | "const";
    const decls: Array<{ id: JPat; init: JExpr | null }> = [];
    for (;;) {
      const id = this.patron(true);
      let init: JExpr | null = null;
      if (this.es("=")) {
        this.i++;
        init = this.asignacion();
      }
      decls.push({ id, init });
      if (this.es(",")) {
        this.i++;
        continue;
      }
      break;
    }
    this.puntoYComa();
    return { k: "decl", kind, decls, line: t.line };
  }

  patron(decl: boolean): JPat {
    const t = this.peek();
    if (this.es("[")) {
      this.i++;
      const items: Array<JPat | null> = [];
      while (!this.es("]")) {
        if (this.fin) this.err("fin del archivo donde tocaba ']' (programa truncado)");
        if (this.es(",")) {
          this.i++;
          items.push(null);
          continue;
        }
        if (this.es("...")) {
          this.i++;
          items.push({ k: "rest", pat: this.patron(decl) });
        } else {
          items.push(this.patronElem(decl));
        }
        if (this.es(",")) this.i++;
      }
      this.i++;
      return { k: "arr", items };
    }
    if (this.es("{")) {
      this.i++;
      const props: Array<{ key: JExpr; computed: boolean; pat: JPat }> = [];
      while (!this.es("}")) {
        if (this.fin) this.err("fin del archivo donde tocaba '}' (programa truncado)");
        if (this.es("...")) {
          this.i++;
          props.push({ key: { k: "undef", line: t.line }, computed: false, pat: { k: "rest", pat: this.patron(decl) } });
          if (this.es(",")) this.i++;
          continue;
        }
        let clave: JExpr;
        let computed = false;
        if (this.es("[")) {
          this.i++;
          clave = this.objetoClave();
          this.come("]");
          computed = true;
        } else if (this.peek().k === "str") {
          clave = { k: "str", v: this.toks[this.i++].s!, line: t.line };
        } else if (this.peek().k === "num") {
          clave = { k: "num", v: this.toks[this.i++].n!, line: t.line };
        } else {
          const n = this.toks[this.i++];
          clave = { k: "str", v: n.raw, line: n.line };
        }
        let pat: JPat;
        if (this.es(":")) {
          this.i++;
          pat = this.patron(decl);
        } else {
          if (clave.k !== "str") this.err("clave computada sin patrón", t);
          pat = { k: "name", name: clave.v };
        }
        if (this.es("=")) {
          this.i++;
          pat = { k: "def", pat, def: this.asignacion() };
        }
        props.push({ key: clave, computed, pat });
        if (this.es(",")) this.i++;
      }
      this.i++;
      return { k: "obj", props };
    }
    const n = this.toks[this.i++];
    if (n.k !== "name" && n.k !== "keyword") this.err("nombre de variable esperado", n);
    return { k: "name", name: n.raw };
  }

  patronElem(decl: boolean): JPat {
    let p = this.patron(decl);
    if (this.es("=")) {
      this.i++;
      p = { k: "def", pat: p, def: this.asignacion() };
    }
    return p;
  }

  si(): JStat {
    const t = this.come("if");
    this.come("(");
    const c = this.expresion();
    this.come(")");
    const then = this.sentencia();
    let alt: JStat | null = null;
    if (this.kw("else")) {
      this.i++;
      alt = this.sentencia();
    }
    return { k: "if", c, then, alt, line: t.line };
  }

  mientras(): JStat {
    const t = this.come("while");
    this.come("(");
    const c = this.expresion();
    this.come(")");
    return { k: "while", c, body: this.sentencia(), line: t.line };
  }

  hasta(): JStat {
    const t = this.come("do");
    const body = this.sentencia();
    if (!this.kw("while")) this.err("se esperaba `while`", this.peek());
    this.i++;
    this.come("(");
    const c = this.expresion();
    this.come(")");
    this.viene(";");
    return { k: "dowhile", c, body, line: t.line };
  }

  para(): JStat {
    const t = this.come("for");
    let espera = false;
    if (this.kw("await")) {
      this.i++;
      espera = true;
    }
    this.come("(");
    // ¿for-in / for-of?
    let left: JStat | null = null;
    let derecho: JExpr | null = null;
    let tipo: "in" | "of" | null = null;
    if (this.kw("const") || this.kw("let") || this.kw("var")) {
      const ahorros = this.i;
      this.i++;
      try {
        const id = this.patron(false);
        if (this.kw("in") || this.kw("of")) {
          tipo = this.peek().raw as "in" | "of";
          this.i++;
          derecho = this.expresion();
          this.come(")");
          left = { k: "decl", kind: this.toks[ahorros].raw as "let", decls: [{ id, init: null }], line: t.line };
        } else {
          this.i = ahorros;
        }
      } catch {
        this.i = ahorros;
      }
    } else if (!this.es(";")) {
      const ahorros = this.i;
      const antes = this.sinIn;
      this.sinIn = true; // `for (a in b)`: aquí el `in` no es un operador
      let e: JExpr | null = null;
      try {
        e = this.asignacion();
      } catch {
        e = null;
      }
      if (e && (this.kw("in") || this.kw("of"))) {
        tipo = this.peek().raw as "in" | "of";
        this.i++;
        derecho = this.expresion();
        this.come(")");
        left = { k: "expr", e, line: t.line };
      } else {
        this.i = ahorros;
      }
      this.sinIn = antes;
    }
    if (tipo && derecho && left) {
      const body = this.sentencia();
      return tipo === "of"
        ? { k: "forof", left, right: derecho, body, await: espera, line: t.line }
        : { k: "forin", left, right: derecho, body, line: t.line };
    }
    let init: JStat | null = null;
    if (this.es(";")) {
      this.i++;
    } else {
      init = this.kw("const") || this.kw("let") || this.kw("var") ? this.declaracion() : { k: "expr", e: this.expresion(), line: t.line };
      if (init.k !== "decl") this.come(";");
    }
    const test = this.es(";") ? null : this.expresion();
    this.come(";");
    const update = this.es(")") ? null : this.expresion();
    this.come(")");
    const body = this.sentencia();
    return { k: "for", init, test, update, body, line: t.line };
  }

  /** Expresión de cabecera de bucle: sinambiguar `for (a of b)` de `for (x)`. */
  expresionNoLlave(): JExpr {
    return this.expresion();
  }

  intento(): JStat {
    const t = this.come("try");
    const block = this.bloque();
    let handler: { param: JPat | null; body: JStat } | null = null;
    let final: JStat | null = null;
    if (this.kw("catch")) {
      this.i++;
      let param: JPat | null = null;
      if (this.es("(")) {
        this.i++;
        param = this.es(")") ? null : this.patron(false);
        this.come(")");
      }
      handler = { param, body: this.bloque() };
    }
    if (this.kw("finally")) {
      this.i++;
      final = this.bloque();
    }
    if (!handler && !final) this.err("try sin catch ni finally", t);
    return { k: "try", block, handler, final, line: t.line };
  }

  conmutador(): JStat {
    const t = this.come("switch");
    this.come("(");
    const d = this.expresion();
    this.come(")");
    this.come("{");
    const cases: Array<{ test: JExpr | null; body: JStat[] }> = [];
    while (!this.es("}")) {
      if (this.fin) this.err("switch sin cerrar", t);
      let prueba: JExpr | null = null;
      if (this.kw("case")) {
        this.i++;
        prueba = this.expresionHasta([":"]);
      } else if (this.kw("default")) {
        this.i++;
      } else {
        this.err("se esperaba `case` o `default`", this.peek());
      }
      this.come(":");
      const body: JStat[] = [];
      while (!this.es("}") && !this.kw("case") && !this.kw("default")) {
        // Sin esta guarda el bucle no avanza nunca sobre un archivo truncado
        // (`switch (1) { case 2:`) y el parser se come el heap entero.
        if (this.fin) this.err("fin del archivo dentro de un `case` (programa truncado)");
        body.push(this.sentencia());
      }
      cases.push({ test: prueba, body });
    }
    this.i++;
    return { k: "switch", d, cases, line: t.line };
  }

  /** Expresión hasta un `:` que cierra el `case` (no los `?:` anidados). */
  expresionHasta(parada: string[]): JExpr {
    let prof = 0;
    const ini = this.i;
    for (;;) {
      const t = this.peek();
      if (t.k === "eof") this.err("expresión sin terminar", this.toks[ini]);
      if (t.k === "punct") {
        if ("([{".includes(t.raw)) prof++;
        else if (")]}".includes(t.raw)) {
          if (prof === 0 && t.raw === ")") break;
          prof--;
        } else if (prof === 0 && parada.includes(t.raw)) break;
      }
      this.i++;
    }
    const sub = this.toks.slice(ini, this.i);
    if (sub.length === 0) this.err("case sin expresión", t_peek(this.toks, ini));
    const p = new Parser([...sub, { k: "eof", raw: "", line: sub[0].line, col: 1, nl: false, sep: false, prevExpr: false }]);
    const e = p.expresion();
    if (!p.fin) p.err("resto inesperado", p.peek());
    return e;
  }

  declFunc(async: boolean, desde?: Tok): JStat {
    const t = this.come("function");
    const generator = this.es("*");
    if (generator) this.i++;
    const nombre = this.peek();
    if (nombre.k !== "name" && nombre.k !== "keyword") this.err("nombre de función esperado", nombre);
    this.i++;
    const fn = this.cuerpoFunc({ async, generator, method: false, nombre: nombre.raw }, desde ?? t);
    return { k: "fn", name: nombre.raw, fn, line: t.line };
  }

  declClase(): JStat {
    const t = this.come("class");
    const nombre = this.peek();
    if (nombre.k !== "name") this.err("nombre de clase esperado", nombre);
    this.i++;
    const cls = this.cuerpoClase(nombre.raw);
    cls.src = this.fuenteDeClase(t);
    return { k: "class", name: nombre.raw, cls, line: t.line };
  }

  /** Texto fuente de la clase, desde `class` hasta su `}` inclusive. */
  private fuenteDeClase(t: Tok): string | undefined {
    if (this.fuente === null || t.ini === undefined) return undefined;
    const fin = this.toks[this.i - 1].fin;
    return fin === undefined ? undefined : this.fuente.slice(t.ini, fin);
  }

  cuerpoClase(nombre: string | null): JClass {
    let superClase: JExpr | null = null;
    if (this.kw("extends")) {
      this.i++;
      superClase = this.unaria(true);
    }
    this.come("{");
    const members: JClsMember[] = [];
    while (!this.es("}")) {
      if (this.fin) this.err("clase sin cerrar");
      if (this.es(";")) {
        this.i++;
        continue;
      }
      const t = this.peek();
      let estatico = false;
      if (this.kw("static") && !this.es("(", 1) && !this.es("=", 1) && !this.es(";", 1)) {
        // `static x = 1` y `static m() {}` se distinguen por la palabra clave.
        if (!this.kw("static", 1) && !(this.peek(1).k === "punct" && this.peek(1).raw === "*") && this.peek(1).raw !== "prototype") {
          this.i++;
          estatico = true;
        }
      }
      const tIni = this.peek();
      if (this.es("*")) this.i++;
      const { clave, computada } = this.claveDeMiembro();
      const nombreClave = clave.k === "str" ? clave.v : clave.k === "num" ? String(clave.v) : null;
      if (this.es("(")) {
        const fn = this.cuerpoFunc({ async: false, generator: false, method: true, nombre: nombreClave }, tIni);
        const kind = estatico ? "staticMethod" : nombreClave === "constructor" ? "ctor" : "method";
        members.push({ kind: kind as JClsMember["kind"], key: clave, computed: computada, fn, static: estatico, line: t.line });
      } else if (this.es("=")) {
        this.i++;
        const v = this.asignacion();
        this.viene(";");
        members.push({ kind: estatico ? "staticField" : "field", key: clave, computed: computada, value: v, static: estatico, line: t.line });
      } else {
        this.viene(";");
        members.push({ kind: estatico ? "staticField" : "field", key: clave, computed: computada, value: null, static: estatico, line: t.line });
      }
    }
    this.i++;
    return { name: nombre, superClass: superClase, members };
  }

  claveDeMiembro(): { clave: JExpr; computada: boolean } {
    const t = this.peek();
    if (this.es("[")) {
      this.i++;
      const e = this.objetoClave();
      this.come("]");
      return { clave: e, computada: true };
    }
    if (t.k === "str") {
      this.i++;
      return { clave: { k: "str", v: t.s!, line: t.line }, computada: false };
    }
    if (t.k === "num") {
      this.i++;
      return { clave: { k: "num", v: t.n!, line: t.line }, computada: false };
    }
    if (t.k === "keyword" && (t.raw === "get" || t.raw === "set") && (this.es("(", 1) || this.peek(1).k === "str" || this.peek(1).k === "num")) {
      this.i++;
      return { clave: { k: "str", v: t.raw, line: t.line }, computada: false };
    }
    this.i++;
    if (t.k !== "name" && t.k !== "keyword") this.err("clave de miembro esperada", t);
    return { clave: { k: "str", v: t.raw, line: t.line }, computada: false };
  }

  cuerpoFunc(op: { async: boolean; generator: boolean; method: boolean; nombre: string | null }, desde?: Tok): JFn {
    const ini = desde?.ini ?? this.peek().ini;
    this.come("(");
    const params: JPat[] = [];
    while (!this.es(")")) {
      if (this.fin) this.err("fin del archivo donde tocaba ')' (programa truncado)");
      if (this.es("...")) {
        this.i++;
        params.push({ k: "rest", pat: this.patron(false) });
      } else {
        params.push(this.patronElem(false));
      }
      if (this.es(",")) this.i++;
    }
    this.i++;
    const t = this.peek();
    let body: JStat[] | JExpr;
    if (this.es("{")) {
      const b = this.bloque();
      body = b.body;
    } else {
      body = this.asignacion();
    }
    const fn: JFn = {
      k: "fn", arrow: false, name: op.nombre, params, body, line: t.line,
      async: op.async, generator: op.generator, method: op.method,
      usaThis: false, usaArguments: false,
      src: ini !== undefined && this.fuente !== null ? this.fuente.slice(ini, this.toks[this.i - 1].fin) : undefined,
    };
    this.apunta(fn, t);
    return fn;
  }

  /** Rellena `usaThis`/`usaArguments` explorando el cuerpo (sin mutar nada más). */
  apunta(fn: JFn, _t: Tok): void {
    const visitas = new Set<unknown>();
    const ir = (n: unknown): void => {
      if (!n || typeof n !== "object" || visitas.has(n)) return;
      visitas.add(n);
      const o = n as Record<string, unknown>;
      if (o.k === "this") fn.usaThis = true;
      if (o.k === "name" && o.name === "arguments") fn.usaArguments = true;
      if (o.k === "fn") {
        // Un `this` de una función anidada normal NO es el de fuera.
        const sub = o as unknown as JFn;
        const t2 = sub.usaThis;
        sub.usaThis = false;
        ir(sub.body);
        fn.usaThis = fn.usaThis || (sub.arrow ? sub.usaThis : false);
        fn.usaArguments = fn.usaArguments || sub.usaArguments;
        if (!sub.arrow) sub.usaThis = t2 || sub.usaThis;
        return;
      }
      for (const v of Object.keys(o)) {
        if (v === "k") continue;
        ir(o[v]);
      }
    };
    ir(fn.body);
    for (const p of fn.params) ir(p);
  }

  // -------------------------------------------------------- expresiones

  expresion(): JExpr {
    const ini = this.i;
    const primera = this.asignacion();
    if (!this.es(",")) return primera;
    const items = [primera];
    while (this.es(",")) {
      this.i++;
      items.push(this.asignacion());
    }
    if (this.i === ini) this.err("expresión vacía", this.peek());
    // `primera.line` es un JExpr, y todos los `JExpr` llevan `line`, pero el
    // tipo lo declara opcional en alguna rama; el parser siempre lo rellena.
    return { k: "seq", items, line: primera.line ?? 0 };
  }

  asignacion(): JExpr {
    // Flecha: `(a, b) => ...` o `a => ...`
    const flecha = this.intentaFlecha();
    if (flecha) return flecha;
    const izq = this.binaria(0);
    // `a < b ? x : y` es `(a < b) ? x : y`: el condicional va aquí, en el
    // nivel de asignación, y no dentro de binaria (si no, el `2` de
    // `n < 2 ? n : f()` se queda con el condicional entero por delante).
    if (this.es("?")) {
      const t = this.peek();
      this.i++;
      const a = this.asignacion();
      this.come(":");
      const b = this.asignacion();
      return { k: "cond", c: izq, a, b, line: t.line };
    }
    const t = this.peek();
    if (t.k === "punct" && ASSIGN.has(t.raw)) {
      this.i++;
      const valor = this.asignacion();
      const objetivo = this.desNU(izq);
      return { k: "assign", op: t.raw, target: objetivo, value: valor, line: t.line };
    }
    return izq;
  }

  desNU(e: JExpr): JExpr {
    return e.k === "paren" ? this.desNU(e.e) : e;
  }

  /** Detecta y parsea una función flecha, si es que esto es una. */
  intentaFlecha(): JExpr | null {
    const t = this.peek();
    // `a => ...` (un solo nombre, sin palabra clave reservada)
    if ((t.k === "name" || (t.k === "keyword" && ["async", "of", "in", "let", "static", "get", "set", "yield"].includes(t.raw))) && this.es("=>", 1)) {
      const nombre = t.raw;
      this.i += 2;
      return this.flechaCuerpo([{ k: "name", name: nombre }], false, t);
    }
    if (this.kw("async") && this.peek(1).k === "name" && !this.peek(1).nl && this.es("=>", 2) && !this.peek(2).nl) {
      const nombre = this.peek(1).raw;
      this.i += 3;
      return this.flechaCuerpo([{ k: "name", name: nombre }], true, t);
    }
    if (this.kw("async") && this.es("(", 1) && !this.peek(1).nl) {
      // `async (a) => b`: hay que mirar más allá del paréntesis.
      let prof = 0;
      let j = this.i + 1;
      for (; j < this.toks.length; j++) {
        const x = this.toks[j];
        if (x.k === "punct" && x.raw === "(") prof++;
        else if (x.k === "punct" && x.raw === ")") {
          prof--;
          if (prof === 0) break;
        }
      }
      if (j + 1 < this.toks.length && this.toks[j + 1].raw === "=>" && !this.toks[j + 1].nl) {
        this.i++;
        const params = this.listaParams();
        this.i++;
        return this.flechaCuerpo(params, true, t);
      }
    }
    if (this.es("(")) {
      // Prueba: buscar el `)` y ver si sigue `=>`.
      let prof = 0;
      let j = this.i;
      for (; j < this.toks.length; j++) {
        const x = this.toks[j];
        if (x.k === "punct") {
          if (x.raw === "(") prof++;
          else if (x.raw === ")") {
            prof--;
            if (prof === 0) break;
          } else if (x.raw === "=>") break;
        }
      }
      if (j < this.toks.length && this.toks[j].raw === ")" && this.toks[j + 1] && this.toks[j + 1].raw === "=>" && !this.toks[j].nl) {
        const cab = this.toks.slice(this.i, j + 1);
        const pp = new Parser([...cab, { k: "eof", raw: "", line: t.line, col: 1, nl: false, sep: false, prevExpr: false }]);
        const params = pp.listaParams();
        this.i = j + 2;
        return this.flechaCuerpo(params, false, t);
      }
    }
    return null;
  }

  flechaCuerpo(params: JPat[], asinc: boolean, t: Tok): JExpr {
    let body: JStat[] | JExpr;
    if (this.es("{")) {
      const b = this.bloque();
      body = b.body;
    } else {
      body = this.asignacion();
    }
    const fn: JFn = {
      k: "fn", arrow: true, name: null, params, body, line: t.line, async: asinc, generator: false,
      method: false, usaThis: false, usaArguments: false,
      src: this.fuente !== null && t.ini !== undefined ? this.fuente.slice(t.ini, this.toks[this.i - 1].fin) : undefined,
    };
    this.apunta(fn, t);
    return fn;
  }

  listaParams(): JPat[] {
    this.come("(");
    const params: JPat[] = [];
    while (!this.es(")")) {
      if (this.fin) this.err("fin del archivo donde tocaba ')' (programa truncado)");
      if (this.es("...")) {
        this.i++;
        params.push({ k: "rest", pat: this.patron(false) });
      } else {
        params.push(this.patronElem(false));
      }
      if (this.es(",")) this.i++;
    }
    this.i++;
    return params;
  }

  binaria(min: number): JExpr {
    let izq = this.unaria();
    for (;;) {
      const t = this.peek();
      let op: string | null = null;
      let prec = 0;
      if (t.k === "punct" && BINPRE[t.raw] !== undefined) {
        op = t.raw;
        prec = BINPRE[t.raw];
      } else if (t.k === "keyword" && (t.raw === "in" || t.raw === "instanceof")) {
        if (t.raw === "in" && this.sinIn) break;
        op = t.raw;
        prec = BINPRE[t.raw];
      } else if (t.k === "punct" && (t.raw === "&&" || t.raw === "||" || t.raw === "??")) {
        op = t.raw;
        prec = BINPRE[t.raw];
      } else if (t.k === "punct" && t.raw === "**") {
        // `**` es right-associative y liga más que los unarios (12 en `PRE_EXP`;
        // los binarios llegan a 11). La precedencia se lee de `PRE_EXP`, no de
        // `BINPRE`: la rama antigua preguntaba por un `BINPRE["**"]` que no
        // existía, así que con `min` alto (`a ** b * c`) el `prec >= min`
        // fallaba y la potencia se quedaba fuera del árbol.
        op = "**";
        prec = PRE_EXP;
        if (prec < min) break;
        this.i++;
        const der = this.binaria(prec);
        izq = { k: "bin", op: "**", l: izq, r: der, line: t.line };
        continue;
      }
      if (!op || prec < min) break;
      this.i++;
      const der = this.binaria(prec + 1);
      if (op === "&&" || op === "||" || op === "??") {
        izq = { k: "logic", op, l: izq, r: der, line: t.line };
      } else {
        izq = { k: "bin", op, l: izq, r: der, line: t.line };
      }
    }
    return izq;
  }

  unaria(esSuper = false): JExpr {
    const t = this.peek();
    if (t.k === "punct" && ["!", "~", "-", "+", "++", "--"].includes(t.raw)) {
      this.i++;
      const e = this.unaria();
      if (t.raw === "++" || t.raw === "--") return { k: "upd", op: t.raw, e: this.desNU(e), pre: true, line: t.line };
      return { k: "un", op: t.raw, e, line: t.line };
    }
    if (t.k === "keyword" && (t.raw === "typeof" || t.raw === "delete" || t.raw === "void" || t.raw === "await")) {
      this.i++;
      const e = this.unaria();
      if (t.raw === "await") return { k: "seqTag", e, tag: "await", line: t.line };
      return { k: "un", op: t.raw, e, line: t.line };
    }
    if (t.raw === "new" && t.k === "keyword") {
      this.i++;
      if (this.kw("target")) {
        this.i++;
        return { k: "seqTag", e: { k: "name", name: "new.target", line: t.line }, tag: "newtarget", line: t.line };
      }
      // `new a.b(c)` es `new (a.b)(c)`: aquí los paréntesis son los argumentos
      // del constructor, no una llamada, así que el encadenado para en `.`/`[]`.
      const objetivo = this.miembros(this.primary(), false, true);
      const conParentesis = this.es("(");
      const args = conParentesis ? this.listaArgs() : [];
      let nuevo: JExpr = { k: "new", callee: objetivo, args, line: t.line };
      // Con paréntesis, `new C(1).m` es `(new C(1)).m` y la cadena postfix
      // sigue; sin ellos (`new C.m`) `new` se come toda la cadena.
      if (conParentesis) nuevo = this.miembros(nuevo, false);
      void esSuper;
      return nuevo;
    }
    return this.postfix();
  }

  unariaPrimaria(esNuevo: boolean): JExpr {
    void esNuevo;
    return this.primary();
  }

  postfix(): JExpr {
    let e = this.miembros(this.primary(), false);
    const t = this.peek();
    if ((t.raw === "++" || t.raw === "--") && !t.nl) {
      this.i++;
      return { k: "upd", op: t.raw, e: this.desNU(e), pre: false, line: t.line };
    }
    return e;
  }

  listaArgs(): JArg[] {
    this.come("(");
    const args: JArg[] = [];
    while (!this.es(")")) {
      if (this.fin) this.err("fin del archivo donde tocaba ')' (programa truncado)");
      if (this.es("...")) {
        this.i++;
        args.push({ spread: true, e: this.asignacion() });
      } else {
        args.push({ spread: false, e: this.asignacion() });
      }
      if (this.es(",")) this.i++;
    }
    this.i++;
    return args;
  }

  /** Encadenado de acceso, llamadas y `?.`. */
  miembros(base: JExpr, permitirSinParentesis: boolean, sinLlamadas = false): JExpr {
    let actual = base;
    for (;;) {
      const t = this.peek();
      if (t.k === "punct" && t.raw === ".") {
        this.i++;
        const p = this.toks[this.i++];
        if (p.k !== "name" && p.k !== "keyword") this.err("nombre de propiedad esperado", p);
        actual = { k: "member", obj: actual, prop: { k: "str", v: p.raw, line: p.line }, computed: false, optional: false, line: t.line };
        continue;
      }
      if (t.k === "punct" && t.raw === "?.") {
        this.i++;
        if (this.es("(")) {
          actual = { k: "call", callee: actual, args: this.listaArgs(), optional: true, line: t.line };
          continue;
        }
        if (this.es("[")) {
          this.i++;
          const p = this.expresion();
          this.come("]");
          actual = { k: "member", obj: actual, prop: p, computed: true, optional: true, line: t.line };
          continue;
        }
        const p = this.toks[this.i++];
        actual = { k: "member", obj: actual, prop: { k: "str", v: p.raw, line: p.line }, computed: false, optional: true, line: t.line };
        continue;
      }
      if (t.k === "punct" && t.raw === "[") {
        this.i++;
        const p = this.expresion();
        this.come("]");
        actual = { k: "member", obj: actual, prop: p, computed: true, optional: false, line: t.line };
        continue;
      }
      if (t.k === "punct" && t.raw === "(" && !permitirSinParentesis) {
        if (sinLlamadas) break;
        actual = { k: "call", callee: actual, args: this.listaArgs(), optional: false, line: t.line };
        continue;
      }
      if (t.k === "punct" && t.raw === "(" && permitirSinParentesis) {
        actual = { k: "call", callee: actual, args: this.listaArgs(), optional: false, line: t.line };
        permitirSinParentesis = false;
        continue;
      }
      if (t.k === "tmpl") {
        // Plantilla etiquetada: no se traduce.
        this.i++;
        actual = { k: "seqTag", e: actual, tag: "tagged" as string, line: t.line };
        continue;
      }
      break;
    }
    return actual;
  }

  primary(): JExpr {
    const t = this.peek();
    if (t.k === "num") {
      this.i++;
      return { k: "num", v: t.n!, line: t.line };
    }
    if (t.k === "bigint") {
      this.i++;
      return { k: "bigint", v: t.s ?? t.raw.replace(/n$/, ""), line: t.line };
    }
    if (t.k === "str") {
      this.i++;
      return { k: "str", v: t.s!, raw:t.raw, line: t.line };
    }
    if (t.k === "tmpl") {
      this.i++;
      return this.plantillaExpr(t);
    }
    if (t.k === "regex") {
      this.i++;
      return { k: "regex", src: t.raw.slice(1, t.raw.lastIndexOf("/")), flags: t.flags ?? "", line: t.line };
    }
    if (t.k === "keyword") {
      switch (t.raw) {
        case "yield": {
          this.i++;
          if (this.es(";") || this.es("}") || this.peek().nl || this.fin) {
            return { k: "seqTag", e: { k: "undef", line: t.line }, tag: "yield0", line: t.line };
          }
          return { k: "seqTag", e: this.asignacion(), tag: "yield", line: t.line };
        }
        case "true":
          this.i++;
          return { k: "bool", v: true, line: t.line };
        case "false":
          this.i++;
          return { k: "bool", v: false, line: t.line };
        case "null":
          this.i++;
          return { k: "null", line: t.line };
        case "this":
          this.i++;
          return { k: "this", line: t.line };
        case "super": {
          this.i++;
          if (this.es("(")) {
            return { k: "seqTag", e: { k: "call", callee: { k: "super", line: t.line }, args: this.listaArgs(), optional: false, line: t.line }, tag: "supercall", line: t.line };
          }
          return { k: "super", line: t.line };
        }
        case "function": {
          this.i++;
          const generator = this.es("*");
          if (generator) this.i++;
          let nombre: string | null = null;
          if (this.peek().k === "name") nombre = this.toks[this.i++].raw;
          return this.cuerpoFunc({ async: false, generator, method: false, nombre }, t);
        }
        case "class": {
          this.i++;
          let nombre: string | null = null;
          if (this.peek().k === "name") nombre = this.toks[this.i++].raw;
          const cls = this.cuerpoClase(nombre);
          cls.src = this.fuenteDeClase(t);
          return { k: "class", cls, line: t.line };
        }
        case "async": {
          if (this.kw("function", 1)) {
            this.i++;
            this.i++;
            const generator = this.es("*");
            if (generator) this.i++;
            let nombre: string | null = null;
            if (this.peek().k === "name") nombre = this.toks[this.i++].raw;
            const fn = this.cuerpoFunc({ async: true, generator, method: false, nombre }, t);
            return fn;
          }
          break;
        }
        case "new":
          break;
        default:
          break;
      }
    }
    if (t.k === "name") {
      this.i++;
      if (t.raw === "undefined") return { k: "undef", line: t.line };
      return { k: "name", name: t.raw, line: t.line };
    }
    if (t.k === "punct") {
      if (t.raw === "(") {
        this.i++;
        const e = this.expresion();
        this.come(")");
        return { k: "paren", e, line: t.line };
      }
      if (t.raw === "[") {
        this.i++;
        const items: JArg[] = [];
        while (!this.es("]")) {
          if (this.fin) this.err("fin del archivo donde tocaba ']' (programa truncado)");
          if (this.es(",")) {
            this.i++;
            // Hoyo de verdad (`[1,,3].length` es 3): se apunta como ranura sin
            // valor, no se ignora, o el arreglo sale más corto y `join`/`map`
            // dan otra cosa. La coma final (`[1,2,]`) no llega aquí.
            items.push({ spread: false, hueco: true, e: { k: "undef", line: this.peek().line } });
            continue;
          }
          if (this.es("...")) {
            this.i++;
            items.push({ spread: true, e: this.asignacion() });
          } else {
            items.push({ spread: false, e: this.asignacion() });
          }
          if (this.es(",")) this.i++;
        }
        this.i++;
        return { k: "arr", items, line: t.line };
      }
      if (t.raw === "{") {
        return this.literalObjeto();
      }
    }
    if ((t.k as string) !== "eof" && ["of", "in", "let", "static", "yield", "get", "set", "default"].includes(t.raw)) {
      this.i++;
      return { k: "name", name: t.raw, line: t.line };
    }
    this.err(`no sé empezar una expresión con ${JSON.stringify(t.raw)}`, t);
  }

  plantillaExpr(t: Tok): JExpr {
    const partes: Array<{ s: string } | { e: JExpr }> = [];
    for (const p of t.parts ?? []) {
      if (p.t === "str") {
        partes.push({ s: p.s });
        continue;
      }
      const sub = new Parser([...p.toks, { k: "eof", raw: "", line: t.line, col: 1, nl: false, sep: false, prevExpr: false }]);
      partes.push({ e: sub.expresion() });
    }
    return { k: "tmpl", parts: partes, line: t.line };
  }

  objetoClave(): JExpr {
    return this.asignacion();
  }

  literalObjeto(): JExpr {
    const t = this.come("{");
    const props: Array<
      | { kind: "prop"; key: JExpr; computed: boolean; value: JExpr; shorthand: boolean }
      | { kind: "fn"; key: JExpr; computed: boolean; fn: JFn; modo: "get" | "set" | "method" }
    > = [];
    while (!this.es("}")) {
      if (this.fin) this.err("objeto sin cerrar", t);
      if (this.es("...")) {
        this.i++;
        props.push({
          kind: "prop",
          key: { k: "undef", line: t.line },
          computed: false,
          value: { k: "spread", e: this.asignacion(), line: t.line },
          shorthand: false,
        });
        if (this.es(",")) this.i++;
        continue;
      }
      const tIni = this.peek();
      let modo: "get" | "set" | "method" = "method";
      if ((this.kw("get") || this.kw("set")) && !this.es(":", 1) && !this.es(",", 1) && !this.es("}", 1) && !this.es("(", 1)) {
        modo = this.peek().raw as "get";
        this.i++;
      }
      const generator = this.es("*");
      if (generator) this.i++;
      const { clave, computada } = this.claveDeMiembro();
      const nombre = clave.k === "str" ? clave.v : clave.k === "num" ? String(clave.v) : null;
      if (this.es("(")) {
        const fn = this.cuerpoFunc({ async: false, generator, method: true, nombre }, tIni);
        props.push({ kind: "fn", key: clave, computed: computada, fn, modo });
        if (this.es(",")) this.i++;
        continue;
      }
      if (this.es(":")) {
        this.i++;
        const v = this.asignacion();
        props.push({ kind: "prop", key: clave, computed: computada, value: v, shorthand: false });
        if (this.es(",")) this.i++;
        continue;
      }
      // Atajo `{ a, b }`
      if (clave.k !== "str") this.err("atajo sin nombre", this.peek());
      props.push({
        kind: "prop",
        key: clave,
        computed: false,
        value: { k: "name", name: clave.v, line: clave.line },
        shorthand: true,
      });
      if (this.es("=")) this.err("valor por defecto en objeto literal", this.peek());
      if (this.es(",")) this.i++;
    }
    this.i++;
    return { k: "obj", props, line: t.line };
  }
}

function t_peek(toks: Tok[], i: number): Tok {
  return toks[Math.min(i, toks.length - 1)];
}

export function parseJs(src: string): JProgram {
  const p = new Parser(tokenizeJs(src));
  p.fuente = src;
  const prog = p.programa();
  if (!p.fin) p.err("fin de archivo esperado", p.peek());
  return prog;
}

