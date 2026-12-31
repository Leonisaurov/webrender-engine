/**
 * Análisis de ámbitos de JavaScript, para dos cosas que el traductor no puede
 * adivinar emitiendo sobre la marcha:
 *
 *  - **`ReferenceError: x is not defined`**: leer un nombre que no existe no es
 *    `undefined` en JavaScript, es un error. En Lua una global sin declarar vale
 *    `nil`, así que el traductor tenía que inventarse algo; antes no lanzaba y
 *    `console.log(p19)` imprimía «undefined» donde Node cortaba el programa.
 *  - **TDZ**: `let x` no existe desde el principio del bloque, sino desde el
 *    principio con la marca de «no inicializada». Leerla antes lanza
 *    `ReferenceError`, y JavaSript lo llama zona muerta temporal.
 *
 * El análisis es estático y conservador: sólo marca lecturas que puede
 * demostrar. Lo que no sabe —una función anidada que lee un `let` de fuera, que
 * puede llamarse después de inicializado— se deja pasar. Marcar de más rompería
 * programas que hoy funcionan, y eso es peor que no marcar.
 */

import type { JExpr, JFn, JPat, JStat } from "./jsParser.ts";

export type Marca = "noDeclerada" | "tdz";

/**
 * Globales que existen aunque el programa no los declare. La lista incluye las
 * que el prelude define y las de JavaScript que un programa puede leer sin más;
 * `typeof Date` tiene que dar "function", no un `ReferenceError`.
 */
export const GLOBALES_JS = new Set([
  "console", "Math", "JSON", "Object", "Array", "Number", "String", "Boolean",
  "ArrayBuffer", "DataView", "Uint8Array", "Uint8ClampedArray", "Int8Array", "Uint16Array",
  "Int16Array", "Uint32Array", "Int32Array", "Float32Array", "Float64Array",
  "Map", "Set", "WeakMap", "WeakSet", "Date", "RegExp", "Function", "Symbol",
  "Promise", "queueMicrotask", "setTimeout", "setInterval", "clearTimeout", "clearInterval", "fetch", "XMLHttpRequest", "BigInt", "Intl", "Error", "TypeError", "RangeError",
  "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError",
  "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURI", "decodeURI",
  "encodeURIComponent", "decodeURIComponent", "structuredClone", "globalThis",
  "undefined", "Infinity", "NaN", "null", "this", "arguments",
]);

interface Ambito {
  tipo: "funcion" | "bloque";
  /** Nombres de `var` y de declaraciones de función del cuerpo (hoisted). */
  vars: Set<string>;
  /** Nombres de `let`/`const`/`class` del bloque. */
  lex: Set<string>;
  /** De los de `lex`, los que aún no se han inicializado (zona muerta). */
  tdz: Set<string>;
  privateFunction?:JFn;
}

