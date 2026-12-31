/**
 * Análisis de alcanzabilidad de cesiones Lua y esperas gestionadas por el host.
 *
 * El traductor emite JavaScript con la pila nativa del motor, y `yield` sólo
 * puede suspender una pila si **cada** marco del camino es un generador de JS y
 * **cada** llamada del camino está escrita `yield*`. Este módulo recorre el AST
 * de un chunk y decide, para cada nodo de función, si tiene que salir
 * `function*`, y para cada nodo de llamada, si hay que delegar.
 *
 * # Las fichas
 *
 * No se sigue el valor de las variables sino su **procedencia**, con categorías
 * para lo que puede haber en un callo:
 *
 *  · `func` — una función del propio chunk, identificada por su nodo: se sabe si
 *    cede, y ahí hay que delegar;
 *  · `nat`  — una nativa del host (`print`, `table.insert`, `dom.query`,
 *    `coroutine.resume`…): nunca cede hacia nosotros;
 *  · `propaga` — `pcall` / `xpcall`: no ceden por sí, pero rellaman a un
 *    argumento y esa cesión **sí** sube (en el binario `lua_pcallk` es cedente);
 *  · `yld`  — `coroutine.yield`, la fuente de las coroutines estándar;
 *  · `await` — `task.await`, la fuente de una suspensión gestionada;
 *  · `data` — algo que no puede ser callable (números, cadenas, literales de
 *    tabla, aritmética, resultados de `tostring`…): llamarlo falla igual que en
 *    Lua;
 *  · `incierto` — parámetros, varargs, campos de tabla, receivers de método,
 *    globales que el chunk no declaró como función…
 *
 * Una llamada cede si su callo es `yld`, `await`, `incierto`, o una función marcada. Es
 * deliberadamente conservador: `incierto` produce generadores de más (más
 * lentos, nunca incorrectos) en vez de prometer algo que no se puede sostener.
 * Dos salidas de ese conservadurismo, ambas comprobadas contra el binario:
 *
 *  · el cuerpo del chunk no puede ser generador (el arranque llama a `main` en
 *    síncrono) y no hace falta: ahí `I.current` es el hilo principal y
 *    `coroutine.yield` comprueba justo eso, así que da el error de Lua en lugar
 *    de suspender, que es lo que hace el binario;
 *  · una función que usa `coroutine.yield` pasada a una API de callback C
 *    (`table.sort`, `string.gsub`) se llama en frontera no cedente, y el
 *    binario también da `attempt to yield across a C-call boundary`.
 *    `task.await` es distinto: el host gestiona sólo los callbacks de navegador
 *    que el emisor marca como taskables.
 *
 * # Lo que se rechaza
 *
 * `__index`, `__newindex`, `__call`, operadores, `__close` y `__pairs` pueden
 * ceder en Lua 5.4. El host los ejecuta por rutas generadoras; `__tostring`
 * sigue entrando por una frontera C no cedente, por lo que un posible `yield`
 * ahí se rechaza con el nombre del metamétodo, línea y procedencia.
 *
 * El análisis se apaga si el chunk no menciona `coroutine` ni `task.await`: sin
 * fuente de suspensión, el JavaScript sale como siempre (cuerpos síncronos,
 * cero generadores, cero coste).
 */

import type { Expr, ExprFunc, ExprTableField, Stat } from "./parser.ts";

/** El traductor no puede dar una traducción exacta. */
export class CesionRechazo extends Error {
  linea: number;
  constructor(message: string, linea = 0) {
    super(message);
    this.name = "CesionRechazo";
    this.linea = linea;
  }
}

export interface Cesiones {
  /** Nodos de función que deben emitirse como `function*`. */
  generadoras: Set<ExprFunc>;
  /** Funciones que pueden esperar una Future, para callbacks gestionados. */
  taskables: Set<ExprFunc>;
  /** Nodos de llamada (y bucles genéricos) que hay que escribir con `yield*`. */
  ceden: Set<Expr | Stat>;
  /** Si el chunk menciona `coroutine` (de los mensajes de rechazo). */
  hayCorutinas: boolean;
  hayTareas: boolean;
}

type Clase = "func" | "nat" | "propaga" | "data" | "tabla" | "incierto" | "yld" | "await" | "corolib" | "tasklib" | "globales";

interface Ficha {
  clase: Clase;
  /** id de la función del AST, cuando `clase === "func"`. */
  id: number;
  /** Cómo se llama esto en el fuente, para los mensajes. */
  texto: string;
}

