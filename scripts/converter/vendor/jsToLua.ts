/**
 * Traductor JavaScript → Lua.
 *
 * `emit.ts` hace el camino inverso (Lua → JavaScript, para que el navegador
 * ejecute Lua sin intérprete). Éste traduce JavaScript a Lua, que es lo que
 * hace falta para poder *trabajar* en Lua sobre código que llegó de JavaScript.
 *
 * ## El modelo de valores
 *
 * Lua parte los números en entero y flotante; JavaScript tiene uno solo (un
 * doble). Para que el traducido sea JavaScript de verdad, la aritmética no se
 * emite nunca tal cual: pasa por `J.*`, que aplica el estándar (división
 * siempre flotante, resto con el signo del dividendo, enteros que se vuelven
 * flotantes al salir de 2^53, `+` que concatena si alguno de los dos es
 * cadena). La verdad también: `if (x)` no puede ser `if x` en Lua porque `0` y
 * `""` son verdaderos allí y falsos aquí, así que sale `J.t(x)`.
 *
 * Los arreglos de JavaScript son tablas Lua indexadas **desde 0** con un campo
 * `n`, para que `a[0]` se traduzca sin desplazar nada y el Lua generado siga
 * pareciendo JavaScript. Los objetos son tablas normales. Las cadenas son
 * cadenas, pero con longitud e índices en puntos de código UTF-8, como JS.
 *
 * ## Lo que se rechaza, con línea
 *
 * `import`/`export`, `await` de nivel superior, `for await`, generadores `async`,
 * `function*`/`yield`, expresiones
 * regulares, `this` fuera de un método, `arguments`, `with`, `eval`, plantillas
 * etiquetadas, accesores `get`/`set`, `debugger`, y `break`/`continue` dentro
 * de un bloque `try` (no hay dónde apoyarlos: el `try` se traduce con `pcall`,
 * que corta la pila). Ninguno se aproxima: se niega y se dice qué hacer.
 *
 * ## Límites conocidos del modelo (documentados, no ocultos)
 *
 * - `null` y `undefined` se juntan en `nil`. El prelude no puede distinguirlos
 *   y `J.tipoDe(nil)` dice `"undefined"`. Un programa que haga
 *   `x === null` sobre algo que puede ser `undefined` se comporta igual, pero
 *   `J.str(null)` da `"undefined"` en vez de `"null"`.
 * - El orden de `for-in` y `Object.keys` sí se respeta (el prelude guarda el
 *   orden de inserción), pero `J.pertenece` sobre claves añadidas con
 *   `J.escribe` depende de la tabla base.
 * - Los errores de Lua traen su propio texto: `J.errorAJS` quita el prefijo de
 *   posición, pero el mensaje interno no es idéntico al de V8.
 */

import {resolveHostRegexLiteral,type HostRegexProfile} from './hostRegexProfile.ts';
import type { JClass, JExpr, JFn, JPat, JProgram, JStat } from "./jsParser.ts";
import { marcarAmbitos, type Marca, type NamedFunctionReference } from "./jsScopes.ts";
import { textoDeLlamada } from "./jsCallText.ts";

export class TraductorError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(line > 0 ? `${message} (línea ${line})` : message);
    this.name = "TraductorError";
    this.line = line;
  }
}

/** Palabras que Lua reserva y JavaScript no: hay que renombrarlas. */
const RESERVADAS = new Set([
  "and", "break", "do", "else", "elseif", "end", "false", "for", "function", "goto",
  "if", "in", "local", "nil", "not", "or", "repeat", "return", "then", "true",
  "until", "while", "self",
  // Lua primitives emitted by this compiler must not be shadowed by guest names.
  "type", "error", "pcall", "table", "select",
]);

/** Propiedades que en JavaScript son método y no deben leerse como valor. */
const PISTA_METODOS_ARR = new Set([
  "map", "filter", "forEach", "reduce", "slice", "join", "push", "pop", "indexOf",
  "includes", "concat", "find", "some", "every", "sort", "reverse", "at", "flat",
]);
const PISTA_CADENA = new Set([
  "toUpperCase", "toLowerCase", "trim", "trimStart", "trimEnd", "split", "join",
  "toString", "toFixed", "padStart", "padEnd", "charAt", "replace", "replaceAll", "concat",
]);
const PISTA_ARREGLO = new Set(["map", "filter", "slice", "split", "concat", "sort", "reverse", "keys", "values", "entries", "from", "of", "flat"]);
const PISTA_NUM = new Set(["length", "size", "indexOf", "lastIndexOf", "charCodeAt", "codePointAt", "search", "valueOf", "round", "floor", "ceil", "abs", "max", "min", "pow", "sqrt", "random"]);

type Pista = "str" | "num" | "arr" | "obj" | "fn" | "bool" | "?" | "nil" | "J.NULO";

interface MarcoBucle {
  /** Etiqueta Lua a la que salta `break` (o null: se usa la palabra `break`). */
  ruptura: string | null;
  /** Etiqueta Lua de fin de iteración para `continue`. */
  sigue: string;
  dentroTry: boolean;
}

export interface OpcionesTraduccion {
  /** Incluir el prelude al principio del Lua generado. */
  prelude?: string | null;
  /** Extensión lua/jsrt-async.lua, necesaria sólo cuando el resultado usa promesas. */
  preludeAsync?: string | null;
  /** Permit the explicitly installed async host adapter for timers and buffered fetch. */
  hostAsync?: boolean;
  /** Only the two exact literal data operations of this explicit host profile. */
  hostRegexProfile?: HostRegexProfile;
  /** Opt-in host profile: all function-local var bindings and direct function declarations are hoisted. */
  hostFunctionScope?: boolean;
}

export interface Resultado {
  lua: string;
  renombrados: Array<{ de: string; a: string }>;
  lineas: number;
  requiereAsync: boolean;
  requiereHostAsync: boolean;
  requiereHostRegex: boolean;
}

export function traducir(programa: JProgram, opciones: OpcionesTraduccion = {}): Resultado {
  const t = new Traductor();
  t.permiteHostAsync = opciones.hostAsync === true;
  t.hostRegexProfile=opciones.hostRegexProfile;
  t.functionScopedHost=opciones.hostFunctionScope===true;
  t.registrarMarcas(marcarAmbitos(programa.body, t.globales,t.namedReferences,t.unboundWrites));
  t.prohibidoPrimeraPasada(programa.body);
  t.registrarNombres(programa.body);
  if (t.usaMicrotareas) t.linea('if type(J) ~= "table" or type(J.asincrona) ~= "function" then error("este programa requiere lua/jsrt.lua y lua/jsrt-async.lua", 0) end;');
  if(t.usaHostRegex)t.linea('if type(J) ~= "table" or type(J.regexLiteral) ~= "function" then error("este programa requiere el host regex de perfil explícito", 0) end;');
  if (t.usaHostAsync) t.linea('if not J.asyncHostInstalled() then error("este programa requiere instalar un host async", 0) end;');
  t.sentencias(programa.body,t.hoistMappedVars(programa.body));
  if (t.usaMicrotareas) t.linea("J.drainMicrotasks();");
  const cuerpo = t.lineas.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
  const prefijos = [opciones.prelude, t.usaMicrotareas ? opciones.preludeAsync : null].filter((p): p is string => !!p);
  const lua = [...prefijos, cuerpo].join("\n\n");
  return { lua, renombrados: t.renombrados, lineas: lua.split("\n").length, requiereAsync: t.usaMicrotareas, requiereHostAsync: t.usaHostAsync, requiereHostRegex:t.usaHostRegex };
}

class Traductor {
  lineas: string[] = [];
  nivel = 0;
  renombrados: Array<{ de: string; a: string }> = [];
  usaMicrotareas = false;
  usaHostAsync = false;
  permiteHostAsync = false;
  hostRegexProfile?:HostRegexProfile;
  functionScopedHost=false;
  usaHostRegex=false;
  globales = new Set<object>();
  namedReferences=new Map<object,NamedFunctionReference>();
  unboundWrites=new Set<object>();
  private mappedFunctionScopes:Array<Set<JFn>>=[];
  private selfNames=new Map<JFn,string>();
  private renombre = new Map<string, string>();
  /**
   * Nombres que se resuelven a otra variable de Lua mientras dura un tramo de
   * emisión. Lo usa `for (let i …)`: la cabecera (init, test, update) habla del
   * contador de fuera y el cuerpo, de la copia por iteración.
   */
  private alias = new Map<string, string>();
  private usados = new Set<string>();
  /**
   * Lecturas que en JavaScript lanzan pero cuyo Lua, escrito sin más, lee un
   * `nil`: nombre no declarado y variable en zona muerta temporal. Las pone
   * `jsScopes.ts`, que es el único que ve los ámbitos.
   */
  private marcasAmbito = new Map<object, Marca>();
  private contador = 0;
  /** Ámbitos de función: `var` hoisted + banderas del cuerpo actual. */
  private pilas: Array<{ vars: Map<string, string>; constName: string | null }> = [{ vars: new Map(), constName: null }];
  private bucles: MarcoBucle[] = [];
  private enTry = 0;
  private pistaVars = new Map<string, Pista>();
  private selfActual = false;
  /** Nombre de la clase en curso, para `super`. */
  private claseActual: string | null = null;

  // ---------------------------------------------------------- utilidades

  /**
   * Los identifiers del fuente van a `usados` antes de emitir, para que
   * `nueva()` no los pise. Un temporal que coincida con una variable del
   * programa produce Lua válido que declara otra cosa: la prueba falla con
   * salida distinta y la causa queda cinco líneas más arriba.
   */
  registrarMarcas(m: Map<object, Marca>): void {
    this.marcasAmbito = m;
  }

  registrarNombres(n: unknown): void {
    if (Array.isArray(n)) {
      for (const x of n) this.registrarNombres(x);
      return;
    }
    if (n === null || typeof n !== "object") return;
    for (const [clave, valor] of Object.entries(n as Record<string, unknown>)) {
      if ((clave === "name" || clave === "id") && typeof valor === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(valor)) {
        this.usados.add(valor);
      } else {
        this.registrarNombres(valor);
      }
    }
  }

  /**
   * Nombre temporal. Se comprueba contra los identifiers del programa: si el
   * traductor mintara `p1` y el fuente tuviera una variable `p1`, el Lua
   * generado sería válido pero declararía otra cosa, y el fallo saldría como
   * salida distinta en cualquier prueba, lejos de su causa.
   */
  nueva(prefix: string): string {
    for (;;) {
      this.contador++;
      const nombre = `${prefix}${this.contador}`;
      if (!this.usados.has(nombre)) {
        this.usados.add(nombre);
        return nombre;
      }
    }
  }

  linea(texto: string): void {
    // Lua no usa punto y coma obligatorio, así que una sentencia que empieza
    // con `(` se funde con la anterior: `dofile("x")\n(f)(a)` es una llamada a
    // lo que devolvió dofile. El envoltorio de `(function() … end)()` que
    // producen `++`, `||` o el ternario cae justo en ese caso, y sólo en
    // posición de sentencia, así que aquí se corta con un `;` vacío.
    if (texto.startsWith("(")) texto = ";" + texto;
    this.lineas.push(texto === "" ? "" : "  ".repeat(this.nivel) + texto);
  }