/** Private environment of a named function expression, not a declaration. */
export interface NamedFunctionReference { fn:JFn; strict:boolean }
function hasStrictDirective(body:JStat[]){for(const s of body){if(s.k!=="expr"||s.e.k!=="str")break;if(s.e.raw==='"use strict"'||s.e.raw==="'use strict'")return true;}return false;}
/** Asigna la marca a cada nodo de nombre que la merece. */
export function marcarAmbitos(cuerpo: JStat[], globales?: Set<object>, named?:Map<object,NamedFunctionReference>,unboundWrites?:Set<object>): Map<object, Marca> {
  const marcas = new Map<object, Marca>();
  const asignados = new Set<string>();
  recolectarAsignados(cuerpo, asignados);

  const pila: Ambito[] = [{ tipo: "funcion", vars: new Set(), lex: new Set(), tdz: new Set() }];
  let indiceFuncion = 0;let strict=hasStrictDirective(cuerpo);
  const privateWrites=new Set<string>(),globalWrites=new Set<string>(),skippedReads:Array<{name:string,node:object,typeof:boolean}>=[];

  const actual = (): Ambito => pila[pila.length - 1];

  const nombreEn = (nombre: string): { ambito: Ambito; indice: number } | null => {
    for (let i = pila.length - 1; i >= 0; i--) {
      const a = pila[i];
      if (a.lex.has(nombre)) return { ambito: a, indice: i };
      if (a.tipo === "funcion" && a.vars.has(nombre)) return { ambito: a, indice: i };
    }
    return null;
  };

  const leer = (nombre: string, nodo: object, esTypeof: boolean): void => {
    const donde = nombreEn(nombre);
    if (donde !== null) {
      // Una lectura en TDZ sólo se señala dentro de la MISMA función: si el
      // nombre lo declara un ámbito de fuera, la función puede llamarse cuando
      // ya esté inicializado, y marcarlo daría errores que Node no da.
      if(donde.ambito.privateFunction)named?.set(nodo,{fn:donde.ambito.privateFunction,strict});
      if (donde.ambito.tdz.has(nombre) && donde.indice >= indiceFuncion) marcas.set(nodo, "tdz");
      return;
    }
    if (GLOBALES_JS.has(nombre)) { globales?.add(nodo); return; }
    if (asignados.has(nombre)){skippedReads.push({name:nombre,node:nodo,typeof:esTypeof});return;}
    // `typeof xyz` con `xyz` inexistente da "undefined" y NO lanza.
    if (esTypeof) return;
    marcas.set(nodo, "noDeclerada");
  };

  const escribir=(nombre:string,nodo:object)=>{const where=nombreEn(nombre);if(where?.ambito.privateFunction){privateWrites.add(nombre);named?.set(nodo,{fn:where.ambito.privateFunction,strict});}else if(!where){globalWrites.add(nombre);unboundWrites?.add(nodo);}};
  const nombresDePat = (pat: JPat, out: Set<string>): void => {
    switch (pat.k) {
      case "name":
        out.add(pat.name);
        return;
      case "def":
        nombresDePat(pat.pat, out);
        return;
      case "rest":
        nombresDePat(pat.pat, out);
        return;
      case "arr":
        for (const it of pat.items) if (it) nombresDePat(it, out);
        return;
      case "obj":
        for (const pr of pat.props) nombresDePat(pr.pat, out);
        return;
      default:
        return;
    }
  };

  /** `var` y `function` de todo el cuerpo, sin entrar en funciones anidadas. */
  const hoisted = (stats: JStat[], out: Set<string>): void => {
    for (const s of stats) {
      switch (s.k) {
        case "decl":
          if (s.kind === "var") for (const d of s.decls) nombresDePat(d.id, out);
          break;
        case "fn":
          out.add(s.name);
          break;
        case "block":
          hoisted(s.body, out);
          break;
        case "if":
          if (s.then.k === "block") hoisted(s.then.body, out);
          else hoisted([s.then], out);
          if (s.alt) {
            if (s.alt.k === "block") hoisted(s.alt.body, out);
            else hoisted([s.alt], out);
          }
          break;
        case "while":
        case "dowhile":
          if (s.body.k === "block") hoisted(s.body.body, out);
          else hoisted([s.body], out);
          break;
        case "for":
          if (s.init && s.init.k === "decl" && s.init.kind === "var") {
            for (const d of s.init.decls) nombresDePat(d.id, out);
          }
          if (s.body.k === "block") hoisted(s.body.body, out);
          else hoisted([s.body], out);
          break;
        case "forof":
        case "forin":
          if (s.left.k === "decl" && s.left.kind === "var") {
            for (const d of s.left.decls) nombresDePat(d.id, out);
          }
          if (s.body.k === "block") hoisted(s.body.body, out);
          else hoisted([s.body], out);
          break;
        case "try":
          if (s.block.k === "block") hoisted(s.block.body, out);
          if (s.handler) {
            if (s.handler.body.k === "block") hoisted(s.handler.body.body, out);
            else hoisted([s.handler.body], out);
          }
          if (s.final && s.final.k === "block") hoisted(s.final.body, out);
          break;
        case "switch":
          for (const c of s.cases) hoisted(c.body, out);
          break;
        case "label":
          if (s.body.k === "block") hoisted(s.body.body, out);
          else hoisted([s.body], out);
          break;
        default:
          break;
      }
    }
  };

  /**
   * Las declaraciones léxicas existen desde el PRINCIPIO de su bloque, pero sin
   * inicializar. Por eso `let o2` al final de un bucle tapa a un `o2` de fuera
   * desde la primera línea: leerlo antes es `ReferenceError`, no el de fuera.
   * Se apuntan antes de recorrer el bloque, en zona muerta.
   */
  const preScanLex = (stats: JStat[], a: Ambito): void => {
    for (const s of stats) {
      if (s.k === "decl" && s.kind !== "var") {
        const nombres = new Set<string>();
        for (const d of s.decls) nombresDePat(d.id, nombres);
        for (const n of nombres) {
          a.lex.add(n);
          a.tdz.add(n);
        }
      } else if (s.k === "class") {
        a.lex.add(s.name);
        a.tdz.add(s.name);
      }
    }
  };

  const conBloque = (f: () => void, stats?: JStat[]): void => {
    const a: Ambito = { tipo: "bloque", vars: new Set(), lex: new Set(), tdz: new Set() };
    if (stats) preScanLex(stats, a);
    pila.push(a);
    f();
    pila.pop();
  };

  const conFuncion = (fn:JFn, expression=false, forcedStrict=false): void => {
    const antes=indiceFuncion,strictAntes=strict;
    strict=strict||forcedStrict||(Array.isArray(fn.body)&&hasStrictDirective(fn.body));
    const privateName=expression&&!fn.arrow&&!fn.method&&fn.name;
    if(privateName)pila.push({tipo:"bloque",vars:new Set(),lex:new Set([privateName]),tdz:new Set(),privateFunction:fn});
    const a: Ambito = { tipo: "funcion", vars: new Set(), lex: new Set(), tdz: new Set() };
    for (const p of fn.params) nombresDePat(p, a.vars);
    pila.push(a);indiceFuncion=pila.length-1;
    // The private binding is visible to default expressions before body-local
    // var/lexical declarations. Parameters can shadow the private name.
    const defaults=(pat:JPat):void=>{switch(pat.k){case "def":expresion(pat.def);defaults(pat.pat);break;case "rest":defaults(pat.pat);break;case "arr":pat.items.forEach(p=>{if(p)defaults(p)});break;case "obj":pat.props.forEach(p=>{if(p.computed)expresion(p.key);defaults(p.pat)});break;}};
    if(privateName)fn.params.forEach(defaults);
    if (Array.isArray(fn.body)) {hoisted(fn.body,a.vars);preScanLex(fn.body,a);sentencias(fn.body);}else expresion(fn.body);
    pila.pop();if(privateName)pila.pop();indiceFuncion=antes;strict=strictAntes;
  };

  const sentencias = (stats: JStat[]): void => {
    for (const s of stats) sentencia(s);
  };

  const sentencia = (s: JStat): void => {
    switch (s.k) {
      case "decl": {
        for (const d of s.decls) {
          if (s.kind !== "var") {
            // El nombre ya está en el bloque (y en zona muerta) desde el
            // principio: aquí se evalúa el inicializador —`let x = x` lanza— y
            // se saca de la zona muerta.
            const nombres = new Set<string>();
            nombresDePat(d.id, nombres);
            if (d.init) expresion(d.init);
            for (const n of nombres) actual().tdz.delete(n);
          } else if (d.init) {
            expresion(d.init);
          }
        }
        return;
      }
      case "expr":
        expresion(s.e);
        return;
      case "if":
        expresion(s.c);
        rama(s.then);
        if (s.alt) rama(s.alt);
        return;
      case "block":
        conBloque(() => sentencias(s.body), s.body);
        return;
      case "while":
      case "dowhile":
        expresion(s.c);
        rama(s.body);
        return;
      case "for":
        conBloque(() => {
          // El `let` de la cabecera vive en el ámbito del bucle: existe desde
          // antes de probar `test` (en zona muerta hasta que corre `init`).
          if (s.init && s.init.k === "decl" && s.init.kind !== "var") {
            const nombres = new Set<string>();
            for (const d of s.init.decls) nombresDePat(d.id, nombres);
            for (const n of nombres) {
              actual().lex.add(n);
              actual().tdz.add(n);
            }
          }
          if (s.init) sentencia(s.init);
          if (s.test) expresion(s.test);
          if (s.update) expresion(s.update);
          rama(s.body);
        });
        return;
      case "forof":
      case "forin":
        // El `let`/`const` de la cabecera abre SU ámbito antes de evaluar el
        // lado derecho: `for (const k in k)` lee `k` en zona muerta y lanza
        // ReferenceError (comprobado en Node). Antes se evaluaba `s.right`
        // fuera del bloque, así que `k` era el de fuera y el programa seguía
        // imprimiendo iteraciones que en JavaScript nunca llegan a verse.
        conBloque(() => {
          // La binding se declara ANTES de visitar el lado derecho: es lo que
          // hace que `for (const k in k)` marque esa lectura como zona muerta.
          // (Al revés no sirve: `marcasAmbito` se rellena al visitar.)
          if (s.left.k === "decl" && s.left.kind !== "var") {
            const nombres = new Set<string>();
            for (const d of s.left.decls) nombresDePat(d.id, nombres);
            for (const n of nombres) {
              actual().lex.add(n);
              actual().tdz.add(n);
            }
          }
          expresion(s.right);
          if (s.left.k === "decl" && s.left.kind !== "var") {
            // ya está en lex/tdz
          } else if (s.left.k === "decl") {
            for (const d of s.left.decls) if (d.init) expresion(d.init);
          } else if (s.left.k === "expr") {
            if(s.left.e.k==="name")escribir(s.left.e.name,s.left.e);
            expresion(s.left.e);
          }
          // El lado derecho ya se evaluó: la binding queda inicializada en cada
          // vuelta, así que el CUERPO puede leerla. Sin sacarla de la zona
          // muerta, `for (const k in o) console.log(k)` lanzaba ReferenceError
          // en el cuerpo (que es legal) y se rompían los tres casos con bucle.
          if (s.left.k === "decl" && s.left.kind !== "var") {
            for (const d of s.left.decls) {
              const nombres = new Set<string>();
              nombresDePat(d.id, nombres);
              for (const n of nombres) actual().tdz.delete(n);
            }
          }
          rama(s.body);
        });
        return;
      case "return":
        if (s.value) expresion(s.value);
        return;
      case "throw":
        expresion(s.e);
        return;
      case "try":
        if (s.block.k === "block") {
          const cuerpoTry = (s.block as Extract<JStat, { k: "block" }>).body;
          conBloque(() => sentencias(cuerpoTry), cuerpoTry);
        }
        if (s.handler) {
          conBloque(() => {
            if (s.handler!.param) {
              const nombres = new Set<string>();
              nombresDePat(s.handler!.param, nombres);
              for (const n of nombres) actual().lex.add(n);
            }
            if (s.handler!.body.k === "block") sentencias(s.handler!.body.body);
            else sentencias([s.handler!.body]);
          });
        }
        if (s.final) rama(s.final);
        return;
      case "switch":
        expresion(s.d);
        conBloque(() => {
          // Los `let` de cualquier caso viven en el bloque del switch, y en zona
          // muerta hasta que su `case` se ejecuta.
          for (const c of s.cases) {
            for (const st of c.body) {
              if (st.k === "decl" && st.kind !== "var") {
                for (const d of st.decls) nombresDePat(d.id, actual().lex);
              }
            }
          }
          // Las expresiones de los `case` se evalúan ANTES que ningún cuerpo, y
          // con los nombres léxicos de TODOS los casos ya en zona muerta:
          // `switch (x) { case y: let y = 1 }` es ReferenceError, no el `y` de
          // fuera. Antes no se visitaban siquiera, así que no saltaba.
          for (const c of s.cases) {
            for (const st of c.body) {
              if (st.k === "decl" && st.kind !== "var") {
                for (const d of st.decls) nombresDePat(d.id, actual().tdz);
              }
            }
          }
          for (const c of s.cases) if (c.test) expresion(c.test);
          for (const c of s.cases) {
            for (const st of c.body) {
              if (st.k === "decl" && st.kind !== "var") {
                const nombres = new Set<string>();
                for (const d of st.decls) nombresDePat(d.id, nombres);
                for (const n of nombres) actual().tdz.add(n);
                for (const d of st.decls) if (d.init) expresion(d.init);
                for (const n of nombres) actual().tdz.delete(n);
              } else {
                sentencia(st);
              }
            }
          }
        });
        return;
      case "label":
        rama(s.body);
        return;
      case "fn":
        conFuncion(s.fn);
        return;
      case "class": {
        // El nombre de la clase está en el bloque desde el principio, y en zona
        // muerta hasta esta línea (`new K11` antes de `class K11` lanza).
        actual().lex.add(s.name);
        if (s.cls.superClass) expresion(s.cls.superClass);
        actual().tdz.delete(s.name);
        for (const m of s.cls.members) {
          if (m.computed) expresion(m.key);
          if (m.fn) conFuncion(m.fn,false,true);
          else if (m.value) expresion(m.value);
        }
        return;
      }
      case "break":
      case "continue":
      case "empty":
      case "debugger":
        return;
      default:
        return;
    }
  };

  /** El cuerpo de un `if`/bucle: sentencia suelta o bloque. */
  const rama = (s: JStat): void => {
    if (s.k === "block") conBloque(() => sentencias(s.body), s.body);
    else sentencia(s);
  };

  const expresion = (e: JExpr): void => {
    switch (e.k) {
      case "name":
        leer(e.name, e, false);
        return;
      case "this":
      case "super":
      case "num":
      case "bigint":
      case "str":
      case "bool":
      case "null":
      case "undef":
      case "regex":
        return;
      case "tmpl":
        for (const p of e.parts) if ("e" in p) expresion(p.e);
        return;
      case "arr":
        for (const a of e.items) expresion(a.e);
        return;
      case "obj":
        for (const p of e.props) {
          if (p.computed) expresion(p.key);
          if (p.kind === "fn") conFuncion(p.fn);
          else expresion(p.value);
        }
        return;
      case "fn":
        conFuncion(e,true);
        return;
      case "class":
        if (e.cls.superClass) expresion(e.cls.superClass);
        for (const m of e.cls.members) {
          if (m.computed) expresion(m.key);
          if (m.fn) conFuncion(m.fn,false,true);
          else if (m.value) expresion(m.value);
        }
        return;
      case "member":
        expresion(e.obj);
        if (e.computed) expresion(e.prop);
        return;
      case "call":
        expresion(e.callee);
        for (const a of e.args) expresion(a.e);
        return;
      case "new":
        expresion(e.callee);
        for (const a of e.args) expresion(a.e);
        return;
      case "un":
        if (e.op === "typeof" && e.e.k === "name") leer(e.e.name, e.e, true);
        else if (e.op === "delete" && e.e.k === "member") expresion(e.e.obj);
        else expresion(e.e);
        return;
      case "bin":
      case "logic":
        expresion(e.l);
        expresion(e.r);
        return;
      case "cond":
        expresion(e.c);
        expresion(e.a);
        expresion(e.b);
        return;
      case "assign":
        if(e.target.k==="name")escribir(e.target.name,e.target);
        // El objetivo de `=` es una ESCRITURA: asignar a un nombre inexistente
        // crea una global (modo no estricto), no lanza. Con `+=` y compañía sí
        // se lee primero, y ahí el error de JavaScript es el mismo.
        if (e.op !== "=") {
          if (e.target.k === "name") leer(e.target.name, e.target, false);
          else if (e.target.k === "member") {
            expresion(e.target.obj);
            if (e.target.computed) expresion(e.target.prop);
          }
        } else if (e.target.k === "member") {
          expresion(e.target.obj);
          if (e.target.computed) expresion(e.target.prop);
        }
        expresion(e.value);
        return;
      case "upd":
        if (e.e.k === "name") {escribir(e.e.name,e.e);leer(e.e.name,e.e,false);}
        else if (e.e.k === "member") {
          expresion(e.e.obj);
          if (e.e.computed) expresion(e.e.prop);
        }
        return;
      case "seq":
        for (const x of e.items) expresion(x);
        return;
      case "spread":
        expresion(e.e);
        return;
      case "paren":
        expresion(e.e);
        return;
      case "seqTag":
        expresion(e.e);
        return;
      default:
        return;
    }
  };

  // El cuerpo del programa es un ámbito de función: sus `var` y `function` se
  // hoistean y sus `let`/`const` también existen desde el principio (en zona
  // muerta). Sin esto, un `const` de la primera línea no se conocía.
  hoisted(cuerpo, pila[0].vars);
  preScanLex(cuerpo, pila[0]);
  sentencias(cuerpo);
  for(const skipped of skippedReads)if(privateWrites.has(skipped.name)&&!globalWrites.has(skipped.name)&&!skipped.typeof)marcas.set(skipped.node,"noDeclerada");
  return marcas;
}

