/**
 * Intérprete de Lua 5.4: el walk-AST sobre el mundo de valores de `LuaHost`.
 *
 * Sentencias y expresiones son generadores (`yield*`), de modo que
 * `coroutine.yield` puede suspender la pila entera y `resume` continuarla.
 * Así corrutinas, `pcall` y metamétodos se comportan como en el intérprete
 * oficial.
 *
 * En el servidor se ejecuta la página con este walk-AST. En la página el
 * mismo AST se traduce a JavaScript (`emit.ts`), que sólo necesita
 * `LuaHost`: sin analizador ni generadores, y con la pila nativa de JS.
 */

import { LuaError, toBytes } from "./lexer.ts";
import { parse } from "./parser.ts";
import type { Expr, Stat } from "./parser.ts";
import {
  type LuaFunction,
  type LuaValue,
  Scope,
  LuaTable,
  intVal,
  isInteger,
  isTable,
  MAX_INT,
  MIN_INT,
} from "./luaValues.ts";
import { isNum, numCompare } from "./luaOps.ts";
import { strToNum } from "./luaNum.ts";
import {
  LuaHost,
  hexId,
  toBigInt,
  rawCompare,
  type Gen,
} from "./luaHost.ts";

export { LuaError, LuaExit, LuaHost } from "./luaHost.ts";
export { LuaTable, LuaThread, Scope } from "./luaValues.ts";
export type { LuaValue, LuaFunction, ThreadStatus } from "./luaValues.ts";
export type { Gen };

type Signal =
  | null
  | { k: "break" }
  | { k: "goto"; label: string; line: number }
  | { k: "return"; v: LuaValue[] };

const BREAK: Signal = { k: "break" };

export class Interpreter extends LuaHost {
  /** Índice de la sentencia en curso dentro de su bloque: lo usan las
   *  `<close>` para saber qué cierra un `goto` hacia atrás. */
  private pcActual = 0;

  // ------------------------------------------------------ ayuda del walk

  /** Descripción del origen de un valor, como el `(local 'x')` de Lua. */
  private originHint(node: Expr | null, sc: Scope | null): string {
    if (!node || !sc) return "";
    if (node.k === "var") {
      return sc.isLocal(node.name)
        ? ` (local '${node.name}')`
        : ` (global '${node.name}')`;
    }
    if (node.k === "index") {
      if (node.key.k === "string") return ` (field '${node.key.v}')`;
      const obj = node.obj;
      if (obj.k === "var") return ` (field '${obj.name}')`;
    }
    return "";
  }

  *execBlock(stats: Stat[], outer: Scope): Gen<Signal> {
    const sc = new Scope(outer);
    let result: Signal = null;
    let fallo: unknown = null;
    try {
      result = yield* this.runStats(stats, sc);
    } catch (e) {
      // Como `luaD_closeprotected`: los cierres se corren con el error en
      // vuelo y, si alguno falla, ese error pasa a ser el que se propaga.
      // La posicion se fija aqui, al lanzar, como `luaG_runerror`: si se
      // anadiera despues, los `print` del propio `__close` la habrian movido.
      fallo = this.atError(e);
    } finally {
      // El `finally` es tambien el camino de `gen.return()`, que es como
      // `coroutine.close` corta una corutina suspendida: las `<close>` que
      // quedaron abiertas se tienen que cerrar ahi tambien.
      // Con error en vuelo y sin frontera protegida en el hilo, `closeScope`
      // no cierra: aplaza (regla de `lua_resume`, ver `LuaHost.aplaza`).
      const nuevo = yield* this.closeScope(
        sc,
        fallo === null ? null : this.errorValue(fallo),
        fallo !== null,
      );
      if (nuevo !== null) throw nuevo;
      if (fallo !== null) throw fallo;
    }
    return result;
  }

  /** Cuerpo de un bloque sobre un ámbito ya creado. */
  *runStats(stats: Stat[], sc: Scope): Gen<Signal> {
    let pc = 0;
    while (pc < stats.length) {
      this.pcActual = pc;
      const sig = yield* this.exec(stats[pc], sc);
      if (sig) {
        if (sig.k === "goto") {
          const target = findLabel(stats, sig.label);
          if (target >= 0) {
            yield* this.cerrarSalto(sc, target);
            pc = target;
            continue;
          }
          return sig;
        }
        return sig;
      }
      pc++;
    }
    return null;
  }

