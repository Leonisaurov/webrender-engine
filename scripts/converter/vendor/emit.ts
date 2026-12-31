/**
 * Traductor de Lua a JavaScript.
 *
 * Parte del mismo AST que produce `parser.ts`, pero en vez de recorrerlo con
 * generadores como hace `interp.ts`, escribe JavaScript: los `local` son
 * `let`, los bucles son bucles, las closures son closures de JS y la pila es la
 * nativa del motor. El navegador carga ese JS y el mundo de valores (`luaHost.ts`);
 * parser e intérprete se usan allí sólo para chunks dinámicos.
 *
 * Qué se traduce y qué no:
 *
 * - Se traducen las formas que cubre el parser, incluidos `repeat ... until`,
 *   `<const>` y `<close>`. Las formas sin una traducción exacta se rechazan con
 *   un mensaje claro: no se emite una aproximación silenciosa.
 * - `<close>` sale con `try` + `catch` + `finally` sobre el bloque que declara la
 *   variable, en orden inverso de declaración y pasando a `__close` el error en
 *   vuelo (`nil` si la salida fue normal), como `luaD_closeprotected`: si
 *   `__close` falla, su error sustituye al que había. Salir por `return`,
 *   `break`, `goto` o excepción cierra lo que corresponda, y `goto` hacia atrás
 *   cierra la región en cada vuelta porque la lista vive dentro del bucle.
 * - Las etiquetas sin uso son sentencias vacías. `goto` usa bloques etiquetados
 *   para destinos al final, bucles etiquetados para saltos hacia atrás y una
 *   máquina de estados para varios destinos o direcciones mezcladas. Las celdas
 *   preservan la identidad de locales reentrados y closures; los `<close>` se
 *   ejecutan al dejar su ámbito, también si ceden. Se rechazan los saltos que
 *   entrarían en el ámbito de un local, igual que hace Lua.
 * - La semántica de los valores es la del servidor, compartida por
 *   `luaHost.ts` (enteros `bigint`, flotantes `number`, cadenas de bytes,
 *   tablas con parte array y hash, metamétodos, `nil` = `null`). No hay dos
 *   implementaciones que puedan separarse.
 * - `coroutine.yield`, incluido por `_G` o un alias, se propaga por funciones,
 *   `pcall`/`xpcall` y cierres `<close>`: la ruta cedente sale como generadores
 *   con llamadas delegadas mediante `yield*`. Los contextos no sostenibles se
 *   rechazan con nombre y línea.
 * - `load`, `loadfile` y `dofile` se ejecutan en el host que los habilita. En la
 *   página, `interp.ts` interpreta los chunks dinámicos; este emisor sólo permite
 *   generar esas llamadas cuando se activa `dynamicCompile` para el host.
 *
 * El archivo generado define `export function main(H, args, environment)`.
 */

import { freeVariables, parse, type Expr, type Stat, type ExprFunc } from "./parser.ts";
import { LuaError } from "./lexer.ts";
import { analizarCesiones, CesionRechazo, type Cesiones } from "./emitYield.ts";

/** Globales que requieren un host con compilación dinámica. */
const NEEDS_DYNAMIC = new Set([
  "load", "loadfile", "dofile",
]);

const RESERVED = new Set([
  "break", "case", "catch", "class", "const", "continue", "debugger", "default",
  "delete", "do", "else", "enum", "export", "extends", "false", "finally",
  "for", "function", "if", "import", "in", "instanceof", "new", "null",
  "return", "super", "switch", "this", "throw", "true", "try", "typeof", "var",
  "void", "while", "with", "yield", "let", "static", "await", "arguments",
  "eval", "undefined", "H", "main", "Object", "Array", "Number", "String",
  "Math", "JSON", "Date", "Map", "Set", "Promise", "Symbol", "Boolean",
]);

export class EmitError extends Error {
  line: number;
  constructor(message: string, line = 0) {
    super(message);
    this.line = line;
  }
}

/** ¿La expresión puede dar varios valores? (igual que `isMulti` del walk.) */
function isMulti(e: Expr): boolean {
  return e.k === "call" || e.k === "method" || e.k === "vararg";
}

function jsNumber(v: number | bigint): string {
  if (typeof v === "bigint") return `${v}n`;
  if (Object.is(v, -0)) return "-0";
  if (Number.isNaN(v)) return "NaN";
  if (v === Infinity) return "Infinity";
  if (v === -Infinity) return "-Infinity";
  const s = String(v);
  return s === "-0" ? "-0" : s;
}

/** Cadena de bytes como literal JS de sólo ASCII: el fuente no depende de la codificación. */
function jsString(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22) out += '\\"';
    else if (c === 0x5c) out += "\\\\";
    else if (c === 0x0a) out += "\\n";
    else if (c === 0x0d) out += "\\r";
    else if (c === 0x09) out += "\\t";
    else if (c < 0x20 || c > 0x7e) out += `\\x${c.toString(16).padStart(2, "0")}`;
    else out += s[i];
  }
  return out + '"';
}

interface FnCtx {
  params: number;
  temps: number;
  /** Contador de identificadores propios de la función (estado de bucles). */
  ident: number;
  name: string;
}

export interface EmitOptions {
  chunkName?: string;
  debugFrames?: boolean;
  dynamicCompile?: boolean;
  /** An explicit host-provided task.wait has the same suspension contract as task.await. */
  hostTaskWait?: boolean;
}

/** Bloque de sentencias durante el análisis de `goto`. */
interface Bloque {
  lista: Stat[];
  etiquetas: Map<string, number>;
  padre: Bloque | null;
  /** En qué sentencia del padre está este bloque (-1 en el cuerpo de la función). */
  indiceEnPadre: number;
}

/**
 * Traducción de los destinos de `goto` dentro de un bloque.
 *
 *  · `end`   — la etiqueta es lo último del bloque: se etiqueta el bloque entero
 *    y el salto es `break` (el `::continue::` de toda la vida);
 *  · `again` — el salto va hacia atrás: la región [etiqueta, final] se mete en
 *    un `for(;;)` etiquetado y el salto es `continue`;
 *  · `skip`  — el salto va hacia delante a una etiqueta del medio: se etiqueta
 *    sólo la región [salto, etiqueta), que no puede declarar locales.
 *  · `machine` — varios destinos o direcciones mezcladas: un `switch` mantiene
 *    el contador de programa y celdas preservan los ámbitos reentrados.
 */
interface Plan {
  nombre: string;
  js: string;
  /** Índice de la etiqueta en el bloque. */
  idx: number;
  /** Índice desde el que hay que envolver (`skip`). */
  desde: number;
  modo: "again" | "end" | "skip" | "machine";
  pc?: string;
  prefijo?: number;
  salto?: string;
  origen?: string;
}

interface MaquinaGoto {
  js: string;
  lista: Stat[];
  cierres: string | null;
  cierresLocales: { indice: number; id: string }[];
  salto: string;
  origen: string;
  caso: string | null;
}

/** Los cuerpos de sentencias que el análisis tiene que recorrer (sin bajar a
 *  las funciones anidadas, donde una etiqueta no es visible). */
