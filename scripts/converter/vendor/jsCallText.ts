/**
 * El texto que Node pone en `TypeError: <aquí> is not a function`.
 *
 * No es el texto fuente: V8 lo compone con un `CallPrinter` que recorre el AST
 * ya analizado (plegado de constantes incluido) y escribe «(intermediate
 * value)» en los nodos que no sabe nombrar. De ahí salen cosas como
 *
 *   ({}).noMetodo()      → "{}.noMetodo is not a function"
 *   ({a: 1}).noMetodo()  → "{(intermediate value)}.noMetodo is not a function"
 *   (1 + 2).noMetodo()   → "3.noMetodo is not a function"
 *   (1 + "a").noMetodo() → "(1 + \"a\").noMetodo is not a function"
 *   o["a-b"].noMetodo()  → "o.a-b.noMetodo is not a function"
 *
 * Se porta la regla de `src/ast/prettyprinter.cc` de V8 (`CallPrinter`) y el
 * plegado de literales de su analizador (`ShortcutLiteralBinaryExpression`,
 * `BuildUnaryExpression`, `CollapseNaryExpression`), que es lo que hace que el
 * mensaje no sea el texto fuente.
 */

import type { JExpr, JStat } from "./jsParser.ts";

/** Lo que V8 escribe cuando no puede imprimir el nodo. */
const INTERMEDIO = "(intermediate value)";

/**
 * Texto del callejón de una llamada que ha fallado, tal como lo escribe Node.
 * Nunca devuelve cadena vacía: si el nodo no imprime nada, V8 cae al marcador.
 */
export function textoDeLlamada(e: JExpr): string {
  return imprimible(plegado(e)) ?? INTERMEDIO;
}

/**
 * Lo que imprime `Visit(node)`; `null` si no imprime NADA (y entonces el
 * llamador pone «(intermediate value)», como `CallPrinter::Find`).
 */
function imprimible(e: JExpr): string | null {
  switch (e.k) {
    case "num":
      return String(e.v);
    // El `CallPrinter` no imprime literales de BigInt: cae al marcador.
    case "bigint":
      return null;
    case "str":
      // `PrintLiteral` con `quote`: comillas dobles y el texto tal cual, sin
      // escapar (un salto de línea sale como salto de línea).
      return `"${e.v}"`;
    case "bool":
      return e.v ? "true" : "false";
    case "null":
      return "null";
    case "undef":
      return "undefined";
    case "name":
      return e.name;
    case "this":
      return "this";
    case "super":
      return "super";
    case "regex":
      return `/${e.src}/${e.flags}`;
    // `VisitTemplateLiteral` sólo imprime las sustituciones.
    case "tmpl": {
      const trozos = e.parts.filter((p) => "e" in p).map((p) => find((p as { e: JExpr }).e, true));
      return trozos.length ? trozos.join("") : null;
    }
    case "arr": {
      const dentro = e.items
        .map((it, i) => {
          const trozo = it.spread ? `(...${find(it.e, true)})` : it.hueco ? "" : find(it.e, true);
          return (i === 0 ? "" : ",") + trozo;
        })
        .join("");
      return `[${dentro}]`;
    }
    // `VisitObjectLiteral`: imprime la llave y, por cada propiedad, su valor
    // SIN imprimirlo (el marcador). Las claves no se imprimen nunca.
    case "obj":
      return `{${INTERMEDIO.repeat(e.props.length)}}`;
    case "fn":
      return cuerpoDeFuncion(e.body);
    // `VisitClassLiteral`: el `extends`, si lo hay, y el valor de cada miembro;
    // todos con el marcador.
    case "class": {
      const partes: string[] = [];
      if (e.cls.superClass) partes.push(INTERMEDIO);
      for (const m of e.cls.members) partes.push(INTERMEDIO);
      return partes.length ? partes.join("") : null;
    }
    case "member": {
      const obj = find(e.obj, true);
      // Clave que es un literal de cadena → notación de punto (sea o no
      // `computed`: `o["a b"]` imprime `o.a b`).
      if (e.prop.k === "str") {
        return `${obj}${e.optional ? "?" : ""}.${e.prop.v}`;
      }
      return `${obj}${e.optional ? "?." : ""}[${find(e.prop, true)}]`;
    }
    // `VisitCall`: el callejón y `(...)`. Los argumentos sólo se imprimen si la
    // llamada no es la que falló; aquí siempre lo es, así que no se llega.
    case "call":
      return `${find(e.callee, true)}(...)`;
    // `VisitCallNew` con `was_found` falso: un `new` anidado sale como marcador.
    case "new":
      return INTERMEDIO;
    case "un": {
      const espacio = e.op === "delete" || e.op === "typeof" || e.op === "void" ? " " : "";
      return `(${e.op}${espacio}${find(e.e, true)})`;
    }
    case "upd":
      return e.pre ? `(${e.op}${find(e.e, true)})` : `(${find(e.e, true)}${e.op})`;
    case "bin":
      return binaria(e);
    // `&&`, `||` y `??` son BinaryOperation en el AST de V8: mismos paréntesis y
    // mismos espacios, sin plegar.
    case "logic":
      return `(${find(e.l, true)} ${e.op} ${find(e.r, true)})`;
    // `VisitConditional`: los tres operandos con el marcador.
    case "cond":
      return INTERMEDIO.repeat(3);
    // `VisitAssignment` con el nodo ya localizado imprime SÓLO el objetivo.
    case "assign":
      return find(e.target, true);
    // La coma también es una operación binaria/n-aria en V8.
    case "seq":
      return e.items.length ? `(${e.items.map((x) => find(x, true)).join(" , ")})` : null;
    case "spread":
      return `(...${find(e.e, true)})`;
    case "paren":
      return imprimible(plegado(e.e));
    default:
      return null;
  }
}