const DATA: Ficha = { clase: "data", id: -1, texto: "un valor que no se puede llamar" };
/** Tabla del programa: no cede, pero sus campos pueden ser cualquier cosa. */
const TABLA: Ficha = { clase: "tabla", id: -1, texto: "una tabla del programa" };
const NAT: Ficha = { clase: "nat", id: -1, texto: "una nativa del host" };
const COROLIB: Ficha = { clase: "corolib", id: -1, texto: "la biblioteca coroutine" };
const TASKLIB: Ficha = { clase: "tasklib", id: -1, texto: "la biblioteca task" };
const GLOBALES: Ficha = { clase: "globales", id: -1, texto: "la tabla global _G" };
const INC: Ficha = { clase: "incierto", id: -1, texto: "un valor de procedencia incierta" };
const YLD: Ficha = { clase: "yld", id: -1, texto: "coroutine.yield" };
const AWAIT: Ficha = { clase: "await", id: -1, texto: "task.await" };

/** Globales del host que son nativas, o bibliotecas de nativas. */
const NATIVAS = new Set([
  "print", "type", "tostring", "tonumber", "pairs", "ipairs", "next", "rawget",
  "rawset", "rawequal", "rawlen", "select", "setmetatable", "getmetatable",
  "assert", "error", "pcall", "xpcall", "unpack", "os", "io", "string",
  "table", "math", "utf8", "coroutine", "dom", "timer", "sound", "store",
  "ventana", "win", "task", "_G", "_VERSION",
]);

/** Nativas que rellaman a un argumento dejando subir su cesión. */
const PROPAGAN = new Set(["pcall", "xpcall"]);

/**
 * Nombres cuya llamada devuelve iteradores que no ceden: `ipairs` da un
 * iterador nativo y `coroutine.wrap` una reanudadora. `pairs` queda fuera porque
 * su `__pairs` puede ceder y devolver un iterador Lua que también ceda.
 */
const DEVUELVE_ITERADOR = new Set(["ipairs", "gmatch", "lines", "wrap", "next"]);

/** Nombres cuya llamada devuelve algo que no puede ser una función. */
const DEVUELVE_DATA = new Set([
  "create", "status", "running", "isyieldable", "close", "resume", "concat",
  "insert", "remove", "sort", "move", "pack", "format", "rep", "sub", "byte",
  "char", "len", "upper", "lower", "reverse", "find", "match", "gsub", "split",
  "time", "clock", "date", "difftime", "floor", "ceil", "abs", "sqrt", "max",
  "min", "sin", "cos", "tan", "exp", "log", "fmod", "pow", "offset", "codepoint",
  "tostring", "type", "tonumber", "error", "query", "all", "body", "point",
  "on", "ready", "active", "hidden", "selection", "log", "after", "every",
  "clear", "play", "stop", "playing", "volume", "get", "set",
]);

/** Campos de metatabla que el host llama en frontera C. */
const METAMETODOS = new Set([
  "__index", "__newindex", "__call", "__len", "__eq", "__lt", "__le",
  "__concat", "__tostring", "__pairs", "__add", "__sub", "__mul", "__div",
  "__idiv", "__mod", "__pow", "__unm", "__bnot", "__band", "__bor", "__bxor",
  "__shl", "__shr",
]);

interface Sitio {
  /** Nodo que hay que marcar en el traductor. */
  nodo: Expr | Stat;
  /** Qué hay en el callo. */
  resuelto: Ficha;
  /** Qué hay en los argumentos (para `pcall`). */
  args: Ficha[];
  /** Función del AST que lo contiene (-1 = cuerpo del chunk). */
  fn: number;
  linea: number;
}

function nombreDe(e: Expr): string | null {
  if (e.k === "var") return e.name;
  if (e.k === "index" && e.key.k === "string") return e.key.v;
  if (e.k === "paren") return nombreDe(e.e);
  return null;
}

/** Expresión como texto corto, para los mensajes de rechazo. */
function textoDe(e: Expr): string {
  if (e.k === "var") return e.name;
  if (e.k === "func") return "una función anónima";
  if (e.k === "index") {
    const k = e.key.k === "string" ? `.${e.key.v}` : "[…]";
    return `${textoDe(e.obj)}${k}`;
  }
  if (e.k === "call") return `${nombreDe(e.fn) ?? "…"}()`;
  if (e.k === "method") return `${nombreDe(e.obj) ?? "…"}()`;
  if (e.k === "vararg") return "...";
  if (e.k === "paren") return textoDe(e.e);
  return "un valor";
}