/**
 * Nombres a los que el programa ASIGNA sin declararlos. En modo no estricto
 * (`x = 1`) eso crea una global, y una lectura posterior es legal: marcarla
 * como `ReferenceError` rompería el programa.
 */
function recolectarAsignados(n: unknown, out: Set<string>): void {
  if (Array.isArray(n)) {
    for (const x of n) recolectarAsignados(x, out);
    return;
  }
  if (n === null || typeof n !== "object") return;
  const o = n as Record<string, unknown>;
  if (o.k === "assign" && o.op === "=") {
    const t = o.target as { k?: string; name?: string } | undefined;
    if (t && t.k === "name" && typeof t.name === "string") out.add(t.name);
  }
  // `for (o1 of …)` sin declaración ASIGNA a `o1` (`var` implícito en el modo
  // suelto de Node): es una creación, no una lectura de algo inexistente.
  if ((o.k === "forof" || o.k === "forin") && o.left && typeof o.left === "object") {
    const izq = o.left as { k?: string; e?: { k?: string; name?: string } };
    if (izq.k === "expr" && izq.e?.k === "name" && typeof izq.e.name === "string") out.add(izq.e.name);
  }
  if (o.k === "upd") {
    const t = o.e as { k?: string; name?: string } | undefined;
    if (t && t.k === "name" && typeof t.name === "string") out.add(t.name);
  }
  for (const [clave, valor] of Object.entries(o)) {
    if (clave === "line" || clave === "col") continue;
    recolectarAsignados(valor, out);
  }
}
