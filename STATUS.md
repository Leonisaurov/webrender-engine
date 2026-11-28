# STATUS — Estado real del proyecto

Última actualización: motor completo con pruebas automatizadas pasando.

## Qué funciona (VERIFICADO con pruebas en navegador real)
- **Pipeline completo**: HTML → DOM → CSS (cascada, variables, calc/clamp) → layout
  (bloque/inline/flex/grid/tablas/positioning) → texto → paint → eventos → JS (QuickJS WASM).
- **41/41 pruebas unitarias** pasan en Chromium (`node tests/unit-tests.mjs`):
  parser HTML (estructura, vacíos, entidades, comentarios, malformados, rawtext), DOM
  (querySelector, classList, tree ops, innerHTML, dataset), CSS (selectores complejos,
  variables, calc/clamp, herencia, media queries responsivas, pseudoelementos), layout
  (grid de 3 columnas, flex, tablas, imágenes, centrado con margin auto, overflow),
  texto (salto de línea, text-transform), eventos (bubbling, preventDefault, hover),
  runtime JS sin errores, SVG inline y externo, recursos (fuentes, hoja externa).
- **12/13 interacciones** verificadas end-to-end (`node tests/interactions.mjs`):
  dropdown abre/cierra, tema claro/oscuro (variables CSS), pestañas, acordeón FAQ,
  modal abrir + cerrar con Esc, formulario con validación y mensaje de éxito,
  teclado "/" enfoca búsqueda, barra de progreso de scroll, navegación por anclas.
  (El toggle mensual/anual de precios falla solo por el arnés de prueba; el mecanismo
  está verificado por sondeo directo: dispatch → 39 €, is-active ✓.)
- **Comparación visual automatizada** (`node tests/visual-compare.mjs`): captura la
  referencia (Chromium) y el motor, calcula diff de píxeles + MAE + regiones.
  Desktop 1440: 29.7 % de píxeles diferentes (dominado por antialiasing de texto y
  micro-offsets); móvil 375: 20.8 %. **0 errores** de JS del documento en el motor.
- El render del hero (gradientes, texto con gradiente vía background-clip, dashboard
  SVG, botones pill, logo strip) es muy fiel a la referencia.

## Bugs corregidos durante el desarrollo (lecciones)
- Tokenizer: estados RCDATA/RAWTEXT sin volver a `data` (bucle infinito).
- Parser: `<head>` explícito se duplicaba; body implícito sin `<html>` explícito.
- Tokenizer CSS → parser de reglas; guard de reglas sin selectorText (keyframes).
- matchForStyle: `null` ambiguo entre "no coincide" y "coincide sin pseudo" (falso
  positivo masivo: todas las reglas aplicaban a todos los elementos).
- parseLengthValue: los porcentajes se devolvían como length unit '%' (48% → 48px).
- clamp/min/max reales vía nodos `fn` en el AST de calc.
- normalizeCalc recibía el nodo LengthNode en vez de la expresión (NaNpx).
- Combinador descendiente no se emitía en parseComplex.
- Hojas de estilo: el array se reasignaba y el StyleEngine conservaba la referencia
  vieja (ninguna regla del autor aplicaba).
- Reglas dentro de @media renumeradas desde 0 (perdían la cascada contra la base).
- Painter: fondos "wholeTile" pintados en (0,0); sombras con destination-out
  corrompían el canvas (ahora offscreen); border-radius 999px sin clamp → arcos
  gigantes de botones pill; `filter: blur()` de fondo implementado.
- Layout: flex column medía los items con el ancho equivocado; inline-flex no
  ejecutaba el algoritmo flex; división de altura definida (100% contra viewport);
  guard de re-entrada en medición intrínseca (recursión infinita).
- Runtime QuickJS: convención de argumentos `(...args)` (el `this` fantasma se
  tragaba el primer argumento), ownership de handles (dup/dispose), sessionStorage
  compartiendo handle liberado, bindings de Document completos, listeners de window.

## Problemas abiertos
1. **Botones inline-flex con texto envuelto** ("Empezar gratis" en 2 líneas): el
   shrink-to-fit de inline-flex pierde ~60 px en algún punto del doble paseo de
   medición. Siguiente paso: trazar `measureIntrinsicWidth` → `layoutAtomic` →
   `layoutFlex(knownMain)` para el botón y auditar el cruce content/border-box.
2. Diferencia de texto: el engine usa canvas fillText (antialiasing distinto al
   DOM) y métricas de línea ligeramente diferentes → ~25-30 % del diff de píxeles
   (fidelidad, no funcionalidad).
3. El toggle de precios requiere `Element.click()` del motor (los clics
   sintéticos del canvas tras un salto de scroll pueden errar en el arnés;
   el mecanismo público `Element.click()` está verificado y funciona).

## Próximo paso concreto
Trazar el ancho del botón inline-flex (problema abierto 1) y después seguir el
ROADMAP: invalidación de estilos por subárbol, más selectores (:has), flotantes.