class Buscador {
  private readonly hostTaskWait: boolean;
  constructor(hostTaskWait = false) { this.hostTaskWait = hostTaskWait; }
  /** Ámbitos de Lua en curso: nombre local → ficha. */
  private pila: Map<string, Ficha>[] = [];
  /** Globales a las que el chunk asigna algo. */
  private g = new Map<string, Ficha>();
  private funciones: ExprFunc[] = [];
  private ids = new Map<ExprFunc, number>();
  private nombres: string[] = [];
  private sitios: Sitio[] = [];
  private dudosos: { key: string; linea: number; ficha: Ficha }[] = [];
  private enFunc = -1;
  private enLinea = 0;
  hayCorutinas = false;
  hayTareas = false;

  // ------------------------------------------------------------ fichas

  private ambito(): Map<string, Ficha> {
    return this.pila[this.pila.length - 1];
  }

  private abrir(): void {
    this.pila.push(new Map());
  }

  private cerrar(): void {
    this.pila.pop();
  }

  private mirar(name: string): Ficha | null {
    for (let i = this.pila.length - 1; i >= 0; i--) {
      const h = this.pila[i].get(name);
      if (h !== undefined) return h;
    }
    return this.g.get(name) ?? null;
  }

  private global(name: string): Ficha {
    const asignada = this.g.get(name);
    if (asignada !== undefined) return asignada;
    if (name === "pairs") return { clase: "incierto", id: -1, texto: "pairs" };
    if (name === "coroutine") {
      this.hayCorutinas = true;
      return COROLIB;
    }
    if (name === "_G") return GLOBALES;
    if (name === "task") return TASKLIB;
    if (name === "yield") {
      this.hayCorutinas = true;
      return YLD;
    }
    if (NATIVAS.has(name)) {
      return PROPAGAN.has(name) ? { clase: "propaga", id: -1, texto: name } : NAT;
    }
    return { clase: "incierto", id: -1, texto: `la global '${name}'` };
  }

  private registrar(nodo: ExprFunc, nombre: string): number {
    let id = this.ids.get(nodo);
    if (id === undefined) {
      id = this.funciones.length;
      this.funciones.push(nodo);
      this.ids.set(nodo, id);
      this.nombres.push(nombre);
    } else if (nombre && this.nombres[id] === "?") {
      this.nombres[id] = nombre;
    }
    return id;
  }

  private func(id: number, texto: string): Ficha {
    return { clase: "func", id, texto };
  }

  private posibleCesion(nodo: Expr | Stat): void {
    if (this.enFunc < 0) return;
    this.sitios.push({
      nodo,
      resuelto: INC,
      args: [],
      fn: this.enFunc,
      linea: this.enLinea,
    });
  }

  /** Bautiza una función registrada como literal, cuando se le pone nombre. */
  private bautiza(h: Ficha, nombre: string): void {
    if (h.clase === "func" && h.id >= 0 && (this.nombres[h.id] === "?" || !this.nombres[h.id])) {
      this.nombres[h.id] = nombre;
    }
  }