/** `CallPrinter::Find`: con `print` visita el nodo; si no imprime, el marcador. */
function find(e: JExpr, print: boolean): string {
  if (!print) return INTERMEDIO;
  return imprimible(plegado(e)) ?? INTERMEDIO;
}

/**
 * `VisitFunctionLiteral` → `FindStatements` → un marcador por sentencia. Un
 * cuerpo vacío no imprime nada.
 */
function cuerpoDeFuncion(cuerpo: JStat[] | JExpr): string | null {
  if (!Array.isArray(cuerpo)) return INTERMEDIO;
  return cuerpo.length ? INTERMEDIO.repeat(cuerpo.length) : null;
}

/**
 * `VisitBinaryOperation`/`VisitNaryOperation`. El analizador de V8 convierte las
 * cadenas del mismo operador en una NaryOperation, así que `a + 1 + 2` sale con
 * tres operandos, sin paréntesis internos.
 */
function binaria(e: Extract<JExpr, { k: "bin" }>): string | null {
  const cadena = cadenaPlana(e);
  if (cadena.length > 2) {
    const piezas = fundeCadenas(cadena).map((x) => find(x, true));
    return `(${piezas.join(` ${e.op} `)})`;
  }
  return `(${find(e.l, true)} ${e.op} ${find(e.r, true)})`;
}

/** Aplana una cadena del mismo operador, como hace `CollapseNaryExpression`. */
function cadenaPlana(e: JExpr): JExpr[] {
  if (e.k !== "bin") return [e];
  const op = e.op;
  const out: JExpr[] = [];
  const recorre = (x: JExpr): void => {
    if (x.k === "bin" && x.op === op) {
      recorre(x.l);
      recorre(x.r);
    } else {
      out.push(x);
    }
  };
  recorre(e);
  return out;
}

/**
 * `CollapseNaryExpression`: dos literales de cadena seguidos se funden en uno
 * (`a + "b" + "c"` → `a + "bc"`). Se funden en orden, como V8 al ir añadiendo.
 */
function fundeCadenas(items: JExpr[]): JExpr[] {
  const out: JExpr[] = [];
  for (const x of items) {
    const antes = out[out.length - 1];
    if (antes && antes.k === "str" && x.k === "str") {
      out[out.length - 1] = { k: "str", v: antes.v + x.v, line: antes.line };
      continue;
    }
    out.push(x);
  }
  return out;
}

// ------------------------------------------------------------------- plegado