function cuerposDe(s: Stat): Stat[][] {
  switch (s.k) {
    case "do":
      return [s.body];
    case "while":
      return [s.body];
    case "repeat":
      return [s.body];
    case "if":
      return [...s.branches.map((b) => b.body), ...(s.orelse ? [s.orelse] : [])];
    case "fornum":
    case "forin":
      return [s.body];
    default:
      // `funcdecl` NO: su cuerpo es una función, y una etiqueta no es visible
      // a través de un `function` ni en Lua ni aquí.
      return [];
  }
}

function lineasFuncion(stats: Stat[]): number[] {
  const lines = new Set<number>();
  const visit = (body: Stat[]) => {
    for (const stat of body) {
      if ("line" in stat && stat.line > 0) lines.add(stat.line);
      cuerposDe(stat).forEach(visit);
    }
  };
  visit(stats);
  return [...lines].sort((a, b) => a - b);
}

class Translator {
  private lines: string[] = [];
  private ind = 0;
  /** Ámbitos léxicos de Lua: nombre → identificador JS asignado. */
  private scopes: Map<string, string>[] = [];
  /** Identificadores ya repartidos: uno por variable, sin sombras. */
  private used = new Set<string>();
  /** El ámbito de `repeat` también cubre la condición `until`: su etiqueta final no lo cierra. */
  private repeatBodies = new WeakSet<Stat[]>();
  /** Identificadores que guardan una celda Lua en los bloques de `goto`. */
  private celdas = new Set<string>();
  /** Identificadores que son slots de upvalue, no celdas locales directas. */
  private upvalueSlots = new Set<string>();
  /** Variables locales preasignadas al compilar una máquina de estados. */
  private idsMaquina: Map<Stat, string[]> | null = null;
  /** Locales `<const>`: asignarles es el error de Lua, no un TypeError de JS. */
  private consts = new Set<string>();

  private fns: FnCtx[] = [];

  /** Qué funciones tienen que salir generador y qué llamadas delegan. */
  private ces: Cesiones;
  /** Si el cuerpo que se está emitiendo es un generador de JavaScript. */
  private cesora = false;
  /** Pila de listas `<close>` de los bloques JS en curso. */
  private cierres: string[] = [];
  private chunkName: string;
  private debugFrames: boolean;
  private dynamicCompile: boolean;
  private localScopeStart = 0;
  /** Slot de `_ENV` que resuelve los globales en el cuerpo actual. */
  private envSlotExpr = "H.globalEnvSlot";

  constructor(
    ces: Cesiones,
    chunkName: string,
    debugFrames: boolean,
    dynamicCompile: boolean,
    envSlotExpr = "H.globalEnvSlot",
  ) {
    this.ces = ces;
    this.chunkName = chunkName;
    this.debugFrames = debugFrames;
    this.dynamicCompile = dynamicCompile;
    this.envSlotExpr = envSlotExpr;
  }

  /** A qué envoltorio salta cada `goto` concreto. */
  private saltos = new Map<
    Stat,
    {
      js: string;
      modo: Plan["modo"];
      pc?: string;
      destino?: number;
      origen?: number;
      salto?: string;
      origenActual?: string;
    }
  >();
  private maquinas: MaquinaGoto[] = [];
  /** Objetivos de `goto` por bloque, calculados en el análisis. */
  private objetivos = new Map<
    Stat[],
    { nombre: string; idx: number; saltos: { stat: Stat; despues: boolean; desde: number }[] }[]
  >();
  /** Plan de envoltorios ya calculado para un bloque. */
  private planes = new Map<Stat[], Plan | null>();
  /**
   * Etiquetas de los bucles que emitimos. Un `break` de Lua tiene que cerrar su
   * bucle, no el `for(;;)` sintético que metimos para un `goto`, así que todos
   * los bucles van etiquetados y el `break` dice siempre cuál cierra.
   */
  private bucles: string[] = [];
  private contadorDeEtiquetas = 0;
  /** Orden de recorrido del AST: sirve para saber si un salto es hacia atrás. */
  private ordinales = new Map<Stat, number>();
  private ordinal = 0;

  // ------------------------------------------------------------- emisión

  private get out(): string[] {
    return this.lines;
  }

  private emit(text: string): void {
    this.lines.push("  ".repeat(this.ind) + text);
  }

  /** Variable temporal del arreglo `_$t` de la función en curso. */
  private temp(): string {
    const f = this.fns[this.fns.length - 1];
    return `_$t[${f.temps++}]`;
  }

  /** Identificador JS nuevo, para lo que necesite una variable de verdad. */
  private ident(prefix = "v"): string {
    const f = this.fns[this.fns.length - 1];
    return `_$${prefix}${f.ident++}`;
  }

  private openScope(): void {
    this.scopes.push(new Map());
  }

  private closeScope(): void {
    this.scopes.pop();
  }