  /** Qué puede haber en el valor de `e`; de paso registra los sitios de llamada. */
  private ficha(e: Expr): Ficha {
    switch (e.k) {
      case "paren":
        return this.ficha(e.e);
      case "nil":
      case "true":
      case "false":
      case "number":
      case "string":
        return DATA;
      case "func": {
        const id = this.registrar(e, "?");
        this.cuerpo(e, id);
        return this.func(id, "una función anónima");
      }
      case "var": {
        const previa = this.mirar(e.name);
        if (previa !== null) return previa;
        return this.global(e.name);
      }
      case "vararg":
        return { clase: "incierto", id: -1, texto: "los varargs" };
      case "index": {
        const clave = e.key.k === "string" ? e.key.v : null;
        const base = this.ficha(e.obj);
        this.ficha(e.key);
        this.posibleCesion(e);
        if (base.clase === "corolib") {
          this.hayCorutinas = true;
          if (clave === "yield") return YLD;
          return clave === null ? INC : NAT;
        }
        if (base.clase === "tasklib") {
          if (clave === "await" || (clave === "wait" && this.hostTaskWait)) {
            this.hayTareas = true;
            return AWAIT;
          }
          if (clave === null) {
            this.hayTareas = true;
            return INC;
          }
          return NAT;
        }
        if (base.clase === "globales") {
          if (clave === null) this.hayCorutinas = true;
          return clave === null ? INC : this.global(clave);
        }
        if (clave !== null && e.obj.k === "var" && this.mirar(e.obj.name) === null) {
          if (e.obj.name === "coroutine") {
            this.hayCorutinas = true;
            if (clave === "yield") return YLD;
            return NAT;
          }
          if (NATIVAS.has(e.obj.name)) return NAT;
        }
        // Una tabla del programa si tiene campos: `T.prod` puede ser lo que sea
        // (aqui cae la funcion que cede de `T.prod()`), y una tabla que no es
        // del programa menos aun. Solo los valores que no admiten campos
        // (numero, cadena, nil) dan `data` seguro.
        if (base.clase === "data") return DATA;
        return { clase: "incierto", id: -1, texto: `el campo ${textoDe(e)}` };
      }
      case "un":
        this.ficha(e.e);
        if (e.op !== "not") this.posibleCesion(e);
        return INC;
      case "bin":
        this.ficha(e.l);
        this.ficha(e.r);
        this.posibleCesion(e);
        return INC;
      case "and":
      case "or": {
        const l = this.ficha(e.l);
        const r = this.ficha(e.r);
        if (l.clase === r.clase && l.id === r.id) return l;
        return INC;
      }
      case "table": {
        this.tabla(e.items);
        return TABLA;
      }
      case "call": {
        const callo = this.ficha(e.fn);
        const args = e.args.map((a) => this.ficha(a));
        this.sitios.push({
          nodo: e,
          resuelto: callo,
          args,
          fn: this.enFunc,
          linea: this.enLinea,
        });
        return this.resultado(e.fn, callo);
      }
      case "method": {
        const obj = this.ficha(e.obj);
        const args = e.args.map((a) => this.ficha(a));
        this.sitios.push({
          nodo: e,
          resuelto: { clase: "incierto", id: -1, texto: `el método ${textoDe(e.obj)}:${e.name}` },
          args: [obj, ...args],
          fn: this.enFunc,
          linea: this.enLinea,
        });
        return INC;
      }
    }
    return INC;
  }

  /** De dónde sale el resultado de una llamada ya clasificada. */
  private resultado(callo: Expr, h: Ficha): Ficha {
    const nombre = nombreDe(callo);
    if (nombre !== null && DEVUELVE_ITERADOR.has(nombre)) {
      return { clase: "incierto", id: -1, texto: `el iterador de ${nombre}()` };
    }
    if (h.clase === "nat" && nombre !== null && DEVUELVE_DATA.has(nombre)) return DATA;
    if (h.clase === "yld") return { clase: "incierto", id: -1, texto: "lo que se envíe a resume()" };
    if (h.clase === "func") return { clase: "incierto", id: -1, texto: `lo que devuelva ${h.texto}` };
    return INC;
  }

  // ------------------------------------------------------------ tablas

  private tabla(items: ExprTableField[]): void {
    for (const item of items) {
      const v = this.ficha(item.value);
      if (item.key !== null && item.key.k === "string" && METAMETODOS.has(item.key.v)) {
        this.dudoso(item.key.v, v, this.enLinea);
      }
    }
  }

  /** Se anota: la decisión depende del punto fijo, todavía no se sabe. */
  private dudoso(key: string, v: Ficha, linea: number): void {
    // Una tabla tampoco puede ceder por si misma: sus campos ya se miraron al
    // construirla, y un metametodo apuntando a una tabla es lo normal.
    if (v.clase === "data" || v.clase === "nat" || v.clase === "tabla") return;
    this.dudosos.push({ key, linea, ficha: v });
  }

  // -------------------------------------------------------- sentencias

  private bloque(lista: Stat[]): void {
    this.abrir();
    for (const s of lista) this.stat(s);
    this.cerrar();
  }