/**
 * El plegado de literales del analizador de V8, de dentro a fuera. V8 lo hace
 * mientras construye el AST, así que `1 + 2 * 3` llega ya como `7` y `-(-1)`
 * como `1`. Sólo se pliegan las operaciones que pliega V8: la comparación,
 * `&&`, `||`, `??`, `?:` y la coma se quedan como están.
 */
function plegado(e: JExpr): JExpr {
  switch (e.k) {
    // En el AST de V8 no hay nodo de paréntesis: es una marca. Así que se
    // atraviesa siempre, que es lo que permite plegar `(2.5)` con `**`.
    case "paren":
      return plegado(e.e);
    case "bin": {
      const l = plegado(e.l);
      const r = plegado(e.r);
      const base = l === e.l && r === e.r ? e : { ...e, l, r };
      return pliegaBinaria(base);
    }
    case "un": {
      const dentro = plegado(e.e);
      const base = dentro === e.e ? e : { ...e, e: dentro };
      return pliegaUnaria(base);
    }
    // Una plantilla SIN sustituciones es una cadena para el analizador de V8,
    // así que `` `abc` `` imprime `"abc"` y no el marcador.
    case "tmpl": {
      if (e.parts.some((p) => "e" in p)) return e;
      return { k: "str", v: e.parts.map((p) => ("s" in p ? p.s : "")).join(""), line: e.line };
    }
    default:
      return e;
  }
}

/** `ShortcutLiteralBinaryExpression` + el `**`. */
function pliegaBinaria(e: Extract<JExpr, { k: "bin" }>): JExpr {
  const { l, r, op } = e;
  if (l.k === "num" && r.k === "num") {
    const a = l.v;
    const b = r.v;
    let v: number | null = null;
    switch (op) {
      case "+": v = a + b; break;
      case "-": v = a - b; break;
      case "*": v = a * b; break;
      case "/": v = a / b; break;
      case "%": v = a % b; break;
      case "**": v = a ** b; break;
      case "|": v = toInt32(a) | toInt32(b); break;
      case "&": v = toInt32(a) & toInt32(b); break;
      case "^": v = toInt32(a) ^ toInt32(b); break;
      case "<<": v = toInt32(a) << (toInt32(b) & 31); break;
      case ">>": v = toInt32(a) >> (toInt32(b) & 31); break;
      case ">>>": v = toUint32(a) >>> (toInt32(b) & 31); break;
      default: break;
    }
    if (v !== null) return { k: "num", v, line: e.line };
  }
  if (op === "+" && l.k === "str" && r.k === "str") {
    return { k: "str", v: l.v + r.v, line: e.line };
  }
  return e;
}

/**
 * `BuildUnaryExpression`: `!` de un literal da booleano, y `-`, `+` y `~` de un
 * número dan número. `typeof`, `void` y `delete` no se pliegan.
 */
function pliegaUnaria(e: Extract<JExpr, { k: "un" }>): JExpr {
  const x = e.e;
  if (e.op === "!") {
    if (x.k === "num" || x.k === "str" || x.k === "bool" || x.k === "null" || x.k === "undef") {
      return { k: "bool", v: !verdadLiteral(x), line: e.line };
    }
    return e;
  }
  if (x.k === "num") {
    if (e.op === "-") return { k: "num", v: -x.v, line: e.line };
    if (e.op === "+") return x;
    if (e.op === "~") return { k: "num", v: ~toInt32(x.v), line: e.line };
  }
  return e;
}

/** `ToBoolean` de un literal, que es lo que usa V8 para plegar `!`. */
function verdadLiteral(x: JExpr): boolean {
  switch (x.k) {
    case "num": return !(x.v === 0 || Number.isNaN(x.v));
    case "str": return x.v !== "";
    case "bool": return x.v;
    default: return false;
  }
}

/** `DoubleToInt32` de V8: módulo 2^32 con signo. */
function toInt32(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const m = Math.trunc(n) % 4294967296;
  const u = m < 0 ? m + 4294967296 : m;
  return u >= 2147483648 ? u - 4294967296 : u;
}

/** `DoubleToUint32` de V8. */
function toUint32(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const m = Math.trunc(n) % 4294967296;
  return m < 0 ? m + 4294967296 : m;
}
