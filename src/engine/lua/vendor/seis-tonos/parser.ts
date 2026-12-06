/**
 * Analizador sintáctico de Lua 5.4.
 *
 * Cubre la gramática completa: goto/etiquetas, atributos de variables
 * (<const>, <close>), literales largos, operadores bit a bit, llamadas de
 * método, funciones anónimas y varargs.
 */

import { LuaError, type Token, tokenize } from "./lexer.ts";

export type UnOp = "not" | "-" | "#" | "~";
export type BinOp =
  | "+" | "-" | "*" | "/" | "//" | "%" | "^" | ".."
  | "==" | "~=" | "<" | "<=" | ">" | ">="
  | "and" | "or" | "&" | "|" | "~" | "<<" | ">>";

export interface ExprTableField {
  key: Expr | null;
  value: Expr;
}

export interface ExprFunc {
  k: "func";
  params: string[];
  vararg: boolean;
  body: Stat[];
}

export type Expr =
  | { k: "nil" }
  | { k: "true" }
  | { k: "false" }
  | { k: "number"; v: number | bigint }
  | { k: "string"; v: string }
  | { k: "vararg" }
  | { k: "var"; name: string }
  | { k: "index"; obj: Expr; key: Expr }
  | { k: "call"; fn: Expr; args: Expr[] }
  | { k: "method"; obj: Expr; name: string; args: Expr[] }
  | { k: "un"; op: UnOp; e: Expr }
  | { k: "bin"; op: BinOp; l: Expr; r: Expr }
  | { k: "and"; l: Expr; r: Expr }
  | { k: "or"; l: Expr; r: Expr }
  | { k: "table"; items: ExprTableField[] }
  | { k: "paren"; e: Expr }
  | ExprFunc;

export type Stat =
  | { k: "local"; names: string[]; attribs: string[]; exprs: Expr[]; line: number }
  | { k: "assign"; targets: Expr[]; exprs: Expr[]; line: number }
  | { k: "call"; e: Expr; line: number }
  | { k: "do"; body: Stat[] }
  | { k: "while"; cond: Expr; body: Stat[] }
  | { k: "repeat"; body: Stat[]; cond: Expr }
  | { k: "if"; branches: { cond: Expr; body: Stat[] }[]; orelse: Stat[] | null }
  | { k: "fornum"; name: string; from: Expr; to: Expr; step: Expr | null; body: Stat[]; line: number }
  | { k: "forin"; names: string[]; exprs: Expr[]; body: Stat[]; line: number }
  | { k: "funcdecl"; target: Expr; func: ExprFunc; isMethod: boolean; line: number }
  | { k: "return"; exprs: Expr[]; line: number }
  | { k: "break"; line: number }
  | { k: "goto"; label: string; line: number }
  | { k: "label"; name: string; line: number }

const BINPREC: Record<string, [number, number]> = {
  "or": [1, 1],
  "and": [2, 2],
  "<": [3, 3], ">": [3, 3], "<=": [3, 3], ">=": [3, 3], "~=": [3, 3], "==": [3, 3],
  "|": [4, 4],
  "~": [5, 5],
  "&": [6, 6],
  "<<": [7, 7], ">>": [7, 7],
  "..": [9, 8], // asociativa a la derecha
  "+": [10, 10], "-": [10, 10],
  "*": [11, 11], "/": [11, 11], "//": [11, 11], "%": [11, 11],
  "^": [14, 13], // asociativa a la derecha
};

const UNARY_PREC = 12;

export class Parser {
  private tokens: Token[];
  private pos = 0;