  private stat(s: Stat): void {
    this.enLinea = (s as { line?: number }).line ?? this.enLinea;
    switch (s.k) {
      case "local": {
        const srcs = s.exprs.map((x) => this.ficha(x));
        if (s.attribs.includes("close") && this.enFunc >= 0) {
          // Un `<close>` llama automáticamente a `__close` durante el finally.
          // Esa llamada puede ceder, aunque no aparezca como llamada explícita
          // en el AST; se propaga igual que cualquier llamada de procedencia
          // incierta para mantener generadora toda la pila que la contiene.
          this.sitios.push({
            nodo: s,
            resuelto: INC,
            args: [],
            fn: this.enFunc,
            linea: s.line,
          });
        }
        s.names.forEach((name, i) => {
          // Lo que sobre de la lista de valores es nil; el último valor puede
          // expandirse, así que se propaga a los nombres que queden a su
          // derecha (todos con la misma ficha, que es lo conservador).
          const h = srcs.length ? srcs[Math.min(i, srcs.length - 1)] : DATA;
          this.bautiza(h, name);
          this.ambito().set(name, h);
        });
        return;
      }
      case "assign": {
        const srcs = s.exprs.map((x) => this.ficha(x));
        s.targets.forEach((t, i) => {
          const h = srcs[Math.min(i, Math.max(srcs.length - 1, 0))] ?? DATA;
          if (t.k === "var") {
            this.bautiza(h, t.name);
            if (this.pila.some((p) => p.has(t.name))) this.ambito().set(t.name, h);
            else this.g.set(t.name, h);
            return;
          }
          if (t.k === "index") {
            this.ficha(t.obj);
            this.ficha(t.key);
            this.posibleCesion(s);
            if (t.key.k === "string" && METAMETODOS.has(t.key.v)) {
              this.dudoso(t.key.v, h, s.line);
            }
            return;
          }
          this.ficha(t);
        });
        return;
      }
      case "call":
        this.ficha(s.e);
        return;
      case "do":
        this.bloque(s.body);
        return;
      case "while":
        this.ficha(s.cond);
        this.bloque(s.body);
        return;
      case "repeat":
        this.bloque(s.body);
        this.ficha(s.cond);
        return;
      case "if":
        for (const b of s.branches) {
          this.ficha(b.cond);
          this.bloque(b.body);
        }
        if (s.orelse) this.bloque(s.orelse);
        return;
      case "fornum":
        this.ficha(s.from);
        this.ficha(s.to);
        if (s.step) this.ficha(s.step);
        this.abrir();
        this.ambito().set(s.name, { clase: "data", id: -1, texto: s.name });
        for (const x of s.body) this.stat(x);
        this.cerrar();
        return;
      case "forin": {
        // El bucle llama al iterador en cada vuelta: ése es el sitio que hay
        // que sostener, y va con el nodo de la sentencia.
        const primera = s.exprs.length ? s.exprs[0] : null;
        const iter = primera ? this.ficha(primera) : DATA;
        for (let i = 1; i < s.exprs.length; i++) this.ficha(s.exprs[i]);
        // Los iteradores nativos conocidos no ceden. `pairs` no está en esta
        // lista: `__pairs` puede ceder y devolver un iterador Lua cedente.
        const nombre = primera ? nombreDe(primera.k === "call" ? primera.fn : primera) : null;
        const seguro = nombre !== null && (DEVUELVE_ITERADOR.has(nombre) || DEVUELVE_DATA.has(nombre));
        this.sitios.push({
          nodo: s,
          resuelto: seguro ? DATA : { clase: "incierto", id: -1, texto: `el iterador ${iter.texto}` },
          args: [],
          fn: this.enFunc,
          linea: s.line,
        });
        this.abrir();
        for (const n of s.names) this.ambito().set(n, INC);
        for (const x of s.body) this.stat(x);
        this.cerrar();
        return;
      }
      case "funcdecl": {
        const nombre = nombreDe(s.target) ?? "?";
        const id = this.registrar(s.func, nombre);
        const h = this.func(id, nombre);
        this.bautiza(h, nombre);
        if (s.target.k === "var") {
          const nombre = s.target.name;
          if (this.pila.some((p) => p.has(nombre))) this.ambito().set(nombre, h);
          else this.g.set(nombre, h);
        } else if (s.target.k === "index") {
          const obj = s.target.obj;
          const key = s.target.key;
          this.ficha(obj);
          this.ficha(key);
          this.posibleCesion(s);
          if (key.k === "string" && METAMETODOS.has(key.v)) {
            this.dudoso(key.v, h, s.line);
          }
        }
        this.cuerpo(s.func, id);
        return;
      }
      case "return":
        for (const x of s.exprs) this.ficha(x);
        return;
      case "break":
      case "goto":
      case "label":
        return;
    }
  }

  private cuerpo(f: ExprFunc, id: number): void {
    const antesFn = this.enFunc;
    const antesLinea = this.enLinea;
    this.enFunc = id;
    this.abrir();
    for (const p of f.params) this.ambito().set(p, { clase: "incierto", id: -1, texto: `el parámetro '${p}'` });
    for (const s of f.body) this.stat(s);
    this.cerrar();
    this.enFunc = antesFn;
    this.enLinea = antesLinea;
  }