  private needsNameMapping(n:string):boolean{return !/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)||RESERVADAS.has(n);}
  nombreDe(n: string): string {
    const alias = this.alias.get(n);
    if (alias) return alias;
    if(!this.needsNameMapping(n))return n;
    let alterno=this.renombre.get(n);
    if(!alterno){
      const base=/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)?"js_"+n:null;
      alterno=base&&!this.usados.has(base)&&!RESERVADAS.has(base)?base:this.nueva("jsid");
      this.usados.add(alterno);this.renombre.set(n,alterno);this.renombrados.push({de:n,a:alterno});
    }
    return alterno;
  }

  cadenaLua(s: string): string {
    let out = '"';
    for (const ch of s) {
      if (ch === '"') out += '\\"';
      else if (ch === "\\") out += "\\\\";
      else if (ch === "\n") out += "\\n";
      else if (ch === "\r") out += "\\r";
      else if (ch === "\t") out += "\\t";
      else if (ch === "\0") out += "\\0";
      else out += ch;
    }
    return out + '"';
  }

  /** Clave de tabla: `a = …` cuando puede ser nombre, `["a b"] = …` si no. */
  clave(nombre: string): string {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(nombre) && !RESERVADAS.has(nombre)) return nombre;
    return `[${this.cadenaLua(nombre)}]`;
  }

  prohibidoPrimeraPasada(body: JStat[]): void {
    const ver = (n: unknown, raiz: boolean, asinc = false): void => {
      if (!n || typeof n !== "object") return;
      const o = n as Record<string, unknown>;
      const linea = (o.line as number) ?? 0;
      if (o.k === "seqTag") {
        const nombres: Record<string, string> = {
          await: asinc ? "" : "`await` fuera de una función async (incluido nivel superior)",
          yield: "`yield`: en Lua son coroutine.create / coroutine.yield",
          yield0: "`yield` sin valor",
          tagged: "una plantilla etiquetada",
          newtarget: "`new.target`",

        };
        if (o.tag === "await") this.usaMicrotareas = true;
        const q = nombres[o.tag as string];
        if (q) throw new TraductorError(`no se puede traducir ${q}`, linea);
      }
      if(o.k==="regex"){if(!resolveHostRegexLiteral(this.hostRegexProfile,o.src,o.flags))throw new TraductorError("una expresión regular: los patrones de Lua no son los de JavaScript",linea);this.usaHostRegex=true;}
      if (o.k === "fn") {
        if (o.generator) throw new TraductorError(o.async ? "generadores async y `yield`: todavía no soportados" : "`function*`: usa coroutine en Lua", linea);
        if (o.async) this.usaMicrotareas = true;
        if (o.usaArguments) throw new TraductorError("`arguments`: usa `...` (varargs) en Lua", linea);
      }
      if (o.k === "member") {
        const obj = o.obj as JExpr, prop = o.prop as JExpr;
        if (obj.k === "name" && obj.name === "Promise" && this.globales.has(obj) && prop.k === "str" &&
            ["all", "allSettled", "race", "any", "withResolvers", "try"].includes(prop.v)) {
          throw new TraductorError(`Promise.${prop.v}: todavía no soportado`, linea);
        }
      }
      if (o.k === "call") {
        const c = o.callee as JExpr;
        if (c.k === "name" && this.marcasAmbito.get(c) === "noDeclerada" && ["setImmediate", "requestAnimationFrame"].includes(c.name)) {
          throw new TraductorError(`${c.name}: las operaciones asíncronas de host necesitan un event loop externo`, linea);
        }
      }
      if (o.k === "forof" && o.await) throw new TraductorError("`for await`: iteradores asíncronos todavía no soportados", linea);
      if (o.k === "name" && this.globales.has(o) && typeof o.name === "string" && ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch", "XMLHttpRequest"].includes(o.name)) {
        if (!this.permiteHostAsync) throw new TraductorError(`${o.name}: las operaciones asíncronas de host necesitan un event loop externo`, linea);
        this.usaHostAsync = true;
        this.usaMicrotareas = true;
      }
      if (o.k === "name" && this.globales.has(o) && (o.name === "Promise" || o.name === "queueMicrotask")) this.usaMicrotareas = true;
      if (o.k === "obj") {
        for (const pr of o.props as Array<{ kind: string; modo?: string }>) {
          if (pr.kind === "fn" && pr.modo !== "method") {
            throw new TraductorError("un accesor `get`/`set` de objeto literal", linea);
          }
        }
      }
      if(o.k==="name"&&typeof o.name==="string"){
        if(!/^[$_\p{ID_Start}][$\u200c\u200d_\p{ID_Continue}]*$/u.test(o.name))throw new TraductorError("identificador JavaScript inválido",linea);
        if(this.unboundWrites.has(o)&&this.needsNameMapping(o.name))throw new TraductorError(`escritura global no declarada de identificador mapeado ${JSON.stringify(o.name)}: declare la variable`,linea);
      }
      if (o.k === "name" && !raiz && (o.name === "arguments" || o.name === "eval")) {
        throw new TraductorError(`\`${o.name}\` no tiene traducción directa a Lua`, linea);
      }
      if (o.k === "import") throw new TraductorError("`import`: los módulos de JavaScript no se parecen a los de Lua", linea);
      if (o.k === "export") throw new TraductorError("`export`", linea);
      if (o.k === "debugger") throw new TraductorError("`debugger`", linea);
      for (const kk of Object.keys(o)) {
        if (kk === "k" || kk === "line" || kk === "col") continue;
        const v = o[kk];
        // Una declaración `fn` contiene otro nodo `fn` real; sólo éste
        // establece el contexto de await. Los parámetros nunca pueden ceder.
        const contexto = o.k === "fn" && "params" in o ? kk === "body" && o.async === true : asinc;
        if (Array.isArray(v)) for (const x of v) ver(x, false, contexto);
        else if (v && typeof v === "object") ver(v, false, contexto);
      }
    };
    for (const s of body) {
      if (s.k === "import") throw new TraductorError("`import`: los módulos de JavaScript no se parecen a los de Lua", s.line);
      if (s.k === "export") throw new TraductorError("`export`: el Lua generado es un programa, no un módulo", s.line);
      if (s.k === "debugger") throw new TraductorError("`debugger` no existe en Lua", s.line);
      ver(s, true);
    }
  }

  // ---------------------------------------------------------- sentencias

  // Var bindings requiring a mapped name must remain function-local. Do not
  // accidentally create a renamed Lua global even in nested blocks.
  hoistMappedVars(stats:JStat[],params:Set<string>=new Set(),allFunctionLocal=false):Set<string>{
    const names=new Set<string>();const walk=(value:unknown):void=>{if(Array.isArray(value)){value.forEach(walk);return;}if(!value||typeof value!=="object")return;const node=value as Record<string,unknown>;
      if(node.k==="fn"||node.k==="class")return;
      if(node.k==="decl"&&node.kind==="var")for(const d of node.decls as Array<{id:JPat}>){const found=new Set<string>();this.nombresDe(d.id,found);for(const n of found)if(allFunctionLocal||this.needsNameMapping(n)){if(d.id.k!=="name")throw new TraductorError("var desestructurado con ámbito de función no incluido",(node.line as number)??0);names.add(n);}}
      for(const v of Object.values(node))walk(v);
    };walk(stats);const local=[...names].filter(n=>!params.has(n));if(allFunctionLocal)for(const n of [...names,...params])this.pistaVars.delete(n);if(local.length)this.linea(`local ${local.map(n=>this.nombreDe(n)).join(", ")};`);return new Set([...names,...params]);
  }
  sentencias(stats: JStat[],already:Set<string>=new Set(),allFunctionLocal=false): void {
    const declarations=stats.flatMap((s,index)=>s.k==="fn"&&(allFunctionLocal||this.needsNameMapping(s.name))?[{s,index}]:[]);
    const direct=new Set(declarations.map(x=>x.s.fn)),names=new Set(declarations.map(x=>x.s.name));
    if(allFunctionLocal){
      const directStatements=new Set(declarations.map(x=>x.s));
      const walk=(v:unknown):void=>{if(Array.isArray(v)){v.forEach(walk);return;}if(!v||typeof v!=="object")return;const n=v as Record<string,unknown>;
        if(n.k==="fn"){if("fn" in n&&!directStatements.has(v as Extract<JStat,{k:"fn"}>))throw new TraductorError("declaración de función dentro de bloque no incluida en el perfil",Number(n.line)||0);return;}
        if(n.k==="class")return;for(const x of Object.values(n))walk(x);};walk(stats);for(const n of names)this.pistaVars.delete(n);
    }
    if(names.size!==declarations.length)throw new TraductorError("declaración de función mapeada duplicada no incluida",declarations[0].s.line);
    // Lift the common safe mapped declarations (including $/$all) before
    // direct uses. Lua lexical locals do not exist before their declarations;
    // don't lift a closure across an enclosing let/const/class it might read.
    const lexical=new Map<string,number>();stats.forEach((s,i)=>{if(s.k==="class")lexical.set(s.name,i);else if(s.k==="decl"&&s.kind!=="var")for(const d of s.decls){const ns=new Set<string>();this.nombresDe(d.id,ns);for(const n of ns)lexical.set(n,i);}});
    const contains=(v:unknown,n:string):boolean=>{if(!v||typeof v!=="object")return false;const o=v as Record<string,unknown>;return o.k==="name"&&o.name===n||Object.values(o).some(x=>contains(x,n));};
    const hoisted=new Set<JFn>();for(const {s,index} of declarations){const captures=[...lexical].filter(([name])=>contains(s.fn.body,name)||contains(s.fn.params,name));if(captures.some(([,i])=>i>index))throw new TraductorError("función mapeada captura una declaración léxica posterior no incluida",s.line);if(captures.length===0)hoisted.add(s.fn);else if(stats.slice(0,index).some(st=>contains(st,s.name)))throw new TraductorError("uso anterior a función mapeada con captura léxica no incluido",s.line);}
    const locals=[...names].filter(n=>!already.has(n));if(locals.length)this.linea(`local ${locals.map(n=>this.nombreDe(n)).join(", ")};`);
    this.mappedFunctionScopes.push(direct);try{for(const {s} of declarations)if(hoisted.has(s.fn))this.sentencia(s);for(const s of stats)if(s.k!=="fn"||!hoisted.has(s.fn))this.sentencia(s);}finally{this.mappedFunctionScopes.pop();}
  }

  /** Envuelve un cuerpo de bloque respetando el ámbito nuevo de `let`. */
  private bloqueDe(body: JStat | JStat[], interior?: () => void): void {
    this.linea("do");
    this.nivel++;
    if (interior) interior();
    if (Array.isArray(body)) this.sentencias(body);
    else this.sentencia(body);
    this.nivel--;
    this.linea("end");
  }

  sentencia(s: JStat): void {
    switch (s.k) {
      case "empty":
        return;
      case "decl":
        return this.declaracion(s);
      case "expr":
        this.linea(this.sentenciaExpr(s.e));
        return;
      case "block":
        return this.bloqueDe(s.body);
      case "if": {
        this.linea(`if ${this.cond(s.c)} then`);
        this.nivel++;
        this.cuerpoSuelto(s.then);
        this.nivel--;
        let alter = s.alt;
        while (alter) {
          if (alter.k === "if") {
            this.linea(`elseif ${this.cond(alter.c)} then`);
            this.nivel++;
            this.cuerpoSuelto(alter.then);
            this.nivel--;
            alter = alter.alt;
            continue;
          }
          this.linea("else");
          this.nivel++;
          this.cuerpoSuelto(alter);
          this.nivel--;
          alter = null;
        }
        this.linea("end");
        return;
      }
      case "while": {
        const ctx = this.entraBucle(null);
        this.linea(`while ${this.cond(s.c)} do`);
        this.nivel++;
        this.cuerpoBucle(s.body);
        this.nivel--;
        this.linea("end");
        this.sALe(ctx);
        return;
      }
      case "dowhile": {
        const ctx = this.entraBucle(null);
        this.linea("repeat");
        this.nivel++;
        this.cuerpoBucle(s.body);
        this.nivel--;
        // `repeat … until c` repite mientras `c` sea FALSO, y `do … while (c)`
        // repite mientras `c` sea VERDADERO: hace falta negarlo. Sin el `not`
        // el bucle daba una vuelta y salía.
        this.linea(`until not ${this.cond(s.c)};`);
        this.sALe(ctx);
        return;
      }
      case "for":
        return this.bucleFor(s);
      case "forof":
        return this.bucleForDe(s, "of");
      case "forin":
        return this.bucleForDe(s, "in");
      case "return":
        return this.retorno(s);
      case "break":
      case "continue":
        return this.salto(s);
      case "throw":
        this.linea(`J.lanza(${this.expr(s.e)});`);
        return;
      case "try":
        return this.intento(s);
      case "switch":
        return this.conmutador(s);
      case "label":
        this.etiquetado(s);
        return;
      case "fn":
        return this.funcDeclarada(s.name, s.fn, s.line);
      case "class":
        this.clase(s.cls, s.name);
        return;
      default:
        throw new TraductorError(`no sé traducir la sentencia \`${(s as { k: string }).k}\``, (s as { line: number }).line ?? 0);
    }
  }

  /**
   * Expresión usada como sentencia: no hace falta el envoltorio que devuelve
   * el valor, así que sale un Lua limpio (`i = i + 1` en vez de una IIFE).
   */
  private sentenciaExpr(e: JExpr): string {
    switch (e.k) {
      case "seq":
        return e.items.map((x) => this.sentenciaExpr(x)).join(" ");
      case "upd": {
        const x = e.e;if(this.hasOptionalChain(x))throw new TraductorError("actualización de cadena opcional no incluida",e.line);
        if(this.namedReferences.has(x))return `${this.actualiza(e)};`;
        // `x++` es `ToNumber(x) + 1`: sobre `undefined` da NaN, no un error. El
        // `+` crudo de Lua revienta con nil, así que lo que no se sabe número
        // pasa por `J.num` (`o4.n++` imprimía `NaN NaN` en Node y cortaba en Lua).
        const mas = (lectura: string) => this.sumando(x, lectura, e.op === "++" ? 1 : -1);
        if (x.k === "name") {
          // `x++` deja un número en `x` (ToNumber), diga lo que dijera la pista:
          // si no se apunta, `p++` sobre un objeto deja la pista en "obj" y el
          // siguiente `p.k` sale como acceso crudo `p.k`, que sobre un número
          // revienta en Lua (`attempt to index a number value`).
          this.pistaVars.set(x.name, "num");
          return `${this.nombreDe(x.name)} = ${mas(this.lecturaNombre(x))};`;
        }
        if (x.k === "member") {
          const base = this.receptorParaEscritura(x);
          const tmp = this.nueva("w");
          return `${base.definicion}local ${tmp} = ${this.expr(x)}; ${this.escritura(x, base.obj, mas(tmp))};`;
        }
        break;
      }
      case "assign": {
        const t = e.target;if(this.hasOptionalChain(t))throw new TraductorError("asignación a cadena opcional no incluida",e.line);
        if(this.namedReferences.has(t))return `${this.asignacionExpresion(e)};`;
        if (this.opLogica(e.op)) return this.asignacionLogica(t, e.op, this.expr(e.value), false, e.value);
        if (t.k === "name") {
          // La pista de una ASIGNACIÓN COMPUESTA no es la del valor: `o3 *= {}`
          // da un NÚMERO (NaN o un producto), no un objeto. Con la pista del
          // valor, `(o3 *= { p: 4 }).length` se emitía como acceso crudo
          // `o3.length` y Lua reventaba con «attempt to index a number value»
          // donde Node da `undefined`. `=` sí hereda la pista del valor; los
          // lógicos (`&&=`, `??=`, `||=`) devuelven uno de los dos operandos, y
          // los aritméticos/de bits siempre son número.
          if (e.op === "=") this.apuntaPista(t.name, e.value);
          else if (this.opLogica(e.op)) this.apuntaPistaLogica(t.name, e.value);
          else this.pistaVars.set(t.name, "num");
          const izq = this.nombreDe(t.name);
          return e.op === "="
            ? `${izq} = ${this.conNombre(e.value, t.name)};`
            : `${izq} = ${this.compuestoCon(t, e.op, this.lecturaNombre(t), this.expr(e.value))};`;
        }
        if (t.k === "member") {
          const base = this.receptorParaEscritura(t);
          const tmp = this.nueva("w");
          const val = this.expr(e.value);
          if (e.op === "=") return `${base.definicion}local ${tmp} = ${val}; ${this.escritura(t, base.obj, tmp)};`;
          return `${base.definicion}local ${tmp} = ${val}; ${this.escritura(t, base.obj, this.compuestoCon(t, e.op, this.expr(t), tmp))};`;
        }
        break;
      }
      case "call":
      case "new":
        return `${this.expr(e)};`;
      default:
        // En Lua sólo son sentencia la llamada y la asignación: `x;`, `o.k;`,
        // `(1 + 2);` o `null.x;` (válidos en JavaScript, y el `null.x` lanza, que
        // es justo lo que prueba el programa) dan error de sintaxis. Se asigna a
        // un temporal desechable dentro de un `do … end`: si el `local` quedara
        // en el chunk, un programa con muchas sentencias así pasaba del límite
        // de 200 locales de Lua («too many local variables»).
        return `do local ${this.nueva("s")} = ${this.expr(e)}; end;`;
    }
    // Sólo se llega con `x++`/`x += …` cuyo destino no es un nombre ni un
    // acceso (`f()++`, `(a, b)++`): JavaScript no los acepta, así que es una
    // forma que el analizador no debería producir. Antes se devolvía `undefined`
    // implícito y el Lua emitido llevaba la palabra «undefined»; mejor decirlo.
    throw new TraductorError("no sé traducir esta expresión como sentencia", e.line);
  }

  /** `||=`, `&&=`, `??=` (no `|=`, que es aritmética). */
  opLogica(op: string): boolean {
    return op === "||=" || op === "&&=" || op === "??=";
  }

  /**
   * `x ||= v`, `x &&= v`, `x ??= v`. No se reduce a `x = x || v`: el lado
   * derecho sólo se evalúa si hace falta (en `x ||= f()` con `x` verdadero, `f`
   * no se llama) y en Lua no hay `||` con la verdad de JavaScript.
   */
  private asignacionLogica(
    t: JExpr,
    op: string,
    valor: string,
    comoExpresion: boolean,
    valorExpr: JExpr,
  ): string {
    const prueba = op === "||=" ? "not J.t(%s)" : op === "&&=" ? "J.t(%s)" : "(%s == nil or %s == J.NULO)";
    const tmp = this.nueva("u");
    if (t.k === "name") {
      const izq = this.nombreDe(t.name);
      // `i &&= "x"` deja a `i` con el tipo del lado derecho cuando se asigna
      // (igual que `x = v`). Sin esto la pista se queda con la vieja y luego
      // `i[0]` sale como acceso crudo sobre una cadena, que en Lua es el byte.
      this.apuntaPista(t.name, valorExpr);
      const cuerpo = `local ${tmp} = ${this.lecturaNombre(t)}; if ${prueba.replace(/%s/g, tmp)} then ${izq} = ${valor}; end;`;
      return comoExpresion ? `(function() ${cuerpo} return ${izq}; end)()` : cuerpo;
    }
    if (t.k === "member") {
      const base = this.receptorParaEscritura(t);
      const leido = this.expr(t);
      // La escritura usa el temporal ya probado: así el receptor y el índice no
      // se calculan dos veces.
      const escribe = this.escritura(t, base.obj, tmp);
      const cuerpo = `local ${tmp} = ${leido}; if ${prueba.replace(/%s/g, tmp)} then ${escribe}; end;`;
      return comoExpresion
        ? `(function() ${base.definicion}${cuerpo} return ${tmp}; end)()`
        : `${base.definicion}${cuerpo}`;
    }
    throw new TraductorError("no sé traducir esta asignación lógica", (t as { line: number }).line ?? 0);
  }

  /**
   * Lectura de un nombre con la marca de ámbito respetada. La usan `++`/`--` y
   * las asignaciones compuestas (`x += v`), que LEEN antes de escribir: en la
   * zona muerta de un `let` eso lanza `ReferenceError` en Node, y sin esto el
   * generado leía el `nil` del `local` y seguía.
   */
  private lecturaNombre(e: Extract<JExpr, { k: "name" }>): string {
    const privateName=this.namedReferences.get(e);if(privateName){const slot=this.selfNames.get(privateName.fn);if(!slot)throw new TraductorError("binding privada de función sin ámbito",e.line);return slot;}
    const marca = this.marcasAmbito.get(e);
    if (marca !== undefined) {
      const msg = marca === "tdz"
        ? `Cannot access '${e.name}' before initialization`
        : `${e.name} is not defined`;
      return `J.referencia(${this.cadenaLua(msg)})`;
    }
    if (this.globales.has(e) && e.name === "queueMicrotask") return "J.queueMicrotask";
        if (this.globales.has(e) && ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch"].includes(e.name)) return `J.host.${e.name}`;
    return this.nombreDe(e.name);
  }

  /** `x + 1` con la aritmética de JavaScript cuando el tipo no se conoce. */
  sumando(x: JExpr, lectura: string, delta: number): string {
    const base = this.probablementeNumero(x) ? lectura : `J.num(${lectura})`;
    return `${base} ${delta >= 0 ? "+" : "-"} ${Math.abs(delta)}`;
  }

  /** Etiquetas `L_b`/`L_c` pendientes para el bucle que sigue. */
  private pendientes: { b: string | null; c: string | null } | null = null;

  /** `if (x)_stmt` sin llaves: Lua necesita un bloque para las etiquetas. */
  private cuerpoSuelto(s: JStat): void {
    if (s.k === "block") {
      this.sentencias(s.body);
      return;
    }
    this.linea("do");
    this.nivel++;
    this.sentencia(s);
    this.nivel--;
    this.linea("end");
  }

  private entraBucle(rompeA: string | null): MarcoBucle {
    const pend = this.pendientes;
    this.pendientes = null;
    const ctx: MarcoBucle = {
      ruptura: pend?.b ?? rompeA,
      sigue: pend?.c ?? this.nueva("iter"),
      dentroTry: this.enTry > 0,
    };
    this.bucles.push(ctx);
    return ctx;
  }

  private sALe(ctx: MarcoBucle): void {
    if (ctx.ruptura) this.linea("::" + ctx.ruptura + "::;");
    this.bucles.pop();
  }

  /** Cuerpo de un bucle, con la etiqueta de `continue` al final. */
  private cuerpoBucle(body: JStat, alFinal?: () => void): void {
    const ctx = this.bucles[this.bucles.length - 1];
    if (body.k === "block") {
      this.sentencias(body.body);
    } else {
      this.linea("do");
      this.nivel++;
      this.sentencia(body);
      this.nivel--;
      this.linea("end");
    }
    this.linea(`::${ctx.sigue}::;`);
    alFinal?.();
  }

  private bucleFor(s: Extract<JStat, { k: "for" }>): void {
    this.linea("do");
    this.nivel++;
    if (s.init) this.sentencia(s.init);
    const ctx = this.entraBucle(null);
    this.linea(`while ${s.test ? this.cond(s.test) : "true"} do`);
    this.nivel++;
    // `for (let i = 0; …)`: JavaScript crea una binding NUEVA en cada
    // iteración (por eso tres closures sobre `i` dan 0,1,2 y no 3,3,3). En Lua
    // se copia el contador al entrar en el cuerpo: el `update` de abajo sigue
    // moviendo el de fuera.
    const nombresDeLet =
      s.init && s.init.k === "decl" && s.init.kind !== "var"
        ? s.init.decls.filter((d) => d.id.k === "name").map((d) => (d.id as { name: string }).name)
        : [];
    if (nombresDeLet.length) {
      // La cabecera (init, test, update) habla del contador de FUERA. El cuerpo
      // habla de una copia nueva cada vuelta — eso es lo que hace que tres
      // closures capturen 0, 1 y 2 — y al terminar la vuelta, después de la
      // etiqueta de `continue`, la copia se devuelve al contador. Sin la
      // devolución, un `i++` dentro del cuerpo se perdía y el `update` movía el
      // valor viejo (el bucle repetía una vuelta).
      const copias = nombresDeLet.map((n) => ({ n, fuera: this.nombreDe(n), copia: this.nueva("it") }));
      this.linea("do");
      this.nivel++;
      for (const c of copias) {
        this.linea(`local ${c.copia} = ${c.fuera};`);
        this.alias.set(c.n, c.copia);
      }
      this.cuerpoBucle(s.body, () => {
        for (const c of copias) {
          this.alias.delete(c.n);
          this.linea(`${c.fuera} = ${c.copia};`);
        }
      });
      for (const c of copias) this.alias.delete(c.n);
      this.nivel--;
      this.linea("end");
    } else {
      this.cuerpoBucle(s.body);
    }
    if (s.update) this.linea(this.sentenciaExpr(s.update));
    this.nivel--;
    this.linea("end");
    this.sALe(ctx);
    this.nivel--;
    this.linea("end");
  }

  private bucleForDe(s: Extract<JStat, { k: "forof" } | { k: "forin" }>, modo: "of" | "in"): void {
    if(s.left.k==="expr"&&this.namedReferences.has(s.left.e))throw new TraductorError("asignación de bucle a nombre privado de función no incluida",s.line);
    const coleccion = this.nueva("co");
    const i = this.nueva("k");
    this.linea("do");
    this.nivel++;
    const fuente = this.expr(s.right);
    const pista = this.pistaDe(s.right);
    if (modo === "of" && (pista === "arr" || s.right.k === "arr")) {
      // `for (const x of arreglo)` recorre el arreglo VIVO: Node lee `length` y
      // el elemento en cada paso, as que lo que el cuerpo aade se recorre y lo
      // que quita corta. Con `J.iterador` (copia) un bucle que empuja se paraba
      // en la longitud inicial, y uno que recorta imprima `undefined`.
      const arr = this.nueva("ar");
      const k = this.nueva("j");
      this.linea(`local ${arr} = ${fuente};`);
      this.linea(`local ${k} = -1;`);
      const ctx = this.entraBucle(null);
      this.linea("while true do");
      this.nivel++;
      // El contador se mueve al principio del cuerpo: as `continue` (etiqueta al
      // final) no se salta el avance, y el lmite se mide en cada vuelta.
      this.linea(`${k} = ${k} + 1;`);
      this.linea(`if not (${k} < J.largo(${arr})) then break; end;`);
      const item = `${arr}[${k}]`;
      if (s.left.k === "decl") {
        if(this.functionScopedHost&&s.left.kind==="var"){
          const id=s.left.decls[0].id;if(id.k!=="name")throw new TraductorError("var desestructurado de bucle no incluido",s.line);
          this.pistaVars.delete(id.name);this.linea(`${this.nombreDe(id.name)} = ${item};`);
        }else this.desarma(s.left.decls[0].id, item, "local", false, null);
      } else {
        // `for (o of [1])` reescribe `o` con un elemento del arreglo, y su tipo
        // deja de ser el que tenía: si se quedaba en `obj`, un `o.p12` después
        // salía como acceso crudo sobre una cadena (en Lua, su primer byte).
        const destino = (s.left as Extract<JStat, { k: "expr" }>).e;
        this.olvidaPista(destino);
        this.linea(`${this.objetivo(destino)} = ${item};`);
      }
      this.cuerpoBucle(s.body);
      this.nivel--;
      this.linea("end");
      this.sALe(ctx);
      this.nivel--;
      this.linea("end");
      return;
    }
    // El sujeto también lleva su texto: `for (const x of o)` dice «o is not
    // iterable» y `for (const x of o.M())` «o.M is not a function or its return
    // value is not iterable», como el `CallPrinter` de V8.
    const textoSujeto = modo === "of" ? `, ${this.cadenaLua(textoDeLlamada(s.right))}, "protocolo"` : "";
    this.linea(`local ${coleccion} = ${modo === "of" ? `(J.iteradorForOf or J.iterador)(${fuente}${textoSujeto})` : `J.claves(${fuente})`};`);
    const ctx = this.entraBucle(null);
    this.linea(`for ${i} = 0, J.largo(${coleccion}) - 1 do`);
    this.nivel++;
    const item = `${coleccion}[${i}]`;
    if (s.left.k === "decl") {
      if(this.functionScopedHost&&s.left.kind==="var"){
          const id=s.left.decls[0].id;if(id.k!=="name")throw new TraductorError("var desestructurado de bucle no incluido",s.line);
          this.pistaVars.delete(id.name);this.linea(`${this.nombreDe(id.name)} = ${item};`);
        }else this.desarma(s.left.decls[0].id, item, "local", false, null);
    } else {
      const destino = (s.left as Extract<JStat, { k: "expr" }>).e;
      this.olvidaPista(destino);
      this.linea(`${this.objetivo(destino)} = ${item};`);
    }
    this.cuerpoBucle(s.body);
    this.nivel--;
    this.linea("end");
    this.sALe(ctx);
    this.nivel--;
    this.linea("end");
  }

  private retorno(s: Extract<JStat, { k: "return" }>): void {
    // En Lua `return` sólo puede ser la ÚLTIMA sentencia de un bloque, y en
    // JavaScript no: `return x; console.log("no llega")` es código normal. Se
    // envuelve en `do … end` para que lo que viene después compile.
    if (this.enTry > 0) {
      // El cuerpo del `try` va dentro de un pcall: el retorno sube el valor
      // envuelto, que es lo que deja correr el `finally` y devolver después.
      this.linea(`do return { __retorno = true, valor = ${s.value ? this.expr(s.value) : "nil"} }; end;`);
      return;
    }
    if (!s.value) {
      // `return` sin valor devuelve `undefined` (UN valor) en JavaScript, y en
      // Lua devuelve CERO valores: `console.log(f())` con `function f(){return}`
      // imprimía una línea vacía en vez de «undefined».
      this.linea("do return nil; end;");
      return;
    }
    this.linea(`do return ${this.expr(s.value)}; end;`);
  }

  private salto(s: Extract<JStat, { k: "break" } | { k: "continue" }>): void {
    if (s.label) {
      const prefijo = s.k === "break" ? "_b" : "_c";
      this.linea(`goto ${this.nombreLuaConLabel(s.label, prefijo)};`);
      return;
    }
    if (this.enTry > 0) {
      throw new TraductorError(
        `\`${s.k}\` dentro del cuerpo de un \`try\`: el traducido lo mete en un pcall y no puede saltar a través. Saca el \`${s.k}\` del try o usa una bandera.`,
        s.line,
      );
    }
    const marco = this.bucles[this.bucles.length - 1];
    if (!marco) {
      throw new TraductorError(`\`${s.k}\` fuera de un bucle`, s.line);
    }
    if (s.k === "break") {
      if (marco.ruptura) this.linea(`goto ${marco.ruptura};`);
      else this.linea("break;");
      return;
    }
    this.linea(`goto ${marco.sigue};`);
  }

  nombreLuaConLabel(n: string, suf: string): string {
    return this.nombreDe(n) + suf;
  }

  /** Sentencia etiquetada: `L: while …` se traduce con `goto L_b` / `L_c`. */
  private etiquetado(s: Extract<JStat, { k: "label" }>): void {
    const cuerpo = s.body;
    const rb = this.nombreLuaConLabel(s.name, "_b");
    const rc = this.nombreLuaConLabel(s.name, "_c");
    const esBucle = ["while", "for", "dowhile", "forof", "forin"].includes(cuerpo.k);
    if (esBucle) {
      // Las etiquetas van DENTRO del bucle: `L_c` al final del cuerpo (es un
      // continue) y `L_b` después del bucle. Si se emitieran alrededor, el
      // `continue L` se saldría del bucle en vez de pasar a la iteración.
      this.pendientes = { b: null, c: rc };
      const antes = this.bucles.length;
      this.sentencia(cuerpo);
      const marco = this.bucles[antes - 1];
      if (marco) marco.ruptura = rb;
      this.linea(`::${rb}::;`);
      return;
    }
    if (cuerpo.k === "block" || cuerpo.k === "switch" || cuerpo.k === "if") {
      this.linea("do");
      this.nivel++;
      if (cuerpo.k === "block") this.sentencias(cuerpo.body);
      else this.sentencia(cuerpo);
      this.linea(`::${rb}::;`);
      this.nivel--;
      this.linea("end");
      return;
    }
    this.linea("do");
    this.nivel++;
    this.sentencia(cuerpo);
    this.linea(`::${rb}::;`);
    this.nivel--;
    this.linea("end");
  }

  private intento(s: Extract<JStat, { k: "try" }>): void {
    const fTry = this.nueva("ftry");
    const res = this.nueva("ex");
    this.linea("do");
    this.nivel++;
    // 1) El cuerpo del try va en una función: `return` sale de ella envuelto,
    //    que es lo que permite correr el finally y devolver después.
    this.linea(`local function ${fTry}()`);
    this.nivel++;
    const buclesAntes = this.bucles;
    this.bucles = [];
    this.enTry++;
    this.sentencias((s.block as Extract<JStat, { k: "block" }>).body);
    this.enTry = 0;
    this.bucles = buclesAntes;
    this.nivel--;
    this.linea("end");
    this.linea(`local ${res} = table.pack(pcall(${fTry}));`);
    if (s.final) {
      const fFin = this.nueva("ffin");
      this.linea(`local function ${fFin}()`);
      this.nivel++;
      this.sentencias((s.final as Extract<JStat, { k: "block" }>).body);
      this.nivel--;
      this.linea("end");
      // `finally` corre al salir del bloque: por el camino feliz, por el error,
      // por un `return` del catch y por `break`/`goto`. Es exactamente lo que
      // Lua promete para las variables <close>.
      this.linea(`local _cierre <close> = J.cierra(${fFin});`);
    }
    if (s.handler) {
      this.linea(`if not ${res}[1] then`);
      this.nivel++;
      this.cuerpoCatch(s, res);
      this.nivel--;
      this.linea("end");
    } else {
      this.linea(`if not ${res}[1] then error(${res}[2]); end`);
    }
    // 2) si el try devolvió, se devuelve ahora (después del cierre).
    this.linea(`if ${res}[1] and ${res}.n > 1 and ${res}[2].__retorno then return ${res}[2].valor; end`);
    this.nivel--;
    this.linea("end");
  }

  private cuerpoCatch(s: Extract<JStat, { k: "try" }>, res: string): void {
    const err = this.nueva("err");
    this.linea(`local ${err} = J.errorAJS(${res}[2]);`);
    const param = s.handler!.param;
    if (param) this.desarma(param, err, "local", false, null);
    this.sentencias((s.handler!.body as Extract<JStat, { k: "block" }>).body);
  }

  private conmutador(s: Extract<JStat, { k: "switch" }>): void {
    const disp = this.nueva("d");
    const fin = this.nueva("swfin");
    // Locales del switch: en JS comparten un único ámbito entre casos, así que
    // se declaran antes del dispatch (si no, Lua rechazaría el salto).
    const locales = new Set<string>();
    const recoger = (stats: JStat[]): void => {
      for (const st of stats) {
        if (st.k === "decl") for (const d of st.decls) this.nombresDe(d.id, locales);
        else if (st.k === "fn") locales.add(st.name);
        else if (st.k === "block") recoger(st.body);
        else if (st.k === "if") {
          if (st.then.k === "block") recoger(st.then.body);
          if (st.alt && st.alt.k === "block") recoger(st.alt.body);
        }
      }
    };
    for (const c of s.cases) recoger(c.body);
    this.linea("do");
    this.nivel++;
    this.linea(`local ${disp} = ${this.expr(s.d)};`);
    if (locales.size) this.linea(`local ${[...locales].map((n) => this.nombreDe(n)).join(", ")};`);
    // Dispatch: `case` en orden de aparición, `default` al final del if.
    let defaultIdx = -1;
    s.cases.forEach((c, i) => {
      if (c.test === null && defaultIdx < 0) defaultIdx = i;
    });
    const etiquetas = s.cases.map((_, i) => this.nueva("case"));
    let primera = true;
    s.cases.forEach((c, i) => {
      if (i === defaultIdx) return;
      const prueba = c.test ? `${disp} == ${this.expr(c.test)}` : "false";
      this.linea(`${primera ? "if" : "elseif"} ${prueba} then goto ${etiquetas[i]};`);
      primera = false;
    });
    if (defaultIdx >= 0) this.linea(`${primera ? "if" : "elseif"} true then goto ${etiquetas[defaultIdx]};`);
    this.linea(`else goto ${fin};`);
    this.linea("end");
    const marco: MarcoBucle = { ruptura: fin, sigue: this.nueva("iter"), dentroTry: this.enTry > 0 };
    this.bucles.push(marco);
    s.cases.forEach((c, i) => {
      this.linea(`::${etiquetas[i]}::;`);
      for (const st of c.body) this.sentenciaConHoisting(st, locales);
    });
    this.bucles.pop();
    this.linea(`::${fin}::;`);
    this.nivel--;
    this.linea("end");
  }

  /** Dentro de un switch, las declaraciones son asignaciones (ya declaradas). */
  private sentenciaConHoisting(st: JStat, locales: Set<string>): void {
    if (st.k === "decl" && st.decls.every((d) => d.id.k === "name" && locales.has(d.id.name))) {
      for (const d of st.decls) {
        this.linea(`${this.nombreDe((d.id as { name: string }).name)} = ${d.init ? this.expr(d.init) : "nil"};`);
      }
      return;
    }
    if (st.k === "fn" && locales.has(st.name)) {
      this.linea(`${this.nombreDe(st.name)} = ${this.fnComoExpr(st.fn, false)};`);
      return;
    }
    this.sentencia(st);
  }

  nombresDe(pat: JPat, out: Set<string>): void {
    switch (pat.k) {
      case "name":
        out.add(pat.name);
        return;
      case "def":
        this.nombresDe(pat.pat, out);
        return;
      case "rest":
        this.nombresDe(pat.pat, out);
        return;
      case "arr":
        for (const it of pat.items) if (it) this.nombresDe(it, out);
        return;
      case "obj":
        for (const pr of pat.props) this.nombresDe(pr.pat, out);
        return;
      default:
        return;
    }
  }

  // ----------------------------------------------------- declaraciones

  private declaracion(s: Extract<JStat, { k: "decl" }>): void {
    for (const d of s.decls) {
      const esVar = s.kind === "var";
      if (esVar && d.id.k === "name") {
        // `var` es de función: se declaró arriba, aquí sólo se asigna.
        const nombre = this.nombreDe(d.id.name);
        if(!d.init&&(this.functionScopedHost||this.needsNameMapping(d.id.name)))continue;
        const valor = d.init ? this.conNombre(d.init, d.id.name) : "nil";
        this.linea(`${nombre} = ${valor};`);
        if (d.init) this.apuntaPista(d.id.name, d.init);
        continue;
      }
      if (d.id.k === "name") {
        const nombre = this.nombreDe(d.id.name);
        this.usados.add(nombre);
        const valor = d.init ? this.conNombre(d.init, d.id.name) : "nil";
        if (this.usaHostAsync && s.kind === "const" && d.init) {
          const contiene = (x: unknown): boolean => {
            if (!x || typeof x !== "object") return false;
            const node = x as Record<string, unknown>;
            if (node.k === "name" && node.name === (d.id as { name: string }).name) return true;
            return Object.values(node).some(contiene);
          };
          if (contiene(d.init)) throw new TraductorError("captura de const en su inicializador: declare el handle con let", d.init.line ?? 0);
        }
        // Lua does not put a local in scope until its initializer ends. Host callbacks can
        // capture their own timer handle; a JS let binding already exists at that point.
        if (this.usaHostAsync && s.kind === "let" && d.init) {
          this.linea(`local ${nombre};`);
          this.linea(`${nombre} = ${valor};`);
        } else this.linea(`local ${nombre}${s.kind === "const" ? " <const>" : ""} = ${valor};`);
        if (d.init) this.apuntaPista(d.id.name, d.init);
        continue;
      }
      this.desarma(d.id, d.init ? this.expr(d.init) : "nil", "local", s.kind === "const", d.init ?? null);
    }
  }

  /** Desmontar un patrón sobre una expresión ya emitida. */
  private desarma(pat: JPat, fuente: string, modo: "local" | "set", conste: boolean, origen: JExpr | null): void {
    const esTemporal = fuente.includes("(") || fuente.includes("[") || /[+*/%-]/.test(fuente);
    const tmp = esTemporal || pat.k !== "name" ? this.nueva("p") : null;
    if (tmp) this.linea(`local ${tmp} = ${fuente};`);
    const base = tmp ?? fuente;
    const abrir = (p: JPat, de: string, consteLocal: boolean): void => {
      switch (p.k) {
        case "name": {
          const nombre = this.nombreDe(p.name);
          this.usados.add(nombre);
          if (modo === "local") this.linea(`local ${nombre}${consteLocal ? " <const>" : ""} = ${de};`);
          else this.linea(`${this.objetivoNombre(p.name)} = ${de};`);
          return;
        }
        case "def": {
          const v = this.nueva("v");
          this.linea(`local ${v} = ${de};`);
          this.linea(`if ${v} == nil then ${v} = ${this.expr(p.def)}; end;`);
          abrir(p.pat, v, consteLocal);
          return;
        }
        case "rest": {
          const esArreglo = de.startsWith(base) && !/J\.restObj/.test(de);
          const resto = esArreglo ? `J.rest(${base}, ${this.desdeDe(p, base)})` : de;
          abrir(p.pat, resto, false);
          return;
        }
        case "arr": {
          // Una cadena no se puede desestructurar por índice sin pasar por
          // su lista de caracteres (los índices de JS son puntos de código).
          // `de`, no `base`: `base` es la fuente del patrón más externo y está
          // capturada por el cierre; en `[[a, b] = [8, 9]] = []` enlazaría `a`
          // contra el arreglo vacío en vez de contra el defecto aplicado.
          // Desestructurar un arreglo exige que la fuente sea ITERABLE, y en
          // JavaScript lo que no lo es (un número, un booleano, `null`, un
          // objeto llano) lanza `TypeError`. `J.prop` sobre un número daría
          // `undefined` en silencio, así que la fuente pasa siempre por
          // `J.iterador`: sobre un arreglo se devuelve tal cual, sobre una
          // cadena da sus puntos de código y sobre lo demás lanza el error de
          // JavaScript con su mensaje.
          const fuente = this.nueva("it");
          // El texto del `TypeError` al desestructurar depende del tipo de
          // fuente (medido en Node): un literal o un nombre se imprimen
          // («5 is not iterable», «n is not iterable»), pero una propiedad o
          // una llamada dan el mensaje por VALOR («undefined is not iterable
          // (cannot read property Symbol(Symbol.iterator))»). Antes todo salía
          // con el `tostring` de la tabla de Lua.
          let textoOrigen = "";
          if (origen !== null) {
            const porValor = origen.k === "member" || origen.k === "call" || origen.k === "new";
            textoOrigen = `, ${this.cadenaLua(textoDeLlamada(origen))}, ${porValor ? '"resto"' : '"protocolo"'}`;
          }
          this.linea(`local ${fuente} = J.iterador(${de}${textoOrigen});`);
          p.items.forEach((it, i) => {
            if (!it) return;
            if (it.k === "rest") {
              abrir(it, `J.rest(${fuente}, ${i})`, false);
              return;
            }
            // `J.prop`, no `[i]`: desestructurar un booleano o un número
            // (`const [a] = true`) da `undefined` en JavaScript, y con el
            // índice crudo de Lua era «attempt to index a boolean value».
            abrir(it, `J.prop(${fuente}, ${i})`, consteLocal);
          });
          return;
        }
        case "obj": {
          for (const pr of p.props) {
            if (pr.pat.k === "rest") {
              const excluidas: string[] = [];
              for (const otro of p.props) {
                if (otro === pr || otro.key.k !== "str") continue;
                excluidas.push(this.cadenaLua(otro.key.v));
              }
              abrir(pr.pat, `J.restObj(${de}, {${excluidas.join(", ")}})`, false);
              continue;
            }
            const clave = pr.computed ? this.expr(pr.key) : pr.key.k === "str" ? this.cadenaLua(pr.key.v) : this.expr(pr.key);
            abrir(pr.pat, `J.prop(${de}, ${clave})`, consteLocal);
          }
          return;
        }
        default:
          throw new TraductorError("patrón sin traducir", 0);
      }
    };
    abrir(pat, base, conste);
  }

  desdeDe(_p: JPat, _base: string): number {
    return 0;
  }

  // ----------------------------------------------------- funciones

  private funcDeclarada(nombre: string, fn: JFn, linea: number): void {
    void linea;
    const enCima = this.bucles.length === 0 && this.nivel === 0;
    void enCima;
    const nombreLua = this.nombreDe(nombre);
    if(this.needsNameMapping(nombre)&&!this.mappedFunctionScopes.at(-1)?.has(fn))throw new TraductorError("declaración de función mapeada fuera de bloque léxico incluido",linea);
    if (!this.usados.has(nombreLua)) {
      this.usados.add(nombreLua);
      this.linea(`local ${nombreLua};`);
    }
    this.linea(`${nombreLua} = ${this.fnComoExpr(fn, false)};`);
    // En JavaScript la declaración nombra la función (`fn11.name === "fn11"`),
    // y eso se ve en `console.log`/`String(f)`. Sólo si no tenía nombre ya.
    this.linea(`J.nombraFn(${nombreLua}, ${this.cadenaLua(nombre)});`);
  }

  /**
   * Cuerpo de función como expresión Lua (`function(...) … end`).
   *
   * `esMetodo` y `esEstatico` son las dos formas en que `this` tiene receptor: un
   * método de instancia lo recibe como primer argumento y un método ESTÁTICO
   * recibe la clase (`J.met` pasa `C` delante), así que en los dos `this` es un
   * `self` de verdad. Antes sólo valía `esMetodo`, y una clase con
   * `static ver() { return this.name }` se rechazaba con «`this` en una función
   * normal: Lua no tiene receptor implícito» aunque su `this` era la clase.
   */
  private namedFnComoExpr(fn:JFn,esMetodo:boolean):string{const name=this.nueva("fnself");this.selfNames.set(fn,name);const value=this.fnComoExpr(fn,esMetodo);return `(function() local ${name}; ${name} = ${value}; return ${name} end)()`;}

  private fnComoExpr(fn: JFn, esMetodo: boolean, esEstatico = false): string {
    const antes = this.lineas;
    const nivelAntes = this.nivel;
    const buclesAntes = this.bucles;
    const pilasAntes = this.pilas;
    const enTryAntes = this.enTry;
    const selfAntes = this.selfActual;
    const claseAntes = this.claseActual;
    const pistaAntes = new Map(this.pistaVars);

    this.lineas = [];
    this.nivel = 0;
    this.bucles = [];
    this.enTry = 0;
    this.pilas = [{ vars: new Map(), constName: null }];
    if (fn.usaThis && !esMetodo && !esEstatico && !fn.arrow) {
      throw new TraductorError(
        "`this` en una función normal: Lua no tiene receptor implícito. Pásalo como parámetro, o conviértelo en método de objeto/clase.",
        fn.body instanceof Array ? (fn.body[0]?.line ?? 0) : (fn.body as JExpr).line ?? 0,
      );
    }
    const necesitaSelf = esMetodo || esEstatico || fn.usaThis;
    this.selfActual = necesitaSelf;
    this.claseActual = null;

    // Lista limpia antes de `paramsDe`: lo que apunte ése son los parámetros de
    // ESTA función (los que traen desestructuración o defecto, y el `...` con
    // nombre), y aquí abajo se convierten en locales de su cuerpo. Si se
    // dejaran en la lista común, la siguiente función traducida se los
    // encontraría y emitiría un `J.args(...)` que no declara `...`.
    this.temporalesParams = [];
    this.temporalesResto = [];
    const args = this.paramsDe(fn, necesitaSelf);
    const binds = this.temporalesParams;
    const rest = this.temporalesResto;
    this.temporalesParams = [];
    this.temporalesResto = [];
    this.linea(`function (${args})`);
    this.nivel++;
    for (const r of rest) {
      // El receptor no se quita: va nombrado en la cabecera (`function (self, ...)`)
      // as que `...` ya empieza en el primer argumento de JavaScript. Habra
      // `select(2, ...)` y perda el primero: `new D(4, 5, 6)` con
      // `constructor(...ns)` daba ns = [5, 6].
      this.linea(`local ${r.nombre} <const> = J.args(...);`);
    }
    for (const t of binds) this.desarma(t.pat, t.tmp, "local", false, null);
    if (fn.body instanceof Array) {
      const paramNames=new Set<string>();for(const p of fn.params)this.nombresDe(p,paramNames);
      this.sentencias(fn.body,this.hoistMappedVars(fn.body,paramNames,this.functionScopedHost),this.functionScopedHost);
      // Una función de JavaScript SIEMPRE devuelve un valor: `undefined` si el
      // cuerpo termina sin `return`. En Lua un cuerpo que termina sin `return`
      // devuelve CERO valores, así que `console.log(f())` imprimía una línea
      // vacía en vez de «undefined» y `[f()].length` daba 0. Se cierra con un
      // `return nil` explícito (los `return` de verdad van dentro de `do … end`,
      // así que éste sigue siendo la última sentencia, como exige Lua).
      this.linea("do return nil; end;");
    } else this.linea(`return ${this.expr(fn.body as JExpr)};`);
    this.nivel--;
    this.linea("end");

    const cuerpo = this.lineas;
    this.lineas = antes;
    this.nivel = nivelAntes;
    this.bucles = buclesAntes;
    this.pilas = pilasAntes;
    this.enTry = enTryAntes;
    this.selfActual = selfAntes;
    this.claseActual = claseAntes;
    // Lo que el cuerpo apuntó de una variable de FUERA no se puede creer sin
    // más: la función puede no ejecutarse, y aun ejecutándose el valor cambió
    // dentro. Se marca "?" (desconocida), que es lo conservador: `p++` dentro de
    // una IIFE dejaba la pista del `p` de fuera en "obj" y el siguiente `p.k`
    // salía como acceso crudo sobre un número (`attempt to index a number value`).
    for (const [nombre, pista] of this.pistaVars) {
      if (pistaAntes.get(nombre) !== pista) this.pistaVars.set(nombre, "?");
    }
    for (const nombre of pistaAntes.keys()) {
      if (!this.pistaVars.has(nombre)) this.pistaVars.set(nombre, "?");
    }
    this.pistaVars = new Map([...pistaAntes].map(([n, v]) => [n, this.pistaVars.get(n) === "?" ? "?" : v]));

    const sangria = "  ".repeat(nivelAntes);
    const texto = cuerpo
      .map((l, i) => (i === 0 ? l : sangria + l))
      .join("\n");
    // `String(fn)` en JavaScript devuelve el TEXTO FUENTE de la función, no
    // «function». Se guarda junto a la función; sin él, `String` y la
    // inspección de Node no se pueden reproducir.
    // Una expresión de función CON nombre (`const b = function named () {}`)
    // se llama así: `b.name === "named"`. El nombre vive en su propio ámbito,
    // pero para `name`/`console.log` se apunta igual que el de una declaración.
    const primerOpcional = fn.params.findIndex(p => p.k === "def" || p.k === "rest");
    const aridadAsync = primerOpcional < 0 ? fn.params.length : primerOpcional;
    let salida = fn.async ? `J.asincrona(${texto}, ${aridadAsync})` : texto;
    if (fn.src !== undefined) salida = `J.fuenteFn(${salida}, ${this.cadenaLua(fn.src)})`;
    if (fn.name !== null && fn.name !== undefined && !fn.arrow) {
      salida = `J.nombraFn(${salida}, ${this.cadenaLua(fn.name)})`;
    }
    // La cabecera dice si la función espera receptor. Una función normal sin
    // `this` no lo espera aunque se llame como método (`{ g: f }.g(3)` es
    // `f(3)`), y el prelude necesita saberlo para no colar el receptor como
    // primer argumento: lo marca `J.sinReceptor` y lo consulta `J.aplica`. Un
    // método de clase no lleva la marca (su `this` es el receptor), y una
    // arrow tampoco (hereda `this` de fuera y nunca lo recibe por la izquierda).
    if (!necesitaSelf) salida = `J.sinReceptor(${salida})`;
    return salida;
  }

  private paramsDe(fn: JFn, conSelf: boolean): string {
    const partes: string[] = conSelf ? ["self"] : [];
    let resto = false;
    for (const p of fn.params) {
      if (p.k === "rest") {
        partes.push("...");
        const nombre = p.pat.k === "name" ? this.nombreDe(p.pat.name) : null;
        if (nombre) {
          this.usados.add(nombre);
          // Se rellena al principio del cuerpo: `local resto = J.argsRest(...)`.
          this.temporalesResto.push({ nombre });
        }
        resto = true;
        continue;
      }
      if (p.k === "name") {
        partes.push(this.nombreDe(p.name));
        this.usados.add(this.nombreDe(p.name));
        continue;
      }
      const tmp = this.nueva("a");
      partes.push(tmp);
      this.temporalesParams.push({ tmp, pat: p });
    }
    return partes.join(", ");
  }

  private temporalesParams: Array<{ tmp: string; pat: JPat }> = [];
  private temporalesResto: Array<{ nombre: string }> = [];

  // ----------------------------------------------------- clases

  private clase(cls: JClass, nombre: string | null): string {
    const nombreLua = nombre ? this.nombreDe(nombre) : this.nueva("cls");
    if (!this.usados.has(nombreLua)) {
      this.linea(`local ${nombreLua};`);
      this.usados.add(nombreLua);
    }
    const base = cls.superClass ? this.expr(cls.superClass) : "nil";
    // El prelude registra la clase con su constructor (`J.clase(base, ctor)`)
    // para poder resolver `super(...)`: sin ese registro no sabe de qué clase
    // viene el método en ejecución. Se emite el constructor primero y se pasa.
    const nombreCtor = this.nueva("ctor");
    const ctor = cls.members.find((m) => m.kind === "ctor");
    const campos = cls.members.filter((m) => (m.kind === "field" || m.kind === "staticField") && m.value);
    const camposInst = campos.filter((m) => m.kind === "field");
    const antesSelf = this.selfActual;
    const antesClase = this.claseActual;
    this.selfActual = true;
    this.claseActual = nombreLua;
    if (ctor || camposInst.length) {
      // El constructor: `super` implícito cuando hay base + campos de instancia.
      const paramsCtor = ctor ? this.paramsDe(ctor.fn!, true) : "";
      const sinSelf = paramsCtor === "self" ? "" : paramsCtor.replace(/^self, /, "");
      const bindsC = this.temporalesParams;
      const restC = this.temporalesResto;
      this.temporalesParams = [];
      this.temporalesResto = [];
      this.linea(`local function ${nombreCtor}(self${sinSelf ? ", " + sinSelf : ""})`);
      this.nivel++;
      // Igual que en `fnComoExpr`: los parámetros con desestructuración, con
      // defecto, y el `...` con nombre se enlazan al principio del cuerpo.
      for (const r of restC) this.linea(`local ${r.nombre} <const> = J.args(...);`);
      for (const t of bindsC) this.desarma(t.pat, t.tmp, "local", false, null);
      if (!ctor && cls.superClass) this.linea(`J.super(${base}, self);`);
      for (const m of camposInst) {
        const k = m.key.k === "str" ? m.key.v : "?";
        this.linea(`self.${this.propSegura(k)} = ${this.conNombre(m.value!, k)};`);
      }
      if (ctor) {
        const antes = this.lineas;
        const nivelAntes = this.nivel;
        this.lineas = [];
        this.nivel = 0;
        this.enTry = 0;
        this.sentencias((ctor.fn!.body as JStat[]));
        const cuerpo = this.lineas;
        this.lineas = antes;
        this.nivel = nivelAntes;
        for (const l of cuerpo) this.linea(l);
      }
      this.nivel--;
      this.linea("end");
    }
    this.linea(`${nombreLua} = J.clase(${base}, ${ctor || camposInst.length ? nombreCtor : "nil"});`);
    // En JavaScript el nombre de la clase es su nombre (`A.name === "A"`) y los
    // métodos declarados viven en `A.prototype`: no son enumerables y no cuentan
    // en `Object.keys(A)`.
    if (nombre !== null) this.linea(`J.nombraClase(${nombreLua}, ${this.cadenaLua(nombre)});`);
    // `String(A)` es el texto de la clase, con su formato original (Node no lo
    // reimprime: devuelve el fuente tal cual, comentarios incluidos).
    if (cls.src !== undefined) this.linea(`J.fuenteClase(${nombreLua}, ${this.cadenaLua(cls.src)});`);
    for (const m of cls.members) {
      if (m.kind === "method") {
        // Un método del cuerpo es propiedad de `A.prototype`, no de `A`: no
        // aparece en `Object.keys(A)` y no se puede pisar con `A.m = …`.
        const claveInst = m.key.k === "str" ? this.cadenaLua(m.key.v) : this.expr(m.key);
        this.linea(`J.metodo(${nombreLua}, ${claveInst}, ${this.fnComoExpr({ ...m.fn!, method: true }, true)});`);
      } else if (m.kind === "staticMethod") {
        // Un método estático NO es enumerable en JavaScript (`Object.keys(A)` no
        // lo lista), así que no va en la tabla de la clase: `J.metodoEstatico`
        // lo guarda aparte y `J.prop`/`J.met` lo encuentran al leerlo.
        const claveEst = m.key.k === "str" ? this.cadenaLua(m.key.v) : this.expr(m.key);
        this.linea(`J.metodoEstatico(${nombreLua}, ${claveEst}, ${this.fnComoExpr({ ...m.fn!, method: false }, false, true)});`);
      }
    }
    this.selfActual = antesSelf;
    this.claseActual = antesClase;
    for (const m of campos) {
      if (m.kind !== "staticField") continue;
      const clave = m.key.k === "str" ? this.cadenaLua(m.key.v) : this.expr(m.key);
      const kv = m.key.k === "str" ? m.key.v : "?";
      this.linea(`J.campoEstatico(${nombreLua}, ${clave}, ${this.conNombre(m.value!, kv)});`);
    }
    return nombreLua;
  }

  propSegura(n: string): string {
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !RESERVADAS.has(n) ? n : `[${this.cadenaLua(n)}]`;
  }

  // ----------------------------------------------------- expresiones

  expr(e: JExpr): string {
    if((e.k==="member"||e.k==="call")&&this.hasOptionalChain(e))return this.emitOptionalChain(e);
    switch (e.k) {
      case "num":
        return String(e.v);
      case "bigint":
        return `${e.v}`;
      case "str":
        return this.cadenaLua(e.v);
      case "bool":
        return e.v ? "true" : "false";
      case "null":
        // El prelude distingue `J.NULO` de `nil`: así `String(null)` da "null",
        // `Number(null)` da 0 y `typeof null` da "object", como en JavaScript.
        return "J.NULO";
      case "undef":
        return "nil";
      case "name": {
        if(this.namedReferences.has(e))return this.lecturaNombre(e);
        const marca = this.marcasAmbito.get(e);
        if (marca !== undefined) {
          // En JavaScript leer un nombre que no existe (o uno en zona muerta)
          // lanza ReferenceError; en Lua daría `nil` y el programa seguiría. El
          // mensaje es el de Node para que el error sea el mismo en los dos.
          const msg = marca === "tdz"
            ? `Cannot access '${e.name}' before initialization`
            : `${e.name} is not defined`;
          return `J.referencia(${this.cadenaLua(msg)})`;
        }
        if (e.name === "NaN") return "(0 / 0)";
        if (e.name === "Infinity") return "math.huge";
        if (this.globales.has(e) && e.name === "queueMicrotask") return "J.queueMicrotask";
        if (this.globales.has(e) && ["setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch"].includes(e.name)) return `J.host.${e.name}`;
        return this.nombreDe(e.name);
      }
      case "this":
        if (!this.selfActual) throw new TraductorError("`this` fuera de un método: Lua no tiene receptor implícito", e.line);
        return "self";
      case "super":
        // El prelude resuelve `super.x` desde la pila de marcos de clase.
        return "J.SUPER";
      case "tmpl": {
        const trozos = e.parts.map((p) => ("s" in p ? this.cadenaLua(p.s) : `J.str(${this.expr(p.e)})`));
        if (!trozos.length) return '""';
        return trozos.length === 1 ? trozos[0] : trozos.join(" .. ");
      }
      case "arr": {
        // Un hueco (`[1,,3]`) NO es `undefined`: `1 in [1,,3]` es false y
        // `forEach` no lo visita, pero `[1, undefined, 3]` sí. En Lua los dos
        // son `nil`, así que el hueco va marcado con `J.hueco()`.
        // El texto del `CallPrinter` va con el `...` para que el `TypeError` de
        // «no iterable» diga lo mismo que Node (`[...o]` → «o is not
        // iterable», `[...o.M()]` → «o.M is not a function or its return value
        // is not iterable»). Sólo se calcula si hay algún `...`.
        const partes = e.items.map((a) =>
          a.spread
            ? `J.ext(${this.expr(a.e)}, ${this.cadenaLua(textoDeLlamada(a.e))})`
            : a.hueco
              ? "J.hueco()"
              : this.expr(a.e),
        );
        return `J.arr(${partes.join(", ")})`;
      }
      case "obj":
        return this.objetoLiteral(e);
      case "fn":
        return e.name!==null&&!e.arrow&&!e.method?this.namedFnComoExpr(e,false):this.fnComoExpr(e,e.method);
      case "class":
        // El nombre de la CLASE EXPRESADA (`const b = class Named {}`) es el
        // suyo, no el de la variable: `b.name === "Named"`. Antes se pasaba
        // `null` y se perdía, y el mensaje de Node al llamarla como función
        // salía en plural.
        return this.clase(e.cls, e.cls.name);
      case "member":
        return this.acceso(e);
      case "call":
        return this.llamada(e);
      case "new": {
        const c = e.callee;if(this.hasOptionalChain(c))throw new TraductorError("new con cadena opcional no incluido",e.line);
        if (c.k === "name" && (c.name === "Map" || c.name === "Set" || c.name === "WeakMap")) {
          return `J.${c.name === "WeakMap" ? "map" : c.name.toLowerCase()}(${this.invoc(e.args)})`;
        }
        return `J.nuevo(${this.expr(c)}${e.args.length ? ", " + this.invoc(e.args) : ""})`;
      }
      case "un":
        return this.unario(e);
      case "bin":
        return this.binario(e);
      case "logic":
        return this.logica(e);
      case "cond": {
        const v = this.nueva("q");
        return `(function() local ${v} = ${this.expr(e.c)}; if ${this.condVar(v)} then return ${this.expr(e.a)} else return ${this.expr(e.b)} end end)()`;
      }
      case "assign":
        return this.asignacionExpresion(e);
      case "upd":
        return this.actualiza(e);
      case "seq": {
        // La coma evalúa cada operando como EXPRESIÓN, no como sentencia: en Lua
        // `(1, 2, 3)` no puede salir `1; 2; return 3` porque `1;` no es
        // sentencia. Los que no son llamada ni asignación se asignan a un
        // temporal desechable (el mismo recurso que `sentenciaExpr`).
        const conEfecto = (x: JExpr): boolean =>
          x.k === "call" || x.k === "new" || x.k === "assign" || x.k === "upd";
        const previos = e.items.slice(0, -1).map((x) =>
          conEfecto(x) ? this.expr(x) : `local ${this.nueva("s")} = ${this.expr(x)}`);
        return `(function() ${previos.map((p) => p + ";").join(" ")} return ${this.expr(e.items[e.items.length - 1])}; end)()`;
      }
      case "paren": {
        const interior = this.expr(e.e);
        // En Lua no se puede llamar a un literal de función sin parentear:
        // `function() … end()` es error de sintaxis, `(function() … end)()` no.
        return e.e.k === "fn" ? `(${interior})` : interior;
      }
      case "spread":
        throw new TraductorError("`...` fuera de una llamada, un arreglo o un patrón", e.line);
      case "seqTag": {
        if (e.tag === "await") return `J.espera(${this.expr(e.e)})`;
        if (e.tag === "supercall") {
          const inner = e.e as Extract<JExpr, { k: "call" }>;
          return `J.SUPER(${this.invoc(inner.args)})`;
        }
        throw new TraductorError(`no sé traducir \`${e.tag}\``, e.line);
      }
      case "regex": {
        const id=resolveHostRegexLiteral(this.hostRegexProfile,e.src,e.flags);if(!id)throw new TraductorError("una expresión regular fuera del perfil",e.line);return `J.regexLiteral(${this.cadenaLua(id)})`;
      }
      default:
        throw new TraductorError(`no sé traducir la expresión \`${(e as { k: string }).k}\``, (e as { line: number }).line ?? 0);
    }
  }

  /**
   * Literal de objeto. Se emite SIEMPRE como `J.obj(clave, valor, …)`: la
   * constructora de tablas de Lua no conserva el orden de inserción, y el
   * orden de `Object.keys`/`JSON.stringify` es observable en JavaScript.
   */
  private objetoLiteral(e: Extract<JExpr, { k: "obj" }>): string {
    const partes: string[] = [];
    for (const pr of e.props) {
      if (pr.kind === "fn") {
        const clave = pr.key.k === "str" ? this.cadenaLua(pr.key.v) : pr.key.k === "num" ? this.cadenaLua(String(pr.key.v)) : this.expr(pr.key);
        const fun = this.lineaDentro(this.fnComoExpr({ ...pr.fn, method: true }, true));
        partes.push(pr.computed ? `(${clave})` : clave, fun);
        continue;
      }
      if (pr.value.k === "spread") {
        // `J.extinto` copia EN el destino que recibe como primer argumento. Sin
        // el `nil` el destino era el propio origen: `{ ..."ab" }` escribía
        // dentro de la cadena (que no tiene sitio) y salía un objeto vacío.
        partes.push("J.extinto(nil, " + this.expr(pr.value.e) + ")");
        continue;
      }
      const clave = pr.computed
        ? `J.clave(${this.expr(pr.key)})`
        : pr.key.k === "num"
          ? this.cadenaLua(String(pr.key.v))
          : pr.key.k === "str"
            ? this.cadenaLua(pr.key.v)
            : this.expr(pr.key);
      // `{ m: function () {} }` nombra la función "m" (NamedEvaluation); un
      // atajo `{ m }` copia una referencia y no la renombra.
      const nombreProp = pr.computed ? null : pr.key.k === "str" ? pr.key.v : pr.key.k === "num" ? String(pr.key.v) : null;
      // `{ h: function (a, b) { return a + b + this.z } }` SÍ tiene receptor: en
      // JavaScript la propiedad de un literal de objeto es un método, aunque se
      // escriba con `function`. Antes se rechazaba con «`this` en una función
      // normal»; ahora se emite como el atajo `{ h(a, b) { … } }`, con `self`
      // delante. La función se marca como método igual que las de `kind ===
      // "fn"`, así que `J.aplica` le pasa el receptor y no lleva `J.sinReceptor`.
      const valorFn = ((): string => {
        let n: JExpr = pr.value;
        while (n.k === "paren") n = n.e;
        if (n.k === "fn" && n.usaThis && !n.arrow) {
          const fun = this.lineaDentro(n.name!==null?this.namedFnComoExpr(n,true):this.fnComoExpr({ ...n, method: true }, true));
          return nombreProp !== null && n.name === null
            ? `J.nombraFn(${fun}, ${this.cadenaLua(nombreProp)})`
            : fun;
        }
        return nombreProp !== null ? this.conNombre(pr.value, nombreProp) : this.expr(pr.value);
      })();
      const valor = valorFn;
      partes.push(clave, valor);
    }
    return `J.obj(${partes.join(", ")})`;
  }

  /** Un literal de función no puede ir en medio de una línea de tabla. */
  lineaDentro(fun: string): string {
    return fun.replace(/\n/g, "\n" + "  ".repeat(this.nivel + 1));
  }

  /**
   * `NamedEvaluation` de JavaScript: un literal de función ANÓNIMO toma el
   * nombre del sitio donde se evalúa, y eso se ve en `f.name` y en
   * `console.log`. Sólo pasa en (1) declaración con inicializador
   * (`const f = function () {}`), (2) asignación a un IDENTIFICADOR
   * (`f = function () {}`), (3) valor de propiedad de un literal de objeto
   * (`{ m: function () {} }`, `{ m() {} }`) y (4) campo de clase
   * (`class K { x = function () {} }`). NO pasa con `o.m = function () {}`
   * (`z.m.name` es `""`), ni en arreglos, ni con un ternario de por medio.
   * Los paréntesis no estorban: `const a = (function () {})` también se llama.
   */
  private conNombre(e: JExpr, nombre: string): string {
    let n: JExpr = e;
    while (n.k === "paren") n = n.e;
    // `const a = class {}` también hereda el nombre (`a.name === "a"`): es la
    // misma `NamedEvaluation`, y se ve en el mensaje de Node cuando la clase se
    // llama como función (`Class constructor a cannot be invoked …`) y en
    // `console.log`.
    const clase = n.k === "class" ? n.cls : n.k === "fn" ? null : null;
    if (n.k === "fn" && n.name === null) {
      return `J.nombraFn(${this.expr(n)}, ${this.cadenaLua(nombre)})`;
    }
    if (n.k === "class" && clase && clase.name === null) {
      return `J.nombraClase(${this.expr(n)}, ${this.cadenaLua(nombre)})`;
    }
    return this.expr(e);
  }

  // A contiguous optional chain is one evaluation, not nested Lua `and/or`
  // expressions. Parentheses break propagation but preserve a member reference
  // if the parenthesized result is immediately called.
  private unparen(e:JExpr):JExpr{while(e.k==="paren")e=e.e;return e;}
  private chainSpine(e:JExpr):Array<Extract<JExpr,{k:"member"}|{k:"call"}>>{const chain:Array<Extract<JExpr,{k:"member"}|{k:"call"}>>=[];while(e.k==="member"||e.k==="call"){chain.unshift(e);e=e.k==="member"?e.obj:e.callee;}return chain;}
  private parenthesizedOptionalReference(e:JExpr):boolean{if(e.k!=="paren")return false;const inner=this.unparen(e);return inner.k==="member"&&this.hasOptionalChain(inner);}
  private hasOptionalChain(e:JExpr):boolean{return this.chainSpine(e).some(n=>n.optional||n.k==="call"&&this.parenthesizedOptionalReference(n.callee));}
  private namespace(e:JExpr):string|null{const n=this.unparen(e);return n.k==="name"&&this.globales.has(n)&&["console","Math","JSON","Object","Array","Number","String"].includes(n.name)?n.name:null;}
  private optionalReference(e:Extract<JExpr,{k:"member"}>):string{
    if(this.hasOptionalChain(e))return this.emitOptionalChain(e,true);
    const r=this.nueva("or"),k=this.nueva("ok"),space=this.namespace(e.obj),obj=space?`J.${space}`:this.expr(e.obj);
    return `(function() local ${r} = ${obj}; local ${k} = ${this.expr(e.prop)}; return J.chainMethod(${r},${k}),${r},${space?"true":"false"}; end)()`;
  }
  private emitOptionalChain(e:JExpr,wantReference=false):string{
    const chain=this.chainSpine(e);const start=chain.findIndex(n=>n.optional||n.k==="call"&&this.parenthesizedOptionalReference(n.callee));
    if(start<0)throw new TraductorError("cadena opcional no reconocida",e.line??0);
    const first=chain[start],prefix=first.k==="member"?first.obj:first.callee,inner=this.unparen(prefix),value=this.nueva("oc");
    const statements:string[]=[];let receiver:string|null=null,plain="false",callableTable=false;
    if(first.k==="call"&&inner.k==="member"){
      receiver=this.nueva("or");plain=this.nueva("op");statements.push(`local ${value},${receiver},${plain} = ${this.optionalReference(inner)};`);
    }else{
      const ns=this.namespace(prefix);let base=ns?`J.${ns}`:this.expr(prefix);
      if(inner.k==="super")throw new TraductorError("cadena opcional super no incluida",e.line??0);
      if(inner.k==="name"&&this.globales.has(inner)&&first.k==="call"){
        const direct:Record<string,string>={Number:"J.Number",String:"J.String",Boolean:"J.t",parseInt:"J.parseInt",parseFloat:"J.parseFloat",isNaN:"J.isNaN",isFinite:"J.isFinite"};
        if(direct[inner.name]){base=direct[inner.name];callableTable=inner.name==="Number"||inner.name==="String";}
        else if(["Array","Map","Set","WeakMap","WeakSet","RegExp","Function","Date"].includes(inner.name))throw new TraductorError("llamada opcional a constructor global no incluida",inner.line);
      }
      if(inner.k==="name"&&this.globales.has(inner)&&["Map","Set","WeakMap","WeakSet","RegExp","Function"].includes(inner.name)&&first.k==="member")throw new TraductorError("cadena opcional de constructor global no incluida",inner.line);
      statements.push(`local ${value} = ${base};`);
    }
    for(let i=start;i<chain.length;i++){
      const n=chain[i];if(n.optional)statements.push(`if ${this.vacio(value)} then return nil; end;`);
      if(n.k==="member"){
        const r=this.nueva("or"),k=this.nueva("ok");statements.push(`local ${r} = ${value}; local ${k} = ${this.expr(n.prop)};`);
        if(chain[i+1]?.k==="call"||wantReference&&i===chain.length-1){statements.push(`${value} = J.chainMethod(${r},${k});`);receiver=r;plain=i===start&&this.namespace(prefix)?"true":"false";}
        else {statements.push(`${value} = ${n.computed?"J.at":"J.prop"}(${r},${k});`);receiver=null;plain="false";}
        callableTable=false;continue;
      }
      // Evaluate arguments only after the nullish guard, in source order, and
      // before checking callability (JS still evaluates arguments for a bad
      // non-null callee). Snapshot spread iterables before later argument effects.
      const args:string[]=[];const firstSpread=n.args.findIndex(a=>a.spread),route=firstSpread===n.args.length-1?'"final"':'"resto"';
      for(const a of n.args){const t=this.nueva("oa");if(a.spread){const desc=this.cadenaLua(textoDeLlamada(a.e));statements.push(`local ${t} = J.arr(J.argsMulti(J.despl(${this.expr(a.e)},${desc},${route})));`);args.push(`J.despl(${t},${desc},${route})`);}else{statements.push(`local ${t} = ${this.expr(a.e)};`);args.push(t);}}
      const invoke=firstSpread<0?args.join(","): `J.argsMulti(${args.join(",")})`,fn=this.nueva("of");
      statements.push(`local ${fn} = ${callableTable?value:`J.llamable(${value},${this.cadenaLua(textoDeLlamada(n.callee))})`};`);
      if(receiver){const direct=`${fn}(${invoke})`,method=`J.aplica(${fn},${receiver}${invoke?","+invoke:""})`;statements.push(plain==="true"?`${value} = ${direct};`:plain==="false"?`${value} = ${method};`:`if ${plain} then ${value} = ${direct}; else ${value} = ${method}; end;`);}
      else statements.push(`${value} = ${fn}(${invoke});`);
      receiver=null;plain="false";callableTable=false;
    }
    return `(function() ${statements.join(" ")} return ${value}${wantReference?`,${receiver??"nil"},${plain}`:""}; end)()`;
  }

  acceso(e: Extract<JExpr, { k: "member" }>): string {
    const obj = this.expr(e.obj);
    const pista = this.pistaDe(e.obj);
    // Cadena opcional sobre algo que se sabe que es nada: `null?.x` no lee nada,
    // vale `undefined`. Sin este corte el acceso se iba por `J.prop` (que lanza,
    // bien para `null.x`) y la variante opcional reventaba la página.
    if(e.optional) return this.emitOptionalChain(e);
    if (!e.computed && e.prop.k === "str") {
      const prop = e.prop.v;
      if (prop === "length" && (pista === "str" || pista === "arr")) {
        return pista === "arr" ? `J.largo(${obj})` : `J.prop(${obj}, "length")`;
      }
      if (pista === "str") return `J.prop(${obj}, ${this.cadenaLua(prop)})`;
      if (pista === "?" || pista === "nil" || pista === "J.NULO") return `J.prop(${obj}, ${this.cadenaLua(prop)})`;
      // Acceso crudo SÓLO cuando el receptor es una tabla Lua de verdad
      // (objeto, función o arreglo). Sobre un número o un booleano, `x.length`
      // revienta en Lua con «attempt to index a number value», y en JavaScript
      // da `undefined`: esos van por `J.prop`, que conoce las cajas de ambos.
      // Sólo `obj` y `arr`: una FUNCIÓN de Lua no se puede indexar
      // (`g.name` → «attempt to index a function value»), y con pista `?` no se
      // sabe qué hay: `J.prop` conoce las cajas de cadena, número y booleano.
      const crudo = this.hostRegexProfile!=="aurora-manifest-v1" && (pista === "obj" || pista === "arr");
      // `5.length` no es Lua (el lexer lee `5.l` como número malformado): un
      // receptor que es un literal numérico va entre paréntesis.
      const receptor = /^-?\d/.test(obj.trim()) ? `(${obj})` : obj;
      if (e.optional) return `(${this.vacio(obj)} and nil or ${crudo ? receptor + this.une(prop) : `J.prop(${obj}, ${this.cadenaLua(prop)})`})`;
      return crudo ? `${receptor}${this.une(prop)}` : `J.prop(${obj}, ${this.cadenaLua(prop)})`;
    }
    const clave = this.expr(e.prop);
    // Acceso con corchetes: se pasa por `J.at`, que es `J.prop`. En JavaScript
    // `o[5]` y `o["5"]` son la MISMA propiedad, y aquí no: el índice de una
    // tabla Lua es el valor que le eches. `porInicio[i] = []` con `i` número y
    // luego `porInicio[k]` con `k` cadena (porque `Object.keys` da cadenas)
    // daba `nil` y el error salía tres líneas más lejos. Se conserva el índice
    // crudo cuando el receptor es arreglo sabido y la clave es entera: allí las
    // claves son numéricas por los dos lados y el Lua generado se lee mejor.
    const entero = /^\d+$/.test(clave.trim());
    const directo = pista === "arr" && entero ? `${obj}[${clave}]` : `J.at(${obj}, ${clave})`;
    return e.optional ? `(${this.vacio(obj)} and nil or ${directo})` : directo;
  }

  /**
   * «Nada» para JavaScript: `undefined` (nil) o `null` (el centinela `J.NULO`).
   * Comparar sólo con `nil` se comía el `null`: `null?.x` y `null ?? d` daban el
   * centinela en vez de `undefined` y del defecto.
   */
  private vacio(v: string): string {
    return `(${v} == nil or ${v} == J.NULO)`;
  }

  /**
   * `true` cuando el静的amente es `null` o `undefined`: sirve para cortar una
   * cadena opcional (`?.`) sin emitir la lectura ni la llamada.
   */
  private nadaSabida(c: JExpr): boolean {
    if (c.k === "null" || c.k === "undef") return true;
    const p = this.pistaDe(c);
    return p === "?" || p === "nil" || p === "J.NULO";
  }

  arguementos(args: Array<{ spread: boolean; e: JExpr }>): string {
    // El mensaje del `TypeError` de un `...` no iterable depende de la POSICIÓN
    // (lo decide `CallBase::ComputeSpreadPosition` de V8 por el primer `...`):
    // si el primer `...` es el último argumento, `CallWithSpread` consulta
    // `Symbol.iterator` y el error es la constante «Spread syntax requires
    // …»; si queda algo detrás, el motor empuja el iterador sin mirarlo y el
    // mensaje es «<tipo> <valor> is not iterable (cannot read property
    // Symbol(Symbol.iterator))». Antes los dos decían «-1 is not iterable».
    const primero = args.findIndex((a) => a.spread);
    const final = primero === args.length - 1;
    return args
      .map((a) =>
        a.spread
          ? `J.despl(${this.expr(a.e)}, ${this.cadenaLua(textoDeLlamada(a.e))}, ${final ? '"final"' : '"resto"'})`
          : this.expr(a.e),
      )
      .join(", ");
  }

  /**
   * Lista de argumentos lista para meter entre paréntesis de llamada. Si hay un
   * `...`, la lista entera pasa por `J.argsMulti`, que devuelve los valores ya
   * extendidos: `f(J.argsMulti(1, J.despl(v), 2))`. En Lua sólo se expande la última
   * expresin de la lista, y `J.despl` por s sola es UN valor (una tabla
   * marcadora), as que `Math.max(J.despl(a))`, `new C(J.despl(a))` o
   * `super(J.despl(a))` llegaban con un argumento-envoltorio en vez de los
   * elementos. Se decide por el AST (`a.spread`), no buscando la cadena
   * `J.despl(` en lo emitido: una cadena del programa poda contenerla.
   */
  invoc(args: Array<{ spread: boolean; e: JExpr }>): string {
    const partes = this.arguementos(args);
    if (!args.some((a) => a.spread)) return partes;
    // `J.args` devuelve UN arreglo (para `function f(...ns)`); lo que va en una
    // llamada es `J.argsMulti`, que devuelve los valores sueltos y así Lua los
    // expande en la posición final de la lista de argumentos.
    return `J.argsMulti(${partes})`;
  }

  /**
   * Llamar un valor que el emisor NO sabe que es una función. Se comprueba la
   * misma expresión una sola vez (nunca dos: `f()()` ejecutaría `f` dos veces)
   * con un IIFE, y el mensaje es el de Node, que `jsCallText.ts` reproduce.
   */
  private llamadaDeValor(valor: string, args: string, callee: JExpr): string {
    const f = this.nueva("f");
    const texto = this.cadenaLua(textoDeLlamada(callee));
    return `(function() local ${f} = ${valor}; if type(${f}) ~= "function" then return J.noEsFuncion(${texto}) end; return ${f}(${args}) end)()`;
  }

  /**
   * Igual que `llamadaDeValor` pero sobre una expresión que ya se evaluó (el
   * método que devolvió `J.met`): si no es función, el `TypeError` de Node.
   */
  private llamable(expr: string, callee: JExpr): string {
    return `(function() local f = ${expr}; if type(f) ~= "function" then return J.noEsFuncion(${this.cadenaLua(textoDeLlamada(callee))}) end; return f end)()`;
  }

  llamada(e: Extract<JExpr, { k: "call" }>): string {
    const callee = e.callee;
    // Globales de JavaScript que en Lua son función del prelude, no tabla.
    const directo: Record<string, string> = {
      // `String` va por la tabla `J.String`, no por `J.str`: `String()` sin
      // argumentos es la cadena vacía, y `J.str` recibe `nil` y da "undefined".
      // `Number` igual: `J.Number` es la tabla llamable, y `Number()` o
      // `Number(...[])` valen 0 mientras que `J.num(nil)` da NaN.
      Number: "J.Number", String: "J.String", Boolean: "J.t", isNaN: "J.isNaN",
      isFinite: "J.isFinite", parseInt: "J.parseInt", parseFloat: "J.parseFloat",
    };
    // Direct native Error constructors are callable as well as constructible.
    // Only scope-proven global names qualify; lexical shadows keep ordinary
    // call lowering. Read the actual binding once so global reassignment is
    // not silently ignored. Error cause/options and spreads are not modeled.
    if (!e.optional && callee.k === "name" && this.globales.has(callee) &&
        ["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError"].includes(callee.name)) {
      if (e.args.length > 1 || e.args.some(a => a.spread)) {
        throw new TraductorError("opciones/cause o spread de constructor Error todavía no soportados", e.line);
      }
      const f = this.nueva("errorCtor");
      const args = this.invoc(e.args);
      return `(function() local ${f} = ${this.expr(callee)}; if ${f} == J.${callee.name} then return J.nuevo(${f}${e.args.length ? ", " + args : ""}) end; if type(${f}) ~= "function" then return J.noEsFuncion(${this.cadenaLua(callee.name)}) end; return ${f}(${args}) end)()`;
    }
    if (callee.k === "name" && directo[callee.name]) {
      return `${directo[callee.name]}(${this.invoc(e.args)})`;
    }
    // `null?.()`, `undefined?.()`: la llamada no ocurre.
    if(e.optional) return this.emitOptionalChain(e);
    if (callee.k === "member" && !callee.computed && callee.obj.k === "name" && callee.prop.k === "str") {
      const base = callee.obj.name;
      const m = callee.prop.v;
      // Espacios de nombres de JavaScript: en el prelude son funciones normales
      // (no reciben receptor), a diferencia de los métodos de arreglo/cadena.
      const ESPACIOS = new Set(["console", "Math", "JSON", "Object", "Array", "Number", "String", "Boolean", "Map", "Set"]);
      if (ESPACIOS.has(base)) return `J.${base}.${m}(${this.invoc(e.args)})`;
      if (base === "Array" && m === "isArray") return `J.esArreglo(${this.invoc(e.args)})`;
      if (base === "Array" && m === "from") return `J.iterador(${this.invoc(e.args)})`;
      if (base === "Number" && (m === "isInteger" || m === "isFinite" || m === "isNaN")) {
        return `J.${m === "isInteger" ? "Number_isInteger" : m === "isFinite" ? "Number_isFinite" : "Number_isNaN"}(${this.invoc(e.args)})`;
      }
          }
    // `super(...)` dentro de un constructor.
    if (callee.k === "seqTag" && callee.tag === "supercall") {
      const inner = callee.e as Extract<JExpr, { k: "call" }>;
      return `J.SUPER(${this.invoc(inner.args)})`;
    }
    // `a.b(...)` y `a[b](...)`: JavaScript pasa `a` como receptor.
    if (callee.k === "member") {
      const obj = this.expr(callee.obj);
      const pista = this.pistaDe(callee.obj);
      const prop = !callee.computed && callee.prop.k === "str" ? callee.prop.v : null;
      // NO se emite `o:metodo(...)`: el azúcar de método de Lua convierte un
      // `nil` en «attempt to call a nil value», y en JavaScript eso es un
      // `TypeError` con el texto de la expresión. Todo va por `J.met` + la
      // comprobación, que es además el contrato del prelude.
      void pista;
      const clave = prop !== null ? this.cadenaLua(prop) : this.expr(callee.prop);
      // Un receptor que no es una variable (lleva una llamada, o un literal de
      // función multi-línea) NO puede copiarse dos veces: `J.met(o,"m")(o, …)`
      // con `o` una llamada con efectos ejecuta dos veces. `b.splice(1,2)`
      // devolvía [4,5] y dejaba b = [1] en la segunda pasada. Se guarda en un
      // temporal dentro de un IIFE, que es además la forma legible.
      if (obj.includes("\n") || /[(`]/.test(obj)) {
        const r = this.nueva("r");
        const m = this.nueva("m");
        const kk = /[(`]/.test(clave) ? this.nueva("k") : null;
        const cabecera = kk ? `local ${kk} = ${clave};` : "";
        const nombreClave = kk ?? clave;
        const interior = `local ${r} = ${obj}; ${cabecera}local ${m} = J.met(${r}, ${nombreClave}); if type(${m}) ~= "function" then return J.noEsFuncion(${this.cadenaLua(textoDeLlamada(callee))}) end; return J.aplica(${m}, ${r}${e.args.length ? ", " + this.invoc(e.args) : ""});`;
        return `(function() ${interior.replace(/\n/g, "\n" + "  ".repeat(this.nivel + 1))} end)()`;
      }
      const resuelto = `J.met(${obj}, ${clave})`;
      // El `J.met` puede devolver `nil` (propiedad que no existe): se comprueba
      // antes de llamar, con el mensaje que escribe Node. `J.aplica` pasa el
      // receptor a quien lo espera: una función normal guardada en la propiedad
      // (`{ g: f }.g(3)`) NO lo espera y con el receptor delante perdía su
      // primer argumento.
      const llamada = `J.aplica(${this.llamable(resuelto, callee)}, ${obj}${e.args.length ? ", " + this.invoc(e.args) : ""})`;
      return e.optional ? `(${this.vacio(obj)} or ${resuelto} == nil) and nil or ${llamada}` : llamada;
    }
    const fun = this.expr(callee);
    const args = this.invoc(e.args);
    if (e.optional) return `(${fun} and ${fun}(${args}) or nil)`;
    // Llamar a algo que no es función lanza `TypeError` en JavaScript; en Lua
    // sería «attempt to call a nil value» (o de un número). `JM.llama` deja el
    // valor y comprueba antes de llamar, una sola vez.
    return this.llamadaDeValor(fun, args, callee);
  }

  unario(e: Extract<JExpr, { k: "un" }>): string {
    const x = this.expr(e.e);
    switch (e.op) {
      case "-": {
        // `-0` no puede salir `(-x)`: en Lua el cero ENTERO no tiene signo, y
        // `-(0 >> 0)` o `-(1 - 1)` daban `0` donde JavaScript da `-0`
        // (`String` distinto, `1/x` distinto). No basta mirar si el operando es
        // el literal `0`: cualquier expresión que valga cero entero pierde el
        // signo. El prelude distingue el cero con signo (`J.neg`), así que el
        // unario va siempre por ahí.
        return `J.neg(${x})`;
      }
      case "+":
        return this.probablementeNumero(e.e) ? x : `J.num(${x})`;
      case "!":
        // `not` liga MENOS que las comparaciones en Lua: `not a == b` es
        // `not (a == b)`, mientras que `!a === b` en JavaScript es `(!a) === b`.
        // Se paréntesis siempre; en posición de condición sobra y no estropea.
        return `(not ${this.cond(e.e)})`;
      case "~":
        return `J.bnot(${x})`;
      case "typeof":
        return `J.tipoDe(${x})`;
      case "void":
        // El operando se evalúa (una llamada con efectos cuenta), pero Lua no
        // admite una expresión suelta como sentencia: `void 0` salía
        // `function() 0; …` y el binario decía «unexpected symbol near '0'».
        // Se descarga en un local de un solo uso.
        return `(function() local _ = ${x}; return nil end)()`;
      case "delete": {
        const t = e.e;if(this.hasOptionalChain(t))throw new TraductorError("delete de cadena opcional no incluido",e.line);
        if (t.k !== "member") throw new TraductorError("`delete` sólo se traduce sobre propiedades (`delete o.k`)", e.line);
        const obj = this.expr(t.obj);
        const clave = t.computed ? this.expr(t.prop) : t.prop.k === "str" ? this.cadenaLua(t.prop.v) : "nil";
        return `J.borra(${obj}, ${clave})`;
      }
      default:
        throw new TraductorError(`operador unario \`${e.op}\``, e.line);
    }
  }

  binario(e: Extract<JExpr, { k: "bin" }>): string {
    return this.binarioDe(e.op, this.expr(e.l), this.expr(e.r), e.line, this.probablementeNumero(e.l) && this.probablementeNumero(e.r));
  }

  binarioDe(op: string, a: string, b: string, linea: number, num = false): string {
    switch (op) {
      case "+":
        // Siempre `J.add`: el atajo `(a + b)` sumaba con ENTEROS de 64 bits de
        // Lua, que no redondean. En JavaScript todo número es un doble, así que
        // `1000000000000001 + 9007199254740992` da 10007199254740992 y en
        // enteros da …993. `J.add` suma en doble y conserva el signo de `-0`.
        void num;
        return `J.add(${a}, ${b})`;
      case "-":
        return `J.sub(${a}, ${b})`;
      case "*":
        // SIEMPRE por `J.mul`: `0 * -1` es `-0` en JavaScript y `0` en Lua con la
        // multiplicación cruda, porque los dos literales son enteros. `+` y `-`
        // no tienen ese problema (un `-0` ya llega como flotante de `J.neg`).
        return `J.mul(${a}, ${b})`;
      case "/":
        return `J.div(${a}, ${b})`;
      case "%":
        return `J.mod(${a}, ${b})`;
      case "**":
        return `J.pow(${a}, ${b})`;
      case "==":
        return `J.eq(${a}, ${b})`;
      case "!=":
        return `(not J.eq(${a}, ${b}))`;
      case "===":
        return `(${a} == ${b})`;
      case "!==":
        return `(${a} ~= ${b})`;
      case "<":
        return `J.menor(${a}, ${b})`;
      case ">":
        return `J.mayor(${a}, ${b})`;
      case "<=":
        return `J.menorIg(${a}, ${b})`;
      case ">=":
        return `J.mayorIg(${a}, ${b})`;
      case "&":
        return `J.band(${a}, ${b})`;
      case "|":
        return `J.bor(${a}, ${b})`;
      case "^":
        return `J.bxor(${a}, ${b})`;
      case "<<":
        return `J.shl(${a}, ${b})`;
      case ">>":
        return `J.shr(${a}, ${b})`;
      case ">>>":
        return `J.shr32(${a}, ${b})`;
      case "in":
        return `J.pertenece(${b}, ${a})`;
      case "instanceof":
        return `J.instanceOf(${a}, ${b})`;
      default:
        throw new TraductorError(`operador \`${op}\``, linea);
    }
  }

  probablementeNumero(e: JExpr): boolean {
    if((e.k==="member"||e.k==="call")&&this.hasOptionalChain(e))return false;
    switch (e.k) {
      case "num":
        return true;
      case "bool":
      case "str":
        return false;
      case "un":
        return e.op === "-" || e.op === "~" ? this.probablementeNumero(e.e) : false;
      case "bin":
        if (e.op === "+") return this.probablementeNumero(e.l) && this.probablementeNumero(e.r);
        return ["-", "*", "/", "%", "**", "&", "|", "^", "<<", ">>", ">>>"].includes(e.op);
      case "paren":
        return this.probablementeNumero(e.e);
      case "upd":
        return true;
      case "member":
        if (!e.computed && e.prop.k === "str") {
          const raiz = this.pistaDe(e.obj);
          // `length` sólo es número seguro en una cadena o un arreglo. En un
          // objeto cualquiera es una propiedad más (y casi siempre `undefined`):
          // `o5.length` con la pista en «num» salía como acceso crudo y el `+`
          // reventaba en Lua con «attempt to perform arithmetic on a nil value».
          if (e.prop.v === "length") return raiz === "str" || raiz === "arr";
          if (raiz === "arr" || raiz === "obj" || raiz === "str") return PISTA_NUM.has(e.prop.v);
          return false;
        }
        return false;
      case "call": {
        const c = e.callee;
        if (c.k === "member" && !c.computed && c.prop.k === "str") {
          const raiz = this.pistaDe(c.obj);
          if (raiz === "str" || raiz === "?") return false;
          if (raiz === "arr") return PISTA_METODOS_ARR.has(c.prop.v) ? false : false;
        }
        return false;
      }
      default:
        return false;
    }
  }

  logica(e: Extract<JExpr, { k: "logic" }>): string {
    const b = this.expr(e.r);
    if (e.op === "&&") {
      const v = this.nueva("l");
      return `(function() local ${v} = ${this.expr(e.l)}; if not ${this.condVar(v)} then return ${v} end return ${b} end)()`;
    }
    if (e.op === "||") {
      const v = this.nueva("l");
      return `(function() local ${v} = ${this.expr(e.l)}; if ${this.condVar(v)} then return ${v} end return ${b} end)()`;
    }
    const v = this.nueva("l");
    return `(function() local ${v} = ${this.expr(e.l)}; if not ${this.vacio(v)} then return ${v} end return ${b} end)()`;
  }

  asignacionExpresion(e: Extract<JExpr, { k: "assign" }>): string {
    const t = e.target;if(this.hasOptionalChain(t))throw new TraductorError("asignación a cadena opcional no incluida",e.line);
    const binding=this.namedReferences.get(t);if(binding&&t.k==="name"){
      const old=this.lecturaNombre(t),value=this.nueva("fnwrite"),fail=binding.strict?'J._lanzaTypeError("Assignment to constant variable."); ':"";
      if(this.opLogica(e.op)){const test=e.op==="||="?`not J.t(${old})`:e.op==="&&="?`J.t(${old})`:`(${old} == nil or ${old} == J.NULO)`;return `(function() if ${test} then local ${value} = ${this.expr(e.value)}; ${fail}return ${value}; end return ${old}; end)()`;}
      const result=e.op==="="?this.conNombre(e.value,t.name):this.compuestoCon(t,e.op,old,this.expr(e.value));return `(function() local ${value} = ${result}; ${fail}return ${value}; end)()`;
    }
    if (this.opLogica(e.op)) return this.asignacionLogica(t, e.op, this.expr(e.value), true, e.value);
    const der = this.expr(e.value);
    if (t.k === "name") {
      const izq = this.nombreDe(t.name);
      this.apuntaPista(t.name, e.value);
      const derecho = e.op === "=" ? this.conNombre(e.value, t.name) : der;
      const nuevo = e.op === "=" ? derecho : this.compuestoCon(t, e.op, this.lecturaNombre(t), der);
      return `(function() ${izq} = ${nuevo}; return ${izq} end)()`;
    }
    if (t.k === "member") {
      const w = this.nueva("w");
      const base = this.receptorParaEscritura(t);
      const leido = this.expr(t);
      const nuevo = e.op === "=" ? w : this.compuestoCon(t, e.op, leido, w);
      return `(function() local ${w} = ${der}; ${base.definicion}${this.escritura(t, base.obj, nuevo)}; return ${w} end)()`;
    }
    if (t.k === "arr" || t.k === "obj") {
      throw new TraductorError("la desestructuración sólo se traduce en una declaración (`const {a} = o`)", e.line);
    }
    throw new TraductorError("no sé traducir esta asignación", e.line);
  }

  /** `x += y` sobre una lectura ya emitida. */
  compuestoCon(objetivo: JExpr, op: string, lectura: string, valor: string): string {
    const base = op.slice(0, -1);
    if (base === "=") return valor;
    return this.binarioDe(base, lectura, valor, objetivo.line ?? 0);
  }

  /** El receptor se guarda en un temporal si calcularlo tiene efectos. */
  receptorParaEscritura(t: Extract<JExpr, { k: "member" }>): { obj: string; definicion: string } {
    const o = t.obj;
    if (o.k === "name" || o.k === "member" || o.k === "this") return { obj: this.expr(o), definicion: "" };
    const tmp = this.nueva("r");
    return { obj: tmp, definicion: `local ${tmp} = ${this.expr(o)}; ` };
  }

  escritura(t: Extract<JExpr, { k: "member" }>, obj: string, valor: string): string {
    const pista = this.pistaDe(t.obj);
    if (!t.computed && t.prop.k === "str") {
      // Siempre por `J.escribe`. El acceso crudo (`o.k = v`) se saltaba las
      // metatablas: en un `Map`/`Set` la clave no entraba en el orden de
      // `Object.keys`, y una propiedad con `undefined` no quedaba marcada como
      // PRESENTE. `J.escribe` además tiene el no-op del modo suelto para
      // números, booleanos y cadenas, que es por lo que existía el atajo.
      void pista;
      return `J.escribe(${obj}, ${this.cadenaLua(t.prop.v)}, ${valor})`;
    }
    return `J.escribe(${obj}, ${this.expr(t.prop)}, ${valor})`;
  }

  /** `.nombre` o `["nombre"]` según el nombre sea un identificador Lua usable. */
  une(nombre: string): string {
    const clave = this.propSegura(nombre);
    return `${clave.startsWith("[") ? "" : "."}${clave}`;
  }

  actualiza(e: Extract<JExpr, { k: "upd" }>): string {
    const x = e.e;if(this.hasOptionalChain(x))throw new TraductorError("actualización de cadena opcional no incluida",e.line);
    const binding=this.namedReferences.get(x);if(binding&&x.k==="name"){const old=this.nueva("fnold"),value=this.nueva("fnnew"),fail=binding.strict?'J._lanzaTypeError("Assignment to constant variable."); ':"";return `(function() local ${old} = J.num(${this.lecturaNombre(x)}); local ${value} = ${old} ${e.op==="++"?"+":"-"} 1; ${fail}return ${e.pre?value:old}; end)()`;}
    if (x.k !== "name" && x.k !== "member") {
      throw new TraductorError("`++`/`--` sobre una expresión que no es variable ni propiedad", e.line);
    }
    // Temporal con nombre propio: el `local v` a secas se comía un `v` del
    // programa (`o[v]++` escribía en la clave equivocada, porque el índice se
    // leía después de sombra). Y la suma pasa por `J.num` cuando el tipo no se
    // conoce, igual que en posición de sentencia.
    const v = this.nueva("v");
    if (x.k === "name") {
      // En JavaScript `p++` deja un número en `p`, también cuando la expresión
      // se lee: si la pista se quedara en "obj", el siguiente `p.k` saldría como
      // acceso crudo sobre un número y Lua cortaba.
      this.pistaVars.set(x.name, "num");
      const n = this.nombreDe(x.name);
      const leido = this.lecturaNombre(x);
      return e.pre
        ? `(function() ${n} = ${this.sumando(x, leido, e.op === "++" ? 1 : -1)}; return ${n} end)()`
        : // `x++` devuelve el valor VIEJO ya convertido a número: `true--` da 1,
          // no `true` (ToNumeric antes de devolver). Sin el `J.num` el temporal
          // conservaba el booleano y `console.log(n--)` imprimía `true`.
          `(function() local ${v} = J.num(${leido}); ${n} = ${this.sumando(x, n, e.op === "++" ? 1 : -1)}; return ${v} end)()`;
    }
    const base = this.receptorParaEscritura(x);
    const leido = this.expr(x);
    if (e.pre) {
      return `(function() ${base.definicion}local ${v} = ${this.sumando(x, leido, e.op === "++" ? 1 : -1)}; ${this.escritura(x, base.obj, v)}; return ${v} end)()`;
    }
    return `(function() ${base.definicion}local ${v} = J.num(${leido}); ${this.escritura(x, base.obj, this.sumando(x, v, e.op === "++" ? 1 : -1))}; return ${v} end)()`;
  }

  cond(e: JExpr): string {
    if (e.k === "bool") return e.v ? "true" : "false";
    return `J.t(${this.expr(e)})`;
  }

  condVar(v: string): string {
    return `J.t(${v})`;
  }

  objetivo(e: JExpr): string {
    if (e.k === "name") return this.nombreDe(e.name);
    if (e.k === "member") return this.acceso(e);
    throw new TraductorError("no sé asignar sobre esta expresión", e.line ?? 0);
  }

  objetivoNombre(n: string): string {
    return this.nombreDe(n);
  }

  // ----------------------------------------------------- pistas de tipo

  private aplicaHintDeclarado(pat: JPat, p: Pista): void {
    if (pat.k === "name") this.pistaVars.set(pat.name, p);
  }

  /** El tipo del objetivo de una escritura ya no se sabe (bucle, `for…of`). */
  olvidaPista(t: JExpr): void {
    if (t.k === "name") this.pistaVars.set(t.name, "?");
  }

  apuntaPista(nombre: string, e: JExpr): void {
    const p = this.pistaDe(e);
    const antes = this.pistaVars.get(nombre);
    this.pistaVars.set(nombre, antes && antes !== p ? "?" : p);
  }

  /**
   * Pista de una asignación LÓGICA (`&&=`, `||=`, `??=`): el resultado es uno de
   * los dos operandos, así que sólo se conserva la pista si los dos coinciden.
   * Sin esto, `o3 *= {…}` (aritmética, siempre número) heredaba la pista «obj»
   * del valor y `(o3 *= {…}).length` salía como acceso crudo sobre un número.
   */
  apuntaPistaLogica(nombre: string, valor: JExpr): void {
    const p = this.pistaDe(valor);
    const antes = this.pistaVars.get(nombre) ?? "?";
    this.pistaVars.set(nombre, antes === p ? p : "?");
  }

  private aplicPistaDeLlamada(c: JExpr): Pista {
    if (c.k !== "member" || c.computed || c.prop.k !== "str") return "?";
    const raiz = this.pistaDe(c.obj);
    const m = c.prop.v;
    if (raiz === "str") {
      if (PISTA_CADENA.has(m)) return m === "split" ? "arr" : "str";
      if (m === "indexOf" || m === "lastIndexOf" || m === "charCodeAt" || m === "search") return "num";
      if (m === "includes" || m === "startsWith" || m === "endsWith") return "bool";
      return "?";
    }
    if (raiz === "arr") {
      if (m === "join") return "str";
      if (PISTA_ARREGLO.has(m)) return "arr";
      if (m === "indexOf" || m === "includes") return m === "includes" ? "bool" : "num";
      if (m === "push" || m === "pop" || m === "shift" || m === "unshift") return m === "pop" || m === "shift" ? "?" : "num";
      return "?";
    }
    if (c.obj.k === "name") {
      const base = c.obj.name;
      if (base === "Object" && (m === "keys" || m === "values" || m === "entries" || m === "fromEntries")) return "arr";
      if (base === "JSON" && m === "stringify") return "str";
      if (base === "Math") return "num";
      if (base === "String") return "str";
      if (base === "Number" || base === "parseInt" || base === "parseFloat") return "num";
      if (base === "Array" && m === "isArray") return "bool";
    }
    return "?";
  }

  pistaDe(e: JExpr): Pista {
    if((e.k==="member"||e.k==="call")&&this.hasOptionalChain(e))return "?";
    switch (e.k) {
      case "str":
      case "tmpl":
        return "str";
      case "num":
      case "bigint":
        return "num";
      case "bool":
        return "bool";
      case "null":
        // El prelude distingue `J.NULO` de `nil`: así `String(null)` da "null",
        // `Number(null)` da 0 y `typeof null` da "object", como en JavaScript.
        return "J.NULO";
      case "undef":
        return "nil";
      case "arr":
        return "arr";
      case "obj":
        return "obj";
      case "fn":
        return "fn";
      case "class":
        return "fn";
      case "name":
        return this.namedReferences.has(e)?"fn":this.pistaVars.get(e.name) ?? "?";
      case "this":
        return "obj";
      case "paren":
        return this.pistaDe(e.e);
      case "un":
        if (e.op === "!" || e.op === "delete") return "bool";
        if (e.op === "typeof") return "str";
        return "num";
      case "logic": {
        // `?? ` devuelve el lado izquierdo salvo que sea null/undefined, así que
        // el valor puede venir de los DOS. Con `a ?? b` donde sólo uno es
        // arreglo, la pista "arr" hacía `a6[2]` como acceso crudo y sobre un
        // booleano Lua revienta («attempt to index a boolean value») donde Node
        // da `undefined`.
        const l = this.pistaDe(e.l);
        const r = this.pistaDe(e.r);
        return l === r ? l : "?";
      }
      case "cond":
        return this.pistaDe(e.a) === this.pistaDe(e.b) ? this.pistaDe(e.a) : "?";
      case "seq":
        return this.pistaDe(e.items[e.items.length - 1]);
      case "assign":
        // Sólo `=` transmite la pista del valor; ver `case "assign"` de la
        // sentencia: `x *= y` siempre deja un número.
        if (e.op === "=") return this.pistaDe(e.value);
        if (this.opLogica(e.op)) {
          const destino = e.target.k === "name" ? this.pistaVars.get(e.target.name) ?? "?" : "?";
          return destino === this.pistaDe(e.value) ? destino : "?";
        }
        return "num";
      case "upd":
        return "num";
      case "member": {
        if (!e.computed && e.prop.k === "str") {
          if (e.prop.v === "length") {
            const raiz = this.pistaDe(e.obj);
            return raiz === "str" || raiz === "arr" ? "num" : "?";
          }
          const raiz = this.pistaDe(e.obj);
          if (raiz === "str" || raiz === "arr" || raiz === "obj") return "?";
        }
        return "?";
      }
      case "call":
        return this.aplicPistaDeLlamada(e.callee);
      case "new":
        // XHR is a guest host facade, not a plain Lua property map. Reads
        // must pass through J.prop for status, response and identity.
        if(e.callee.k==="name"&&e.callee.name==="XMLHttpRequest"&&this.globales.has(e.callee))return "?";
        return "obj";
      default:
        return "?";
    }
  }
}