  /**
   * Cierre de las `<close>` que deja atras un `goto` hacia delante dentro del
   * propio bloque. Lua no permite saltar hacia el ambito de una local, asi que
   * las unicas que hay que cerrar son las declaradas entre el salto y la
   * etiqueta; `desde` es el indice de sentencia del salto, que `exec` anoto al
   * declararlas.
   */
  *cerrarSalto(sc: Scope, hasta: number): Gen<void> {
    const desde = sc.toClose.findIndex((x) => (x.pc ?? 0) >= hasta);
    if (desde < 0) return;
    const cola = sc.toClose.splice(desde);
    const nuevo = yield* this.closeScopeOf(sc, cola, null);
    if (nuevo !== null) throw nuevo;
  }

  /** Igual que execBlock, pero reutiliza el ámbito recibido. */
  *execBlockIn(stats: Stat[], sc: Scope): Gen<Signal> {
    const mark = sc.toClose.length;
    let result: Signal = null;
    let fallo: unknown = null;
    try {
      result = yield* this.runStatsIn(stats, sc);
    } catch (e) {
      fallo = this.atError(e);
    } finally {
      // Mismo reparto que `execBlock`, con la lista acotada a lo que declaro
      // este bloque: quien lo reutiliza (el `repeat`, el bucle generic) cierra
      // lo suyo aparte.
      const closed = sc.toClose.splice(mark);
      const nuevo = yield* this.closeScopeOf(
        sc,
        closed,
        fallo === null ? null : this.errorValue(fallo),
        fallo !== null,
      );
      if (nuevo !== null) throw nuevo;
      if (fallo !== null) throw fallo;
    }
    return result;
  }

  *runStatsIn(stats: Stat[], sc: Scope): Gen<Signal> {
    let pc = 0;
    while (pc < stats.length) {
      this.pcActual = pc;
      const sig = yield* this.exec(stats[pc], sc);
      if (sig) {
        if (sig.k === "goto") {
          const target = findLabel(stats, sig.label);
          if (target >= 0) {
            yield* this.cerrarSalto(sc, target);
            pc = target;
            continue;
          }
          return sig;
        }
        return sig;
      }
      pc++;
    }
    return null;
  }