  private lookup(name: string): string | null {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const id = this.scopes[i].get(name);
      if (id !== undefined) return id;
    }
    return null;
  }

  private nuevoNombre(name: string): string {
    let id = RESERVED.has(name) ? `${name}$` : name;
    while (this.used.has(id)) id += "$";
    this.used.add(id);
    return id;
  }

  private bindName(name: string, reservado?: string): string {
    const id = reservado ?? this.nuevoNombre(name);
    this.scopes[this.scopes.length - 1].set(name, id);
    if (this.debugFrames || reservado !== undefined) this.celdas.add(id);
    return id;
  }

  private valorLocal(id: string): string {
    if (this.upvalueSlots.has(id)) return `${id}.cell.value`;
    return this.celdas.has(id) ? `${id}.value` : id;
  }

  private environmentValue(): string {
    const env = this.lookup("_ENV");
    return env !== null ? this.valorLocal(env) : `${this.envSlotExpr}.cell.value`;
  }

  private guard(s: { line?: number } | Stat): void {
    const line = (s as { line?: number }).line;
    if (line && this.debugFrames) {
      const locals = this.scopes.slice(this.localScopeStart).flatMap((scope) =>
        [...scope].map(([name, id]) => {
          const value = this.valorLocal(id);
          return `{ name: ${jsString(name)}, get: () => ${value}, set: (v) => { ${value} = v; } }`;
        }),
      );
      this.emit(`H.at(${line}, () => [${locals.join(", ")}]); H.tick();`);
    } else if (line) this.emit(`H.at(${line}); H.tick();`);
    else this.emit("H.tick();");
  }

  /**
   * Recorre el cuerpo de una función buscando `goto` y etiquetas, y anota por
   * qué bloque de cada salto hay que envolver. Se llama antes de emitir: para
   * escribir `LBL: {` hay que saberlo de antemano.
   *
   * No baja a las funciones anidadas: una etiqueta no es visible a través de un
   * `function`, así que cada cuerpo se analiza solo.
   */
  private analizar(lista: Stat[], cadena: Bloque[] = [], indiceEnPadre = -1): void {
    const bloque: Bloque = {
      lista,
      etiquetas: new Map(),
      padre: cadena[cadena.length - 1] ?? null,
      indiceEnPadre,
    };
    lista.forEach((s, i) => {
      if (s.k === "label") {
        for (let visible: Bloque | null = bloque; visible; visible = visible.padre) {
          if (visible.etiquetas.has(s.name)) throw new EmitError(`label '${s.name}' already defined`, s.line);
        }
        bloque.etiquetas.set(s.name, i);
      }
      if (s.k === "repeat") this.repeatBodies.add(s.body);
    });
    const dentro = [...cadena, bloque];
    for (const s of lista) {
      if (s.k === "goto") {
        let b: Bloque | null = bloque;
        let destino: Bloque | null = null;
        let idx = -1;
        while (b) {
          const i = b.etiquetas.get(s.label);
          if (i !== undefined) {
            destino = b;
            idx = i;
            break;
          }
          b = b.padre;
        }
        if (destino === null) {
          throw new EmitError(`no hay una etiqueta '${s.label}' visible`, s.line);
        }
        // ¿El salto va hacia atrás? Se mira el índice que tiene, dentro del
        // bloque de la etiqueta, la sentencia que lo contiene: un `goto` casi
        // siempre está metido dentro de un `if` o de un bucle del mismo bloque.
        let ancestro: Bloque | null = bloque;
        const desde = ancestro === destino ? lista.indexOf(s) : this.bajoBloque(ancestro, destino);
        const previos = this.objetivos.get(destino.lista) ?? [];
        const previo = previos.find((o) => o.nombre === s.label);
        const salto = { stat: s, despues: desde > idx, desde };
        if (previo) previo.saltos.push(salto);
        else previos.push({ nombre: s.label, idx, saltos: [salto] });
        this.objetivos.set(destino.lista, previos);
        continue;
      }
      const cuerpos = cuerposDe(s);
      if (cuerpos.length === 1) this.analizar(cuerpos[0], dentro, lista.indexOf(s));
      else cuerpos.forEach((cuerpo, i) => this.analizar(cuerpo, dentro, lista.indexOf(s) + i / 4));
    }
  }

  /**
   * Planes de traducción para etiquetas objetivo. Los casos estructurales
   * simples usan:
   *
   *   · etiqueta al FINAL del bloque  ->  `LBL: { ... }` y el salto es `break LBL`;
   *   · etiqueta al PRINCIPIO          ->  `LBL: for (;;) { ... break; }` y el
   *     salto es `continue LBL`, que es el bucle a mano de toda la vida.
   *
   * Los bloques con varios destinos usan la máquina de estados, sin mover
   * declaraciones locales fuera de su ámbito.
   */
  /** Índice, dentro de `destino`, del bloque propio que lo contiene. */
  private bajoBloque(b: Bloque, destino: Bloque): number {
    let actual: Bloque | null = b;
    while (actual && actual.padre !== destino) actual = actual.padre;
    return actual ? actual.indiceEnPadre : -1;
  }

  private planDe(lista: Stat[]): Plan | null {
    const guardado = this.planes.get(lista);
    if (guardado !== undefined) return guardado;
    const objetivos = this.objetivos.get(lista);
    let plan: Plan | null = null;
    const todos = objetivos ?? [];
    for (const objetivo of todos) {
      const alFinal = lista.slice(objetivo.idx + 1).every((x) => x.k === "label");
      // Lua trata una etiqueta final como fuera del ámbito local del bloque,
      // salvo en `repeat`, cuya condición `until` sigue dentro de ese ámbito.
      if (alFinal && !this.repeatBodies.has(lista)) continue;
      for (const salto of objetivo.saltos) {
        if (salto.despues) continue;
        const region = lista.slice(salto.desde, objetivo.idx);
        if (region.some((x) => x.k === "local")) {
          throw new EmitError(
            `el salto a '${objetivo.nombre}' cruza un local de la región (${region
              .filter((x) => x.k === "local")
              .map((x) => (x as { names: string[] }).names[0])
              .join(", ")}): sácalo de en medio o mueve la etiqueta al final del bloque`,
            (lista[objetivo.idx] as { line?: number }).line ?? 0,
          );
        }
      }
    }
    const maquina = todos.length > 1 || todos.some((objetivo) => {
      const adelante = objetivo.saltos.some((salto) => !salto.despues);
      const atras = objetivo.saltos.some((salto) => salto.despues);
      return adelante && atras;
    });
    if (maquina) {
      let prefijo = 0;
      while (prefijo < lista.length && lista[prefijo].k === "local") prefijo++;
      const primerObjetivo = Math.min(...todos.map((objetivo) => objetivo.idx));
      if (todos.some((objetivo) => objetivo.idx < prefijo)) {
        throw new EmitError(
          "un destino de 'goto' no puede preceder a las declaraciones locales iniciales",
          (lista[primerObjetivo] as { line?: number }).line ?? 0,
        );
      }
      const js = this.etiqueta("goto");
      const pc = this.ident("pc");
      const salto = this.ident("salto");
      const origen = this.ident("origen");
      const nuevo: Plan = {
        nombre: todos[0].nombre,
        js,
        idx: primerObjetivo,
        desde: prefijo,
        modo: "machine",
        pc,
        prefijo,
        salto,
        origen,
      };
      for (const objetivo of todos) {
        for (const salto of objetivo.saltos) {
          this.saltos.set(salto.stat, {
            js,
            modo: "machine",
            pc,
            destino: objetivo.idx,
            origen: salto.desde,
            salto: nuevo.salto,
            origenActual: nuevo.origen,
          });
        }
      }
      plan = nuevo;
    } else {
      const objetivo = todos[0];
      if (objetivo) {
        const haciaAdelante = objetivo.saltos.some((salto) => !salto.despues);
        const haciaAtras = objetivo.saltos.some((salto) => salto.despues);
        const alFinal = lista.slice(objetivo.idx + 1).every((x) => x.k === "label");
        const modo: Plan["modo"] = alFinal && !haciaAtras ? "end" : haciaAdelante ? "skip" : "again";
        const nuevo: Plan = {
          nombre: objetivo.nombre,
          js: this.etiqueta(modo === "end" ? "fin" : modo === "skip" ? "salto" : "vez"),
          idx: objetivo.idx,
          desde: Math.min(...objetivo.saltos.map((salto) => salto.desde)),
          modo,
        };
        for (const salto of objetivo.saltos) {
          this.saltos.set(salto.stat, { js: nuevo.js, modo: nuevo.modo });
        }
        plan = nuevo;
      }
    }
    this.planes.set(lista, plan);
    return plan;
  }

  private etiqueta(prefijo: string): string {
    return `_$${prefijo}${this.contadorDeEtiquetas++}`;
  }

  /**
   * Escribe una lista de sentencias con su envoltura de `goto`, si la tiene.
   *
   *   · `end`   — la etiqueta es lo último del bloque: se envuelve todo en un
   *     bloque etiquetado y el salto es `break`, que es exactamente «salir del
   *     bloque por donde tocaba» (el `::continue::` al final de un bucle);
   *   · `again` — la etiqueta está antes del salto: se envuelve la REGIÓN que va
   *     de la etiqueta al final del bloque en un `for(;;)` etiquetado, el salto
   *     es `continue` y llegar al final de la región es `break`. Lo que hay
   *     delante de la etiqueta no se repite nunca, igual que en Lua.
   *
   * El ámbito de Lua se abre dentro de la envoltura: los locales de la región se
   * renuean en cada vuelta y los de antes de la etiqueta viven fuera.
   */
  private stats(lista: Stat[]): void {
    this.openScope();
    this.statsConAmbito(lista);
    this.closeScope();
  }

  /** Lo mismo, con el ámbito de Lua ya abierto por quien llama. */
  private statsConAmbito(lista: Stat[]): void {
    const plan = this.planDe(lista);
    const comida = (x: Stat) => x.k === "label" && x.name === plan?.nombre;
    if (!plan) {
      this.conCierres(lista, () => {
        for (const s of lista) this.stat(s);
      });
      return;
    }
    if (plan.modo === "end") {
      this.emit(`${plan.js}: {`);
      this.ind++;
      this.conCierres(lista, () => {
        for (const s of lista) if (!comida(s)) this.stat(s);
      });
      this.ind--;
      this.emit("}");
      return;
    }
    if (plan.modo === "skip") {
      // Todo el bloque comparte ámbito; sólo la región atravesada va envuelta.
      // El `break` de la envoltura no sale del bloque de Lua (la región no
      // declara locales), así que el `try` va por fuera de todo.
      this.conCierres(lista, () => {
        for (const s of lista.slice(0, plan.desde)) this.stat(s);
        this.emit(`${plan.js}: {`);
        this.ind++;
        for (const s of lista.slice(plan.desde, plan.idx)) this.stat(s);
        this.ind--;
        this.emit("}");
        for (const s of lista.slice(plan.idx)) if (!comida(s)) this.stat(s);
      });
      return;
    }
    if (plan.modo === "machine") {
      const pc = plan.pc!;
      const prefijo = plan.prefijo!;
      const salto = plan.salto!;
      const origen = plan.origen!;
      const idsPrevios = this.idsMaquina;
      const idsMaquina = new Map<Stat, string[]>();
      const cierresLocales: { indice: number; id: string }[] = [];
      for (const s of lista.slice(prefijo)) {
        if (s.k === "local") {
          const ids = s.names.map((name) => this.nuevoNombre(name));
          idsMaquina.set(s, ids);
          if (s.attribs.includes("close") && ids[0] !== undefined) {
            cierresLocales.push({ indice: lista.indexOf(s), id: ids[0] });
          }
        }
      }
      this.idsMaquina = idsMaquina;
      this.conCierres(lista, () => {
        const maquina: MaquinaGoto = {
          js: plan.js,
          lista,
          cierres: cierresLocales.length ? this.cierres[this.cierres.length - 1] ?? null : null,
          cierresLocales,
          salto,
          origen,
          caso: null,
        };
        this.maquinas.push(maquina);
        for (const s of lista.slice(0, prefijo)) this.stat(s);
        const celdas = [...idsMaquina.values()].flat();
        if (celdas.length) this.emit(`let ${celdas.join(", ")};`);
        this.emit(`let ${pc} = ${prefijo}, ${salto} = false, ${origen} = -1;`);
        this.emit(`${plan.js}: for (;;) {`);
        this.ind++;
        this.emit("H.tick();");
        this.emit(`switch (${pc}) {`);
        this.ind++;
        for (let i = prefijo; i < lista.length; i++) {
          const caso = this.etiqueta("caso");
          maquina.caso = caso;
          this.emit(`case ${i}: {`);
          this.ind++;
          this.emit(`${caso}: {`);
          this.ind++;
          this.stat(lista[i]);
          this.ind--;
          this.emit("}");
          this.emit(`if (${salto}) {`);
          this.ind++;
          this.emit(`${salto} = false;`);
          for (const cierre of [...cierresLocales].sort((a, b) => b.indice - a.indice)) {
            if (!maquina.cierres) continue;
            this.emit(`if (${origen} > ${cierre.indice} && ${pc} <= ${cierre.indice}) {`);
            this.ind++;
            const error = this.temp();
            const cierra = this.cesora
              ? `yield* H.closeListG([${cierre.id}.value], null)`
              : `H.closeList([${cierre.id}.value], null)`;
            this.emit(`${error} = ${cierra};`);
            this.emit(
              `${maquina.cierres}.splice(${maquina.cierres}.indexOf(${cierre.id}.value), 1);`,
            );
            this.emit(`if (${error} !== null) throw ${error};`);
            this.ind--;
            this.emit("}");
          }
          this.ind--;
          this.emit("} else {");
          this.ind++;
          this.emit(`${pc} = ${i + 1};`);
          this.ind--;
          this.emit("}");
          this.emit(`continue ${plan.js};`);
          this.ind--;
          this.emit("}");
          maquina.caso = null;
        }
        this.emit(`default: break ${plan.js};`);
        this.ind--;
        this.emit("}");
        this.ind--;
        this.emit("}");
        this.maquinas.pop();
      });
      this.idsMaquina = idsPrevios;
      return;
    }
    // `again`: lo de antes de la etiqueta vive en el ámbito del bloque; la
    // región, en uno nuevo que renace en cada vuelta. Cada uno con su lista de
    // cierre: el salto hacia atrás cierra la región en cada vuelta (la lista
    // está dentro del bucle) y el bloque cierra lo suyo al salir.
    this.conCierres(lista.slice(0, plan.idx), () => {
      for (const s of lista.slice(0, plan.idx)) this.stat(s);
      this.emit(`${plan.js}: for (;;) {`);
      this.ind++;
      this.emit("H.tick();");
      this.openScope();
      this.conCierres(lista.slice(plan.idx), () => {
        for (const s of lista.slice(plan.idx)) if (!comida(s)) this.stat(s);
      });
      this.closeScope();
      // Sin salto, la región se acabó: se sale del bucle sintético.
      this.emit("break;");
      this.ind--;
      this.emit("}");
    });
  }

  /** ¿Este grupo de sentencias declara locales `<close>` directas? */
  private cierraEn(lista: Stat[]): boolean {
    return lista.some((x) => x.k === "local" && x.attribs.includes("close"));
  }

  /**
   * Envoltorio de cierre de un bloque de Lua con locales `<close>`:
   *
   *   ```js
   *   const _$c3 = [];
   *   try { ...cuerpo... }
   *   catch (_$err) { _$t[7] = H.closeList(_$c3, H.errorValue(_$err), true); throw _$t[7] === null ? _$err : _$t[7]; }
   *   finally { _$t[8] = H.closeList(_$c3, null); if (_$t[8] !== null) throw _$t[8]; }
   *   ```
   *
   * El `catch` es el camino del error en vuelo (el valor llega a `__close` como
   * segundo argumento, y si `__close` falla su error sustituye al anterior);
   * el `finally` cubre la salida normal y los saltos (`return`, `break`,
   * `goto`). `closeList` vacía la lista, así que el segundo camino no vuelve a
   * cerrar nada. Dentro de un generador se llama a `closeListG`, que es la
   * misma regla dejando subir un `__close` que ceda.
   */
  private conCierres(lista: Stat[], escribir: () => void): void {
    if (!this.cierraEn(lista)) {
      escribir();
      return;
    }
    const c = this.ident("c");
    this.emit(`const ${c} = [];`);
    this.cierres.push(c);
    this.emit("try {");
    this.ind++;
    escribir();
    this.ind--;
    const val = this.temp();
    const err = this.temp();
    const cierra = this.cesora;
    this.emit("} catch (_$err) {");
    this.ind++;
    // El error se posiciona aqui, en el sitio donde se lanzo, antes de que las
    // sentencias del propio `__close` muevan la linea en curso: en Lua
    // `luaG_runerror` pone la posicion al lanzar, y `__close` recibe el mensaje
    // ya compuesto.
    this.emit("_$err = H.atError(_$err);");
    // El tercer argumento dice que hay un error en vuelo: `closeList` lo mira
    // para decidir si cierra o si aplaza (un hilo que muere sin frontera
    // protegida deja los `<close>` pendientes, como `lua_resume`).
    this.emit(
      `${val} = ${cierra ? `yield* H.closeListG(${c}, H.errorValue(_$err), true)` : `H.closeList(${c}, H.errorValue(_$err), true)`};`,
    );
    this.emit(`throw ${val} === null ? _$err : ${val};`);
    this.ind--;
    this.emit("} finally {");
    this.ind++;
    this.emit(`${err} = ${cierra ? `yield* H.closeListG(${c}, null)` : `H.closeList(${c}, null)`};`);
    this.emit(`if (${err} !== null) throw ${err};`);
    this.ind--;
    this.emit("}");
    this.cierres.pop();
  }

  /**
   * Bloque de Lua entre llaves. Con `goto` de por medio hay que abrir el
   * ámbito dentro de la envoltura, así que `stats()` se encarga de las llaves
   * cuando hay bucle sintético y aquí sólo se añaden las del bloque exterior.
   */
  private block(list: Stat[]): void {
    this.emit("{");
    this.ind++;
    this.stats(list);
    this.ind--;
    this.emit("}");
  }

  /** Cuerpo del chunk (o de una función) como lista de líneas JS. */
  program(stats: Stat[]): string {
    this.analizar(stats);
    this.openScope();
    this.fns.push({ params: 0, temps: 0, ident: 0, name: "chunk" });
    this.emit("const _$t = [];");
    this.stats(stats);
    this.fns.pop();
    this.closeScope();
    return this.lines.join("\n");
  }

  // ---------------------------------------------------------- sentencias

  private stat(s: Stat): void {
    switch (s.k) {
      case "local": {
        this.guard(s);
        const idsMaquina = this.idsMaquina?.get(s);
        const cerrables = s.attribs.filter((a) => a === "close").length;
        if (cerrables) {
          // La traducción exacta es el `try`/`finally` del bloque, y ése se pone
          // sobre un grupo de sentencias: las formas raras (dos `<close>`, sin
          // valor, mezclado con otras variables) se rechazan en vez de
          // aproximarse. El binario tampoco las acepta como están.
          if (cerrables !== 1 || s.names.length !== 1 || s.exprs.length !== 1) {
            throw new EmitError(
              "<close> se traduce sólo con una variable y un valor (dos `<close>` en la misma " +
                "lista no los acepta ni Lua: 'multiple to-be-closed variables in local list')",
              s.line,
            );
          }
        }
        if (s.names.length === 1 && s.exprs.length === 1 && s.exprs[0].k === "func") {
          // `local function f() ... end`: la función debe verse a sí misma, así
          // que el nombre se declara antes de escribir el cuerpo (el walk-AST
          // lo consigue porque los ámbitos se comparten por referencia).
          const id = this.bindName(s.names[0], idsMaquina?.[0]);
          const fn = this.func(s.exprs[0] as ExprFunc, s.names[0]);
          if (idsMaquina) {
            this.emit(`${id} = { value: null, identity: {} };`);
            this.emit(`${id}.value = ${fn};`);
          } else if (this.debugFrames) {
            this.emit(`let ${id} = { value: null, identity: {} };`);
            this.emit(`${id}.value = ${fn};`);
          } else {
            this.emit(`let ${id} = null;`);
            this.emit(`${id} = ${fn};`);
          }
          return;
        }
        const arr = this.temp();
        this.emit(`${arr} = ${this.values(s.exprs)};`);
        for (let i = 0; i < s.names.length; i++) {
          const id = this.bindName(s.names[i], idsMaquina?.[i]);
          if (s.attribs[i] === "close") {
            const lista = this.cierres[this.cierres.length - 1];
            if (lista === undefined) {
              throw new EmitError("<close> sin bloque de cierre (fallo del traductor)", s.line);
            }
            // En 5.4 una `<close>` es de sólo lectura (el compilador la trata
            // como `<const>`) y el valor tiene que ser cerrable aquí mismo.
            this.consts.add(id);
            const value = `H.closable(${arr}[0] ?? null, ${jsString(s.names[i])})`;
            if (idsMaquina) {
              this.emit(`${id} = { value: ${value}, identity: {} };`);
              this.emit(`${lista}.push(${id}.value);`);
            } else if (this.debugFrames) {
              this.emit(`const ${id} = { value: ${value}, identity: {} };`);
              this.emit(`${lista}.push(${id}.value);`);
            } else {
              this.emit(`const ${id} = ${value};`);
              this.emit(`${lista}.push(${id});`);
            }
            continue;
          }
          if (s.attribs[i] === "const") {
            this.consts.add(id);
            this.emit(
              idsMaquina
                ? `${id} = { value: ${arr}[${i}] ?? null, identity: {} };`
                : this.debugFrames
                  ? `const ${id} = { value: ${arr}[${i}] ?? null, identity: {} };`
                  : `const ${id} = ${arr}[${i}] ?? null;`,
            );
          } else {
            this.emit(
              idsMaquina
                ? `${id} = { value: ${arr}[${i}] ?? null, identity: {} };`
                : this.debugFrames
                  ? `let ${id} = { value: ${arr}[${i}] ?? null, identity: {} };`
                  : `let ${id} = ${arr}[${i}] ?? null;`,
            );
          }
        }
        return;
      }
      case "assign": {
        this.guard(s);
        // Orden del intérprete: primero los objetivos, luego los valores.
        const slots: { id: string; expr: string }[] = [];
        for (const t of s.targets) {
          if (t.k === "var") continue;
          if (t.k !== "index") throw new EmitError("no se puede asignar a esta expresión", s.line);
          const obj = this.temp();
          const key = this.temp();
          slots.push({ id: obj, expr: this.expr(t.obj) });
          slots.push({ id: key, expr: this.expr(t.key) });
        }
        for (const slot of slots) this.emit(`${slot.id} = ${slot.expr};`);
        const arr = this.temp();
        this.emit(`${arr} = ${this.values(s.exprs)};`);
        let slot = 0;
        for (let i = 0; i < s.targets.length; i++) {
          const t = s.targets[i];
          const value = `${arr}[${i}] ?? null`;
          if (t.k === "var") {
            const id = this.lookup(t.name);
            if (id !== null && this.consts.has(id)) {
              this.emit(`H.constAssign(${jsString(t.name)});`);
            } else if (id !== null) this.emit(`${this.valorLocal(id)} = ${value};`);
            else this.emit(`H.setGlobal(${jsString(t.name)}, ${value}, ${this.environmentValue()});`);
          } else {
            const obj = slots[slot++];
            const key = slots[slot++];
            this.emit(
              this.cesora && this.ces.ceden.has(s)
                ? `yield* H.setIndexG(${obj.id}, ${key.id}, ${value});`
                : `H.setIndex(${obj.id}, ${key.id}, ${value});`,
            );
          }
        }
        return;
      }
      case "call":
        this.guard(s);
        this.emit(`${this.multi(s.e)};`);
        return;
      case "do":
        this.guard(s);
        this.block(s.body);
        return;
      case "while":
        this.guard(s);
        {
          const loop = this.etiqueta("bucle");
          this.bucles.push(loop);
          this.emit(`${loop}: while (H.truthy(${this.expr(s.cond)})) {`);
          this.ind++;
          this.emit("H.tick();");
          this.block(s.body);
          this.ind--;
          this.emit("}");
          this.bucles.pop();
        }
        return;
      case "repeat": {
        // `do { cuerpo; if condicion then break } while(true)`: el bloque del
        // `do` renueva los locales en cada vuelta y la condición los ve, que es
        // exactamente la regla de `repeat ... until`.
        this.guard(s);
        const loop = this.etiqueta("bucle");
        this.bucles.push(loop);
        this.emit(`${loop}: do {`);
        this.ind++;
        this.emit("H.tick();");
        this.openScope();
        this.statsConAmbito(s.body);
        this.emit(`if (H.truthy(${this.expr(s.cond)})) break ${loop};`);
        this.closeScope();
        this.ind--;
        this.emit("} while (true);");
        this.bucles.pop();
        return;
      }
      case "if": {
        this.guard(s);
        s.branches.forEach((b, i) => {
          this.emit(`${i === 0 ? "if" : "} else if"} (H.truthy(${this.expr(b.cond)})) {`);
          this.ind++;
          this.block(b.body);
          this.ind--;
        });
        if (s.orelse && s.orelse.length) {
          this.emit("} else {");
          this.ind++;
          this.block(s.orelse);
          this.ind--;
        }
        this.emit("}");
        return;
      }
      case "fornum": {
        this.guard(s);
        const st = this.ident("s");
        const loop = this.etiqueta("bucle");
        const step = s.step ? this.expr(s.step) : "1n";
        this.emit(
          `${loop}: for (let ${st} = H.forNew(${this.expr(s.from)}, ${this.expr(s.to)}, ${step}); ` +
            `${st} !== null; ${st} = H.forStep(${st})) {`,
        );
        this.ind++;
        this.emit("H.tick();");
        this.bucles.push(loop);
        this.openScope();
        const id = this.bindName(s.name);
        this.emit(
          this.debugFrames
            ? `const ${id} = { value: ${st}.i, identity: {} };`
            : `let ${id} = ${st}.i;`,
        );
        this.statsConAmbito(s.body);
        this.closeScope();
        this.ind--;
        this.emit("}");
        this.bucles.pop();
        return;
      }
      case "forin": {
        this.guard(s);
        this.emit("{");
        this.ind++;
        const seq = this.temp();
        const it = this.temp();
        const state = this.temp();
        const ctl = this.temp();
        this.emit(`${seq} = ${this.values(s.exprs)};`);
        this.emit(
          `${it} = ${seq}[0] ?? null, ${state} = ${seq}[1] ?? null, ${ctl} = ${seq}[2] ?? null;`,
        );
        const loop = this.etiqueta("bucle");
        this.emit(`${loop}: for (;;) {`);
        this.ind++;
        this.emit("H.tick();");
        this.bucles.push(loop);
        const rets = this.temp();
        const first = this.temp();
        // El iterador se llama en cada vuelta: si el análisis vio que puede
        // ceder, la llamada va delegada (`for k, v in coroutine.wrap(f)` y
        // `pairs` no, porque sus iteradores son nativas del host).
        const cede = this.cesora && this.ces.ceden.has(s);
        this.emit(
          `${rets} = ${cede ? `yield* H.apply(${it}, [${state}, ${ctl}])` : `H.call(${it}, [${state}, ${ctl}])`};`,
        );
        this.emit(`${first} = ${rets}[0] ?? null;`);
        this.emit(`if (${first} === null) break;`);
        this.emit(`${ctl} = ${first};`);
        this.openScope();
        const names = s.names.map((n) => this.bindName(n));
        names.forEach((id, i) => {
          const value = i === 0 ? first : `${rets}[${i}] ?? null`;
          this.emit(
            this.debugFrames
              ? `const ${id} = { value: ${value}, identity: {} };`
              : `let ${id} = ${value};`,
          );
        });
        this.statsConAmbito(s.body);
        this.closeScope();
        this.ind--;
        this.emit("}");
        this.bucles.pop();
        this.ind--;
        this.emit("}");
        return;
      }
      case "funcdecl": {
        this.guard(s);
        const fn = this.func(s.func, this.describe(s.target));
        const t = s.target;
        if (t.k === "var") {
          // `function f()` es azúcar de `f = function()`: escribe donde exista
          // (una local) y si no, la global.
          const id = this.lookup(t.name);
          if (id !== null) this.emit(`${this.valorLocal(id)} = ${fn};`);
          else this.emit(`H.setGlobal(${jsString(t.name)}, ${fn}, ${this.environmentValue()});`);
        } else if (t.k === "index") {
          const obj = this.temp();
          const key = this.temp();
          const objExpr = this.expr(t.obj);
          const keyExpr = this.expr(t.key);
          this.emit(`${obj} = ${objExpr};`);
          this.emit(`${key} = ${keyExpr};`);
          this.emit(
            this.cesora && this.ces.ceden.has(s)
              ? `yield* H.setIndexG(${obj}, ${key}, ${fn});`
              : `H.setIndex(${obj}, ${key}, ${fn});`,
          );
        } else throw new EmitError("no se puede asignar a esta expresión", s.line);
        return;
      }
      case "return":
        this.guard(s);
        this.emit(`return ${this.values(s.exprs)};`);
        return;
      case "break":
        this.guard(s);
        {
          const loop = this.bucles[this.bucles.length - 1];
          if (loop === undefined) throw new EmitError("'break' fuera de un bucle", s.line);
          this.emit(`break ${loop};`);
        }
        return;
      case "goto": {
        this.guard(s);
        const destino = this.saltos.get(s);
        if (!destino) throw new EmitError(`no hay una etiqueta '${s.label}' visible`, s.line);
        if (destino.modo === "machine") {
          const maquina = [...this.maquinas].reverse().find((x) => x.js === destino.js);
          if (!maquina || maquina.caso === null) {
            throw new EmitError("salto a una máquina de 'goto' fuera de una región ejecutable", s.line);
          }
          this.emit(
            `${destino.pc} = ${destino.destino}; ${destino.origenActual} = ${destino.origen}; ` +
              `${destino.salto} = true; break ${maquina.caso};`,
          );
        } else {
          this.emit(destino.modo === "again" ? `continue ${destino.js};` : `break ${destino.js};`);
        }
        return;
      }
      case "label":
        return;
    }
  }

  private describe(t: Expr): string {
    if (t.k === "var") return t.name;
    if (t.k === "index" && t.key.k === "string") return t.key.v;
    return "?";
  }

  // --------------------------------------------------------- expresiones

  /** Expresión Lua → JS que produce UN valor. */
  private expr(e: Expr): string {
    if (isMulti(e)) return `H.one(${this.multi(e)})`;
    switch (e.k) {
      case "nil":
        return "null";
      case "true":
        return "true";
      case "false":
        return "false";
      case "number":
        return jsNumber(e.v);
      case "string":
        return jsString(e.v);
      case "var": {
        if (NEEDS_DYNAMIC.has(e.name) && !this.dynamicCompile) {
          throw new EmitError(
            `'${e.name}' requiere compilación dinámica habilitada en el host`,
            0,
          );
        }
        const id = this.lookup(e.name);
        if (id !== null) return this.valorLocal(id);
        if (e.name === "_ENV") return this.environmentValue();
        return `H.getGlobal(${jsString(e.name)}, ${this.environmentValue()})`;
      }
      case "paren":
        return this.expr(e.e);
      case "index": {
        const index = this.cesora && this.ces.ceden.has(e) ? "yield* H.indexG" : "H.index";
        const access = `${index}(${this.expr(e.obj)}, ${this.expr(e.key)}, 0, ${jsString(this.hint(e))})`;
        return index.startsWith("yield*") ? `(${access})` : access;
      }
      case "un": {
        const op = jsString(e.op);
        const value = this.expr(e.e);
        return this.cesora && this.ces.ceden.has(e)
          ? `(yield* H.unaryG(${op}, ${value}))`
          : `H.unary(${op}, ${value})`;
      }
      case "bin":
        return this.binary(e);
      case "and": {
        const t = this.temp();
        return `(${t} = ${this.expr(e.l)}, H.truthy(${t}) ? ${this.expr(e.r)} : ${t})`;
      }
      case "or": {
        const t = this.temp();
        return `(${t} = ${this.expr(e.l)}, H.truthy(${t}) ? ${t} : ${this.expr(e.r)})`;
      }
      case "table": {
        const pos: string[] = [];
        const kv: string[] = [];
        let extra = "null";
        const positional = e.items.filter((i) => i.key === null);
        const keyed = e.items.filter((i) => i.key !== null);
        positional.forEach((item, i) => {
          if (i === positional.length - 1 && isMulti(item.value)) extra = this.multi(item.value);
          else pos.push(this.expr(item.value));
        });
        for (const item of keyed) {
          kv.push(`[${this.expr(item.key as Expr)}, ${this.expr(item.value)}]`);
        }
        const tail = extra === "null" ? "null" : `(${extra})`;
        return `H.mkTable([${pos.join(", ")}], ${tail}, [${kv.join(", ")}])`;
      }
      case "func":
        return this.func(e, "?");
      default: {
        const bad = e as unknown as { k: string };
        throw new EmitError(`expresión '${bad.k}' sin traducir`, 0);
      }
    }
  }

  private binary(e: Expr & { k: "bin" }): string {
    const a = this.expr(e.l);
    const b = this.expr(e.r);
    const cede = this.cesora && this.ces.ceden.has(e);
    switch (e.op) {
      case "..":
        return cede ? `(yield* H.concatG(${a}, ${b}))` : `H.concat(${a}, ${b})`;
      case "==":
        return cede ? `(yield* H.eqG(${a}, ${b}))` : `H.eq(${a}, ${b})`;
      case "~=":
        return cede ? `!(yield* H.eqG(${a}, ${b}))` : `!H.eq(${a}, ${b})`;
      case "<":
        return cede ? `(yield* H.ltG(${a}, ${b}))` : `H.lt(${a}, ${b})`;
      case "<=":
        return cede ? `(yield* H.leG(${a}, ${b}))` : `H.le(${a}, ${b})`;
      case ">":
        return cede ? `(yield* H.ltG(${b}, ${a}))` : `H.lt(${b}, ${a})`;
      case ">=":
        return cede ? `(yield* H.leG(${b}, ${a}))` : `H.le(${b}, ${a})`;
      default:
        return cede
          ? `(yield* H.arithG(${jsString(e.op)}, ${a}, ${b}))`
          : `H.arith(${jsString(e.op)}, ${a}, ${b})`;
    }
  }

  /** Pista del origen de un valor, como `originHint` del walk-AST. */
  private hintFor(e: Expr): string {
    if (e.k === "var") {
      return this.lookup(e.name) !== null
        ? ` (local '${e.name}')`
        : ` (global '${e.name}')`;
    }
    if (e.k === "index" && e.key.k === "string") return ` (field '${e.key.v}')`;
    if (e.k === "index" && e.obj.k === "var") return ` (field '${e.obj.name}')`;
    return "";
  }

  private hint(e: Expr & { k: "index" }): string {
    const obj = e.obj;
    if (obj.k === "var") {
      return this.lookup(obj.name) !== null
        ? ` (local '${obj.name}')`
        : ` (global '${obj.name}')`;
    }
    if (obj.k === "index" && obj.key.k === "string") return ` (field '${obj.key.v}')`;
    return "";
  }

  /** Expresión Lua → JS que produce la lista de valores entera. */
  private multi(e: Expr): string {
    switch (e.k) {
      case "call": {
        const fn = this.expr(e.fn);
        const args = this.values(e.args);
        const hint = jsString(this.hintFor(e.fn));
        if (this.cesora && this.ces.ceden.has(e)) {
          return `(yield* H.apply(${fn}, ${args}, ${hint}))`;
        }
        return `H.call(${fn}, ${args}, ${hint})`;
      }
      case "method": {
        const obj = this.expr(e.obj);
        const args = this.values(e.args);
        if (this.cesora && this.ces.ceden.has(e)) {
          return `(yield* H.methodG(${obj}, ${jsString(e.name)}, ${args}))`;
        }
        return `H.method(${obj}, ${jsString(e.name)}, ${args})`;
      }
      case "vararg":
        return `H.rest(_$a, ${this.fns[this.fns.length - 1].params})`;
      default:
        return `[${this.expr(e)}]`;
    }
  }

  /** Lista de expresiones, con la regla de expansión del último elemento. */
  private values(exprs: Expr[]): string {
    if (!exprs.length) return "[]";
    const items = exprs.map((e) => this.expr(e));
    const last = exprs[exprs.length - 1];
    if (isMulti(last)) {
      return `H.list([${items.slice(0, -1).join(", ")}], ${this.multi(last)})`;
    }
    return `H.list([${items.join(", ")}], null)`;
  }

  // ----------------------------------------------------------- funciones

  /** `H.fn(nombre, (_$a) => { ... })`: una closure JS como valor-función Lua. */
  private func(f: ExprFunc, name: string): string {
    const visibles = new Map<string, string>();
    for (const scope of this.scopes) {
      for (const [nombre, id] of scope) visibles.set(nombre, id);
    }
    const libres = freeVariables(f);
    const necesitaEnv = this.debugFrames && libres.some((nombre) => !visibles.has(nombre) && nombre !== "_ENV");
    if (necesitaEnv && visibles.has("_ENV") && !libres.includes("_ENV")) libres.push("_ENV");
    const capturas = [...visibles]
      .filter(([nombre, id]) => libres.includes(nombre) && (this.debugFrames || this.celdas.has(id)))
      .map(([nombre, id]) => ({ nombre, id, captura: this.ident("cap") }));
    const envCapture = necesitaEnv && !visibles.has("_ENV") ? this.ident("env") : null;
    const envUpvalue = capturas.find(({ nombre }) => nombre === "_ENV")?.captura;
    const envAnterior = this.envSlotExpr;
    const savedLines = this.lines;
    const savedInd = this.ind;
    const savedBucles = this.bucles;
    const savedIdsMaquina = this.idsMaquina;
    const savedMaquinas = this.maquinas;
    const savedLocalScopeStart = this.localScopeStart;
    const cesoraAntes = this.cesora;
    const body: string[] = [];
    this.lines = body;
    this.ind = 0;
    this.bucles = [];
    this.idsMaquina = null;
    this.maquinas = [];
    if (envCapture) this.envSlotExpr = envCapture;
    else if (envUpvalue) this.envSlotExpr = envUpvalue;
    // Cuerpo generador sólo si el análisis de cesiones lo pide: un generador de
    // JS es ~10× más lento de arrancar, y lo que no puede llegar a
    // `coroutine.yield` no necesita serlo.
    this.cesora = this.ces.generadoras.has(f);
    this.analizar(f.body);
    this.openScope();
    for (const { nombre, captura } of capturas) {
      this.scopes[this.scopes.length - 1].set(nombre, captura);
      this.celdas.add(captura);
      if (this.debugFrames) this.upvalueSlots.add(captura);
    }
    this.openScope();
    this.localScopeStart = this.scopes.length - 1;
    this.fns.push({ params: f.params.length, temps: 0, ident: 0, name });
    this.emit("const _$t = [];");
    f.params.forEach((p, i) => {
      const id = this.bindName(p);
      this.emit(
        this.debugFrames
          ? `const ${id} = { value: _$a[${i}] ?? null, identity: {} };`
          : `let ${id} = _$a[${i}] ?? null;`,
      );
    });
    this.stats(f.body);
    this.fns.pop();
    this.closeScope();
    this.closeScope();
    this.lines = savedLines;
    this.ind = savedInd;
    this.bucles = savedBucles;
    this.idsMaquina = savedIdsMaquina;
    this.maquinas = savedMaquinas;
    this.localScopeStart = savedLocalScopeStart;
    this.envSlotExpr = envAnterior;
    const cesora = this.cesora;
    this.cesora = cesoraAntes;

    const texto = body.map((l) => "  " + l).join("\n");
    const cabecera = cesora
      ? `H.gfn(${jsString(name)}, function* (_$a) {`
      : `H.fn(${jsString(name)}, (_$a) => {`;
    const meta = `${jsString(this.chunkName)}, ${f.line}, ${f.lastLine}, ${f.params.length}, ${f.vararg}`;
    const upvalues = capturas.map(
      ({ nombre, captura }) => `{ name: ${jsString(nombre)}, slot: ${captura} }`,
    );
    if (envCapture) upvalues.push(`{ name: "_ENV", slot: ${envCapture} }`);
    const paramsLua = `[${f.params.map(jsString).join(", ")}]`;
    const activeLines = `[${this.debugFrames ? lineasFuncion(f.body).join(", ") : ""}]`;
    const debugMeta = this.debugFrames
      ? `, [${upvalues.join(", ")}], ${paramsLua}, ${activeLines}`
      : "";
    const taskMeta = this.ces.taskables.has(f)
      ? this.debugFrames ? ", true" : ", undefined, undefined, undefined, true"
      : "";
    const fn = `${cabecera}\n${texto}\n    return [];\n  }, ${meta}${debugMeta}${taskMeta})`;
    const params = [...capturas.map((x) => x.captura), ...(envCapture ? [envCapture] : [])];
    const args = [
      ...capturas.map(({ id }) => this.debugFrames ? `H.upvalueSlot(${id})` : id),
      ...(envCapture ? [`H.upvalueSlot(${envAnterior})`] : []),
    ];
    if (!params.length) return fn;
    return `((${params.join(", ")}) => ${fn})(${args.join(", ")})`;
  }
}