  /** Nombre con el que el chunk conoce a una función. */
  private nombreDe(id: number, texto: string): string {
    const n = id >= 0 ? this.nombres[id] : "?";
    return n && n !== "?" ? `'${n}'` : texto || "una función anónima";
  }

  raiz(stats: Stat[]): void {
    this.abrir();
    for (const s of stats) this.stat(s);
    this.cerrar();
  }

  // ----------------------------------------------------------- decisión

  /** Punto fijo: qué funciones pueden ceder, y qué sitios hay que delegar. */
  resolver(): { generadoras: Set<ExprFunc>; taskables: Set<ExprFunc>; ceden: Set<Expr | Stat> } {
    const Y = new Set<number>();
    const A = new Set<number>();
    const puedeCeder = (h: Ficha): boolean =>
      h.clase === "yld" || h.clase === "await" || h.clase === "incierto" || h.clase === "tabla" ||
      (h.clase === "func" && Y.has(h.id));
    const puedeEsperar = (h: Ficha): boolean =>
      h.clase === "await" || (h.clase === "func" && A.has(h.id));
    const cede = (s: Sitio): boolean => {
      const r = s.resuelto;
      // Llamar a una tabla pasa por `__call`, y ahi tambien puede haber algo
      // que cede: se trata como callo incierto.
      if (r.clase === "yld" || r.clase === "await" || r.clase === "incierto" || r.clase === "tabla") return true;
      if (r.clase === "func") return Y.has(r.id);
      if (r.clase === "propaga") return s.args.some(puedeCeder);
      return false; // nat, data
    };
    const espera = (s: Sitio): boolean => {
      const r = s.resuelto;
      if (r.clase === "await") return true;
      if (r.clase === "func") return A.has(r.id);
      return r.clase === "propaga" && s.args.some(puedeEsperar);
    };
    for (;;) {
      let cambio = false;
      for (const s of this.sitios) {
        if (cede(s) && s.fn >= 0 && !Y.has(s.fn)) {
          Y.add(s.fn);
          cambio = true;
        }
        if (espera(s) && s.fn >= 0 && !A.has(s.fn)) {
          A.add(s.fn);
          cambio = true;
        }
      }
      if (!cambio) break;
    }
    const generadoras = new Set<ExprFunc>();
    for (const id of Y) generadoras.add(this.funciones[id]);
    const taskables = new Set<ExprFunc>();
    for (const id of A) taskables.add(this.funciones[id]);
    const ceden = new Set<Expr | Stat>();
    for (const s of this.sitios) if (cede(s)) ceden.add(s.nodo);

    // Los metamétodos con ruta cedente usan las variantes generadoras del host.
    // `__tostring` todavía llega desde una API C no cedente.
    if (Y.size > 0) {
      const noCedentes = new Set(["__tostring"]);
      const malo = this.dudosos.find(
        (d) => noCedentes.has(d.key) &&
          (d.ficha.clase === "yld" || d.ficha.clase === "incierto" || d.ficha.clase === "propaga" ||
            (d.ficha.clase === "func" && Y.has(d.ficha.id))),
      );
      if (malo) {
        const origen =
          malo.ficha.clase === "func"
            ? this.nombreDe(malo.ficha.id, malo.ficha.texto)
            : malo.ficha.texto;
        throw new CesionRechazo(
          `el metamétodo '${malo.key}' (línea ${malo.linea}) puede quedar con algo que cede: ${origen}. ` +
            "El traductor llama a los metamétodos en frontera C y ahí un `yield` no puede suspender la " +
            "corutina: saca la función del metamétodo, o deja ese chunk en modo interpretado.",
          malo.linea,
        );
      }
    }
    return { generadoras, taskables, ceden };
  }
}

/**
 * Analiza un chunk. `stats` es su lista de sentencias de nivel de chunk.
 *
 * @throws CesionRechazo si una función que cede puede acabar en un metamétodo.
 */
export function analizarCesiones(stats: Stat[], hostTaskWait = false): Cesiones {
  const b = new Buscador(hostTaskWait);
  b.raiz(stats);
  if (!b.hayCorutinas && !b.hayTareas) {
    return { generadoras: new Set(), taskables: new Set(), ceden: new Set(), hayCorutinas: false, hayTareas: false };
  }
  const r = b.resolver();
  return { ...r, hayCorutinas: b.hayCorutinas, hayTareas: b.hayTareas };
}