  constructor(src: string) {
    this.tokens = tokenize(src);
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private next(): Token {
    return this.tokens[this.pos++];
  }

  private check(text: string): boolean {
    const t = this.peek();
    return (t.kind === "op" || t.kind === "keyword") && t.text === text;
  }

  private accept(text: string): boolean {
    if (this.check(text)) {
      this.pos++;
      return true;
    }
    return false;
  }

  private expect(text: string): Token {
    const t = this.peek();
    if ((t.kind === "op" || t.kind === "keyword") && t.text === text) {
      this.pos++;
      return t;
    }
    throw new LuaError(
      `'${text}' expected near '${t.text === "<eof>" ? "<eof>" : t.text}'`,
      t.line,
    );
  }

  private expectName(): Token {
    const t = this.peek();
    if (t.kind !== "name") {
      throw new LuaError(`<name> expected near '${t.text}'`, t.line);
    }
    this.pos++;
    return t;
  }

  private isBlockEnd(): boolean {
    const t = this.peek();
    if (t.kind === "eof") return true;
    if (t.kind === "keyword") {
      return t.text === "end" || t.text === "else" || t.text === "elseif" || t.text === "until";
    }
    return false;
  }

  /** Parsea un chunk completo y devuelve sus sentencias. */
  parseChunk(): Stat[] {
    const body = this.parseBlock();
    if (this.peek().kind !== "eof") {
      const t = this.peek();
      throw new LuaError(`'<eof>' expected near '${t.text}'`, t.line);
    }
    return body;
  }

  private parseBlock(): Stat[] {
    const stats: Stat[] = [];
    for (;;) {
      if (this.isBlockEnd()) return stats;
      if (this.check("return")) {
        stats.push(this.parseReturn());
        return stats;
      }
      const stat = this.parseStatement();
      if (stat) stats.push(stat);
    }
  }

  private parseReturn(): Stat {
    const line = this.expect("return").line;
    const exprs: Expr[] = [];
    if (!this.isBlockEnd() && !this.check(";")) {
      exprs.push(...this.parseExprList());
    }
    this.accept(";");
    return { k: "return", exprs, line };
  }

  private parseStatement(): Stat | null {
    const t = this.peek();
    if (t.kind === "op" && t.text === ";") {
      this.pos++;
      return null;
    }
    if (t.kind === "op" && t.text === "::") {
      this.pos++;
      const name = this.expectName().text;
      this.expect("::");
      return { k: "label", name, line: t.line };
    }
    if (t.kind === "keyword") {
      switch (t.text) {
        case "break":
          this.pos++;
          return { k: "break", line: t.line };
        case "goto": {
          this.pos++;
          const name = this.expectName().text;
          return { k: "goto", label: name, line: t.line };
        }
        case "do": {
          this.pos++;
          const body = this.parseBlock();
          this.expect("end");
          return { k: "do", body };
        }
        case "while": {
          this.pos++;
          const cond = this.parseExpr();
          this.expect("do");
          const body = this.parseBlock();
          this.expect("end");
          return { k: "while", cond, body };
        }
        case "repeat": {
          this.pos++;
          const body = this.parseBlock();
          this.expect("until");
          const cond = this.parseExpr();
          return { k: "repeat", body, cond };
        }
        case "if": {
          this.pos++;
          const branches: { cond: Expr; body: Stat[] }[] = [];
          let cond = this.parseExpr();
          this.expect("then");
          branches.push({ cond, body: this.parseBlock() });
          let orelse: Stat[] | null = null;
          for (;;) {
            if (this.accept("elseif")) {
              cond = this.parseExpr();
              this.expect("then");
              branches.push({ cond, body: this.parseBlock() });
              continue;
            }
            if (this.accept("else")) {
              orelse = this.parseBlock();
            }
            break;
          }
          this.expect("end");
          return { k: "if", branches, orelse };
        }
        case "for": {
          this.pos++;
          const first = this.expectName().text;
          if (this.accept("=")) {
            const from = this.parseExpr();
            this.expect(",");
            const to = this.parseExpr();
            const step = this.accept(",") ? this.parseExpr() : null;
            this.expect("do");
            const body = this.parseBlock();
            this.expect("end");
            return { k: "fornum", name: first, from, to, step, body, line: t.line };
          }
          const names = [first];
          while (this.accept(",")) names.push(this.expectName().text);
          this.expect("in");
          const exprs = this.parseExprList();
          this.expect("do");
          const body = this.parseBlock();
          this.expect("end");
          return { k: "forin", names, exprs, body, line: t.line };
        }
        case "function": {
          this.pos++;
          // nombre[.nombre]*[:nombre]
          const nameTok = this.expectName();
          let target: Expr = { k: "var", name: nameTok.text };
          let isMethod = false;
          while (this.accept(".")) {
            const field = this.expectName();
            target = { k: "index", obj: target, key: { k: "string", v: field.text } };
          }
          if (this.accept(":")) {
            const field = this.expectName();
            target = { k: "index", obj: target, key: { k: "string", v: field.text } };
            isMethod = true;
          }
          const func = this.parseFunctionBody(isMethod ? "self" : null);
          return { k: "funcdecl", target, func, isMethod, line: t.line };
        }
        case "local": {
          this.pos++;
          if (this.accept("function")) {
            const name = this.expectName().text;
            const func = this.parseFunctionBody(null);
            return {
              k: "local",
              names: [name],
              attribs: [""],
              exprs: [func],
              line: t.line,
            };
          }
          const names: string[] = [];
          const attribs: string[] = [];
          do {
            names.push(this.expectName().text);
            let attrib = "";
            if (this.accept("<")) {
              attrib = this.expectName().text;
              this.expect(">");
              if (attrib !== "const" && attrib !== "close") {
                throw new LuaError(`unknown attribute '${attrib}'`, t.line);
              }
            }
            attribs.push(attrib);
          } while (this.accept(","));
          const exprs = this.accept("=") ? this.parseExprList() : [];
          return { k: "local", names, attribs, exprs, line: t.line };
        }
      }
    }

    // Expresión: llamada o asignación.
    const line = t.line;
    const first = this.parseSuffixedExpr();
    if (this.check("=") || this.check(",")) {
      const targets: Expr[] = [first];
      while (this.accept(",")) targets.push(this.parseSuffixedExpr());
      this.expect("=");
      const exprs = this.parseExprList();
      for (const target of targets) {
        if (target.k !== "var" && target.k !== "index") {
          throw new LuaError("syntax error: cannot assign to this expression", line);
        }
      }
      return { k: "assign", targets, exprs, line };
    }
    if (first.k !== "call" && first.k !== "method") {
      throw new LuaError("syntax error: unexpected expression as statement", line);
    }
    return { k: "call", e: first, line };
  }

  private parseFunctionBody(selfParam: string | null): ExprFunc {
    this.expect("(");
    const params: string[] = [];
    let vararg = false;
    if (selfParam) params.push(selfParam);
    if (!this.check(")")) {
      do {
        if (this.check("...")) {
          this.pos++;
          vararg = true;
          break;
        }
        params.push(this.expectName().text);
      } while (this.accept(","));
    }
    this.expect(")");
    const body = this.parseBlock();
    this.expect("end");
    return { k: "func", params, vararg, body };
  }

  private parseExprList(): Expr[] {
    const exprs = [this.parseExpr()];
    while (this.accept(",")) exprs.push(this.parseExpr());
    return exprs;
  }

  parseExpr(limit = 0): Expr {
    let left: Expr;
    const t = this.peek();
    if (
      (t.kind === "op" && (t.text === "-" || t.text === "#" || t.text === "~")) ||
      (t.kind === "keyword" && t.text === "not")
    ) {
      this.pos++;
      const operand = this.parseExpr(UNARY_PREC);
      left = { k: "un", op: t.text as UnOp, e: operand };
    } else {
      left = this.parseSimpleExpr();
    }

    for (;;) {
      const opTok = this.peek();
      const opText = opTok.text;
      const isOp = opTok.kind === "op" ||
        (opTok.kind === "keyword" && (opText === "and" || opText === "or"));
      if (!isOp) break;
      const prec = BINPREC[opText];
      if (!prec || prec[0] <= limit) break;
      this.pos++;
      const right = this.parseExpr(prec[1]);
      if (opText === "and") left = { k: "and", l: left, r: right };
      else if (opText === "or") left = { k: "or", l: left, r: right };
      else left = { k: "bin", op: opText as BinOp, l: left, r: right };
    }
    return left;
  }

  private parseSimpleExpr(): Expr {
    const t = this.peek();
    switch (t.kind) {
      case "number":
        this.pos++;
        return { k: "number", v: t.num! };
      case "string":
        this.pos++;
        return { k: "string", v: t.str! };
      case "keyword":
        switch (t.text) {
          case "nil":
            this.pos++;
            return { k: "nil" };
          case "true":
            this.pos++;
            return { k: "true" };
          case "false":
            this.pos++;
            return { k: "false" };
          case "function": {
            this.pos++;
            return this.parseFunctionBody(null);
          }
        }
        break;
      case "op":
        switch (t.text) {
          case "...":
            this.pos++;
            return { k: "vararg" };
          case "{":
            return this.parseTable();
        }
        break;
    }
    return this.parseSuffixedExpr();
  }

  private parseTable(): Expr {
    this.expect("{");
    const items: ExprTableField[] = [];
    while (!this.check("}")) {
      if (this.check("[")) {
        this.pos++;
        const key = this.parseExpr();
        this.expect("]");
        this.expect("=");
        items.push({ key, value: this.parseExpr() });
      } else if (this.peek().kind === "name" && this.peek(1).kind === "op" && this.peek(1).text === "=") {
        const name = this.next().text;
        this.pos++; // =
        items.push({ key: { k: "string", v: name }, value: this.parseExpr() });
      } else {
        items.push({ key: null, value: this.parseExpr() });
      }
      if (!this.accept(",") && !this.accept(";")) break;
    }
    this.expect("}");
    return { k: "table", items };
  }

  private parseSuffixedExpr(): Expr {
    let e = this.parsePrimaryExpr();
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && t.text === ".") {
        this.pos++;
        const name = this.expectName().text;
        e = { k: "index", obj: e, key: { k: "string", v: name } };
      } else if (t.kind === "op" && t.text === "[") {
        this.pos++;
        const key = this.parseExpr();
        this.expect("]");
        e = { k: "index", obj: e, key };
      } else if (t.kind === "op" && t.text === ":") {
        this.pos++;
        const name = this.expectName().text;
        const args = this.parseCallArgs();
        e = { k: "method", obj: e, name, args };
      } else if (t.kind === "op" && t.text === "(") {
        e = { k: "call", fn: e, args: this.parseCallArgs() };
      } else if (t.kind === "string") {
        this.pos++;
        e = { k: "call", fn: e, args: [{ k: "string", v: t.str! }] };
      } else if (t.kind === "op" && t.text === "{") {
        e = { k: "call", fn: e, args: [this.parseTable()] };
      } else {
        return e;
      }
    }
  }

  private parsePrimaryExpr(): Expr {
    const t = this.peek();
    if (t.kind === "name") {
      this.pos++;
      return { k: "var", name: t.text };
    }
    if (t.kind === "op" && t.text === "(") {
      this.pos++;
      const inner = this.parseExpr();
      this.expect(")");
      return { k: "paren", e: inner };
    }
    throw new LuaError(`unexpected symbol near '${t.text}'`, t.line);
  }

  private parseCallArgs(): Expr[] {
    const t = this.peek();
    if (t.kind === "string") {
      this.pos++;
      return [{ k: "string", v: t.str! }];
    }
    if (t.kind === "op" && t.text === "{") {
      return [this.parseTable()];
    }
    this.expect("(");
    if (this.check(")")) {
      this.pos++;
      return [];
    }
    const args = this.parseExprList();
    this.expect(")");
    return args;
  }
}

export function parse(src: string): Stat[] {
  return new Parser(src).parseChunk();
}