/** Traduce un chunk de Lua a un módulo ES con `export function main(H, args, environment)`. */
export function transpile(source: string, options: EmitOptions = {}): string {
  const chunkName = options.chunkName ?? "=cliente";
  const debugFrames = options.debugFrames ?? /\bdebug\b/.test(source);
  const dynamicCompile = options.dynamicCompile ?? false;
  let ast: Stat[];
  try {
    ast = parse(source);
  } catch (err) {
    if (err instanceof LuaError) throw new EmitError(`error de sintaxis: ${err.message}`, err.line);
    throw err;
  }
  // Primero el análisis de `coroutine.yield`: decide qué cuerpos salen
  // generador. Un chunk que no puede sostener una cesión se rechaza con su
  // línea, igual que cuando falta una traducción exacta.
  let ces: Cesiones;
  try {
    ces = analizarCesiones(ast, options.hostTaskWait ?? false);
  } catch (err) {
    if (err instanceof CesionRechazo) throw new EmitError(err.message, err.linea);
    throw err;
  }
  const t = new Translator(
    ces,
    chunkName,
    debugFrames,
    dynamicCompile,
    debugFrames ? "_$env" : "H.globalEnvSlot",
  );
  const body = t.program(ast);
  const cuerpo = debugFrames ? body.split("\n").map((line) => `  ${line}`).join("\n") : body;
  const marco = debugFrames
    ? [
        `  const _$frame = H.enterChunk(${jsString(chunkName)}, _$a, _$environment);`,
        "  const _$env = H.chunkEnvSlot(_$frame);",
        "  try {",
        cuerpo,
        "    return [];",
        "  } finally {",
        "    H.leaveChunk(_$frame);",
        "  }",
      ]
    : [cuerpo, "  return [];"];
  return [
    "/* Traducido de Lua por scripts/build-client.mjs — no editar a mano. */",
    `/* Chunk: ${chunkName.replace(/["\\]/g, "")} */`,
    "export function main(H, _$a, _$environment) {",
    ...marco,
    "}",
    "",
  ].join("\n");
}

export { Translator };