  *exec(s: Stat, sc: Scope): Gen<Signal> {
    this.tick();
    if ("line" in s && s.line) this.currentLine = s.line;
    switch (s.k) {
      case "local": {
        const values = s.exprs.length ? yield* this.evalList(s.exprs, sc) : [];
        for (let i = 0; i < s.names.length; i++) {
          const value = values[i] ?? null;
          if (s.attribs[i] === "close") {
            // El valor debe ser cerrable: false/nil o con `__close`.
            if (value !== null && value !== false && this.metaOf(value, "__close") === null) {
              throw new LuaError(
                `variable '${s.names[i]}' got a non-closable value`,
              );
            }
            sc.toClose.push({ name: s.names[i], value, pc: this.pcActual });
            // En Lua una `<close>` es de sólo lectura: el compilador rechaza
            // asignarle (`attempt to assign to const variable`). Aquí se pilla
            // al ejecutar la sentencia, como con `<const>`.
            sc.consts.add(s.names[i]);
          }
          if (s.attribs[i] === "const") sc.consts.add(s.names[i]);
          sc.declare(s.names[i], value);
        }
        return null;
      }
      case "assign": {
        const targets: (
          | { kind: "var"; name: string }
          | { kind: "index"; obj: LuaValue; key: LuaValue }
        )[] = [];
        for (const t of s.targets) {
          if (t.k === "var") targets.push({ kind: "var", name: t.name });
          else if (t.k === "index") {
            const obj = yield* this.eval(t.obj, sc);
            const key = yield* this.eval(t.key, sc);
            targets.push({ kind: "index", obj, key });
          } else throw new LuaError("cannot assign to this expression");
        }
        const values = yield* this.evalList(s.exprs, sc);
        for (let i = 0; i < targets.length; i++) {
          const target = targets[i];
          const value = values[i] ?? null;
          if (target.kind === "var") {
            if (sc.isConst(target.name)) {
              throw new LuaError(`attempt to modify a const variable '${target.name}'`);
            }
            sc.set(target.name, value);
          }
          else this.setIndex(target.obj, target.key, value);
        }
        return null;
      }
      case "call":
        yield* this.evalMulti(s.e, sc);
        return null;
      case "do":
        return yield* this.execBlock(s.body, sc);
      case "while": {
        for (;;) {
          this.tick();
          if (!this.truthy(yield* this.eval(s.cond, sc))) return null;
          const sig = yield* this.execBlock(s.body, sc);
          if (sig) {
            if (sig.k === "break") return null;
            return sig;
          }
        }
      }
      case "repeat": {
        for (;;) {
          this.tick();
          const inner = new Scope(sc);
          const sig = yield* this.execBlockIn(s.body, inner);
          if (sig) {
            if (sig.k === "break") return null;
            return sig;
          }
          if (this.truthy(yield* this.eval(s.cond, inner))) return null;
        }
      }
      case "if": {
        for (const branch of s.branches) {
          if (this.truthy(yield* this.eval(branch.cond, sc))) {
            return yield* this.execBlock(branch.body, sc);
          }
        }
        if (s.orelse) return yield* this.execBlock(s.orelse, sc);
        return null;
      }
      case "fornum": {
        const fromV = yield* this.eval(s.from, sc);
        const toV = yield* this.eval(s.to, sc);
        const stepV = s.step ? yield* this.eval(s.step, sc) : 1n;
        if (isInteger(fromV) && isInteger(stepV) && (typeof toV === "bigint" || Number.isFinite(toV as number))) {
          // Como `forprep`: el límite flotante se ajusta al entero más cercano
          // en la dirección del paso.
          let i = toBigInt(fromV);
          const step = toBigInt(stepV);
          if (step === 0n) throw new LuaError("'for' step is zero");
          const limitVal = toIntLimit(toV, step);
          const limit = toBigInt(limitVal);
          for (;;) {
            this.tick();
            if (step > 0n ? i > limit : i < limit) return null;
            const sig = yield* this.loopBody(s.body, sc, s.name, intVal(i));
            if (sig) {
              if (sig.k === "break") return null;
              return sig;
            }
            const nextI = i + step;
            // Desbordamiento de 64 bits: el bucle termina.
            if (nextI > 9223372036854775807n || nextI < -9223372036854775808n) return null;
            i = nextI;
          }
        }
        const from = this.optNumber(fromV);
        const to = this.optNumber(toV);
        const step = this.optNumber(stepV);
        if (from === null || to === null || step === null) {
          throw new LuaError("'for' limit must be a number");
        }
        if (step === 0) throw new LuaError("'for' step is zero");
        for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
          this.tick();
          const sig = yield* this.loopBody(s.body, sc, s.name, i);
          if (sig) {
            if (sig.k === "break") return null;
            return sig;
          }
        }
        return null;
      }
      case "forin": {
        const vals = yield* this.evalList(s.exprs, sc);
        const iter = vals[0] ?? null;
        const state = vals[1] ?? null;
        let control = vals[2] ?? null;
        for (;;) {
          this.tick();
          const rets = yield* this.apply(iter, [state, control]);
          const first = rets[0] ?? null;
          if (first === null) return null;
          control = first;
          const inner = new Scope(sc);
          for (let i = 0; i < s.names.length; i++) inner.declare(s.names[i], rets[i] ?? null);
          const sig = yield* this.execBlockIn(s.body, inner);
          if (sig) {
            if (sig.k === "break") return null;
            return sig;
          }
        }
      }
      case "funcdecl": {
        const fn = this.makeClosure(s.func, sc);
        if (s.target.k === "var") sc.set(s.target.name, fn);
        else if (s.target.k === "index") {
          const obj = yield* this.eval(s.target.obj, sc);
          const key = yield* this.eval(s.target.key, sc);
          this.setIndex(obj, key, fn as LuaValue);
        } else throw new LuaError("cannot assign to this expression");
        return null;
      }
      case "return":
        return { k: "return", v: yield* this.evalList(s.exprs, sc) };
      case "break":
        return BREAK;
      case "goto":
        return { k: "goto", label: s.label, line: s.line };
      case "label":
        return null;
    }
  }

  private *loopBody(body: Stat[], sc: Scope, name: string, value: LuaValue): Gen<Signal> {
    const inner = new Scope(sc);
    inner.declare(name, value);
    return yield* this.execBlockIn(body, inner);
  }

  // ------------------------------------------------------------ expresiones

  *eval(e: Expr, sc: Scope): Gen<LuaValue> {
    switch (e.k) {
      case "nil": return null;
      case "true": return true;
      case "false": return false;
      case "number": return e.v;
      case "string": return e.v;
      case "var": return sc.get(e.name);
      case "vararg": {
        const rest = sc.getVarargs();
        return rest.length ? rest[0] : null;
      }
      case "index": {
        const obj = yield* this.eval(e.obj, sc);
        const key = yield* this.eval(e.key, sc);
        return this.index(obj, key, 0, this.originHint(e.obj, sc));
      }
      case "un":
        return this.unary(e.op, yield* this.eval(e.e, sc));
      case "and": {
        const l = yield* this.eval(e.l, sc);
        return this.truthy(l) ? yield* this.eval(e.r, sc) : l;
      }
      case "or": {
        const l = yield* this.eval(e.l, sc);
        return this.truthy(l) ? l : yield* this.eval(e.r, sc);
      }
      case "bin": {
        if (e.op === "..") {
          const a = yield* this.eval(e.l, sc);
          const b = yield* this.eval(e.r, sc);
          return this.concat(a, b);
        }
        const a = yield* this.eval(e.l, sc);
        const b = yield* this.eval(e.r, sc);
        switch (e.op) {
          case "==": return this.eq(a, b);
          case "~=": return !this.eq(a, b);
          case "<": return this.lt(a, b);
          case "<=": return this.le(a, b);
          case ">": return this.lt(b, a);
          case ">=": return this.le(b, a);
          default: return this.arith(e.op, a, b);
        }
      }
      case "table": {
        const t = this.newTable();
        let index = 1;
        const positional = e.items.filter((i) => i.key === null);
        for (let i = 0; i < positional.length; i++) {
          const item = positional[i];
          if (i === positional.length - 1 && isMulti(item.value)) {
            for (const v of yield* this.evalMulti(item.value, sc)) t.rawset(index++, v);
          } else {
            t.rawset(index++, yield* this.eval(item.value, sc));
          }
        }
        for (const item of e.items) {
          if (item.key !== null) {
            const key = yield* this.eval(item.key, sc);
            const value = yield* this.eval(item.value, sc);
            this.setIndex(t, key, value);
          }
        }
        return t;
      }
      case "paren":
        return yield* this.eval(e.e, sc);
      case "func":
        return this.makeClosure(e, sc);
      default: {
        const vals = yield* this.evalMulti(e, sc);
        return vals[0] ?? null;
      }
    }
  }

  *evalMulti(e: Expr, sc: Scope): Gen<LuaValue[]> {
    switch (e.k) {
      case "call": {
        const fn = yield* this.eval(e.fn, sc);
        const args = yield* this.evalArgs(e.args, sc);
        return yield* this.apply(fn, args, this.originHint(e.fn, sc));
      }
      case "method": {
        const obj = yield* this.eval(e.obj, sc);
        const fn = this.index(obj, e.name, 0, this.originHint(e.obj, sc));
        const args = yield* this.evalArgs(e.args, sc);
        return yield* this.apply(fn, [obj, ...args]);
      }
      case "vararg":
        return sc.getVarargs();
      default:
        return [yield* this.eval(e, sc)];
    }
  }

  private *evalArgs(args: Expr[], sc: Scope): Gen<LuaValue[]> {
    const out: LuaValue[] = [];
    for (let i = 0; i < args.length; i++) {
      if (i === args.length - 1 && isMulti(args[i])) {
        out.push(...(yield* this.evalMulti(args[i], sc)));
      } else {
        out.push(yield* this.eval(args[i], sc));
      }
    }
    return out;
  }

  *evalList(exprs: Expr[], sc: Scope): Gen<LuaValue[]> {
    const out: LuaValue[] = [];
    for (let i = 0; i < exprs.length; i++) {
      if (i === exprs.length - 1 && isMulti(exprs[i])) {
        out.push(...(yield* this.evalMulti(exprs[i], sc)));
      } else {
        out.push(yield* this.eval(exprs[i], sc));
      }
    }
    return out;
  }

  makeClosure(f: Expr & { k: "func" }, sc: Scope): LuaFunction {
    return {
      kind: "lua",
      params: f.params,
      vararg: f.vararg,
      body: f.body,
      closure: sc,
      id: ++this.tableSeq,
      name: "?",
    };
  }

  // ------------------------------------------------------------ API de host

  /** Ejecuta un chunk con nombre y devuelve sus valores de retorno. */
  /** El walk-AST: ejecuta el cuerpo de una función Lua interpretada. */
  *runLua(fn: LuaFunction, args: LuaValue[]): Gen<LuaValue[]> {
    const scope = new Scope(fn.closure ?? this.rootScope);
    const params = fn.params ?? [];
    for (let i = 0; i < params.length; i++) scope.declare(params[i], args[i] ?? null);
    if (fn.vararg) scope.varargs = args.slice(params.length);
    const sig = yield* this.execBlock(fn.body ?? [], scope);
    if (sig && sig.k === "return") return sig.v;
    if (sig && sig.k === "goto") {
      throw new LuaError(`no visible label '${sig.label}' for <goto>`);
    }
    return [];
  }

  loadChunk(source: string, chunkName = "stdin"): LuaValue[] {
    const fn = this.compile(source, chunkName);
    this.beginRun();
    const previous = this.currentSource;
    this.currentSource = chunkName;
    try {
      return this.callValue(fn, []);
    } finally {
      this.currentSource = previous;
    }
  }

  *runChunk(source: string, chunkName = "=(chunk)"): Gen<LuaValue[]> {
    const fn = this.compile(source, chunkName);
    this.beginRun();
    return yield* this.apply(fn, []);
  }

  /** Compila sin ejecutar; lanza `LuaError` con el nombre del chunk. */
  compile(source: string, chunkName = "=(load)"): LuaFunction {
    let ast: Stat[];
    try {
      ast = parse(source);
    } catch (err) {
      if (err instanceof LuaError) {
        const line = err.line || 0;
        throw new LuaError(`${chunkName}:${line}: ${err.message}`, line);
      }
      throw err;
    }
    return {
      kind: "lua",
      params: [],
      vararg: true,
      body: ast,
      closure: this.rootScope,
      name: chunkName,
      source: chunkName,
      id: ++this.tableSeq,
    };
  }

  callGlobal(name: string, args: LuaValue[] = []): string {
    const fn = this.globals.rawget(name);
    if (fn === null) throw new LuaError(`the Lua program never defined ${name}`);
    const result = this.callValue(fn, args);
    return result.length ? this.toStr(result[0]) : "";
  }

  hasGlobal(name: string): boolean {
    return this.globals.rawget(name) !== null;
  }

}

// ------------------------------------------------------------------ ayudas

export function isMulti(e: Expr): boolean {
  return e.k === "call" || e.k === "method" || e.k === "vararg";
}

/** Convierte el límite de un `for` entero, como `forlimit` de `lvm.c`. */
function toIntLimit(v: LuaValue, step: bigint): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "string") {
    const n = strToNum(v);
    if (n === null) throw new LuaError("'for' limit must be a number");
    v = n;
  }
  if (typeof v === "number") {
    if (v >= 9223372036854775808) return step > 0n ? MAX_INT : -9223372036854775807n;
    if (v < -9223372036854775808) return step > 0n ? 9223372036854775807n : MIN_INT;
    const rounded = step < 0n ? Math.ceil(v) : Math.floor(v);
    return BigInt(rounded);
  }
  throw new LuaError("'for' limit must be a number");
}

function findLabel(stats: Stat[], label: string): number {
  for (let i = 0; i < stats.length; i++) {
    const s = stats[i];
    if (s.k === "label" && s.name === label) return i;
  }
  return -1;
}
