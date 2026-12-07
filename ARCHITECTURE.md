# ARCHITECTURE — Arquitectura del motor Aurora

## Visión general

El motor es una tubería clásica de navegador, con las mismas fronteras de
responsabilidad, ejecutándose en el hilo principal del navegador anfitrión:

```
documento (URL/texto)
   │  ResourceLoader (fetch)
   ▼
HTMLParser ──► Document (DOM propio)
   │              │
   │              ├──► StyleEngine (cascada) ──► ComputedStyle por elemento
   │              │         ▲ UA sheet + author sheets + inline + @media
   │              │
   │              ├──► LayoutEngine ──► árbol de Boxes (coordenadas absolutas)
   │              │      ├─ layoutBlock / layoutInlineRun (flujo normal)
   │              │      ├─ flexbox.ts / grid.ts / table.ts / replaced.ts
   │              │      └─ posicionamiento absoluto en segunda fase
   │              │
   │              └──► AnimationEngine (transiciones + keyframes)
   ▼
PaintEngine ──► Canvas 2D (fases CSS, stacking contexts, z-index)
   ▲
InputController (ratón/teclado/rueda) ──► Event system ──► ScriptRuntime (QuickJS)
```

## Módulos

### html/
- `tokenizer.ts`: máquina de estados HTML5 (data, tagOpen, attrName, valores
  entrecomillados, comentarios, doctype, CDATA, RAWTEXT para script/style,
  RCDATA para title/textarea). Los errores se recogen, no abortan.
- `parser.ts`: tree builder con modos de inserción prácticos: html/head/body
  implícitos y explícitos, cierre automático (p, li, dt/dd, td/th/tr, headings,
  a), foster parenting de texto en tablas, contenido extranjero SVG con
  preservación de capitalización, serialización (innerHTML/outerHTML) y registro
  de hooks para romper dependencias circulares con el DOM.

### dom/
- `nodes.ts`: `DomNode` base con operaciones de árbol completas, `Element`
  (atributos, classList sincronizada, dataset con Proxy, formularios con
  checkValidity, cloneNode, insertAdjacentHTML), `Text`, `Comment`,
  `DocumentFragment`, `Document` (createElement, getElementById, querySelector…).
  Los listeners viven en el nodo; el dispatch está en `events/`.

### css/
- `tokenizer.ts` + `parser.ts`: tokenización CSS y parser de hojas: reglas de
  estilo con selectores AST, `@media` (condiciones anidadas and/or/not),
  `@keyframes`, `@font-face`, `@import`. Los comentarios se eliminan y los
  errores se saltan manteniendo el resto.
- `selector.ts` + `matcher.ts`: AST de selectores (tipo, universal, id, clase,
  atributos con operadores, pseudoclases con argumentos an+b, pseudoelementos),
  especificidad (con :not/:is), matcheo derecha→izquierda con los cuatro
  combinadores, y pseudoclases de estado (hover, focus, checked, disabled,
  nth-child, :valid/:invalid…).
- `values.ts`: longitudes y unidades (px/em/rem/vw/vh/vmin/ex/ch/pt…),
  `calc()` con AST y min/max/clamp reales, colores (hex/rgb/hsl/named),
  gradientes (linear/radial con paradas), transforms 2D con matrices.
- `cascade.ts`: recopila declaraciones (UA + autor + inline), expande
  shorthands (margin, background, font, flex, grid, transition…), resuelve
  `var()` con fallbacks, aplica origen/importancia/especificidad/orden, herencia
  selectiva y valores iniciales. `ComputedStyle` expone lecturas tipadas y
  caché de parseo. `computePseudoStyle` genera estilos para ::before/::after.
- `uasheet.ts`: réplica del html.css de Chrome (display de elementos, márgenes
  de encabezados, formularios, tablas, [hidden]…) para fidelidad de base.

### text/
- `metrics.ts`: medición con `measureText` del host (cacheada), métricas de
  fuente (ascent/descent via fontBoundingBox), segmentación de palabras según
  `white-space`, composición de líneas greedy con half-leading por line-height,
  alineación horizontal y text-transform.

### layout/
- `box.ts`: caja con box model completo, líneas e fragmentos de texto, scroll,
  sticky, marcadores de lista, radios, transform, opacidad.
- `layout.ts`: motor principal. Clasificación de hijos en bloques / runs inline /
  fuera de flujo; flujo de bloques con **colapso de márgenes** y bloques
  anónimos para contenido mixto; runs inline con líneas compuestas (los
  pseudoelementos participan como texto); anchos auto vs shrink-to-fit;
  min/max; porcentajes contra altura definida propia; overflow y scroll
  containers; relative; sticky por constraints; absolutos en segunda fase con
  containing block correcto (ancestro posicionado o transformado, si no
  viewport) y shrink-to-fit; medición intrínseca con guard de re-entrada.
- `flexbox.ts`: algoritmo completo (ejes, basis auto/contenido, grow/shrink con
  congelación y floor de min-content, wrap, justify, align-items/self/content,
  gap, order), inline-flex con shrink-to-fit.
- `grid.ts`: pistas con repeat/auto-fill/auto-fit/minmax/fr/auto, colocación
  automática con cursor y ocupación, líneas y spans explícitos, distribución de
  fr, alineación de items y pistas, gaps.
- `table.ts`: filas/celdas con secciones, colspan, reparto proporcional de
  anchos por contenido, border-spacing y collapse.
- `replaced.ts`: svg/img/canvas — tamaño natural, ratio, atributos.

### paint/
- `painter.ts`: recorrido por stacking contexts (negativos, flujo, inline,
  positivos por z-index), fondos multicapa (color, gradientes lineales/radiales,
  imágenes url con size/repeat por capa, `filter: blur()`), sombras exteriores
  en canvas offscreen (blur + recorte del interior), bordes por lados con radios
  clampeados a la caja, texto con decoraciones, text-shadow, background-clip:
  text, imágenes con object-fit, SVG inline y de <img>, controles de formulario
  (texto, caret, placeholder, checkbox/radio), clipping por overflow con radios,
  scrollbars, marcadores de lista, resaltado de inspección y sondeo de cajas.

### svg/
- `svgrender.ts`: rect/circle/ellipse/line/polyline/polygon/path (M L H V C S
  Q T A Z absolutos y relativos con conversión de arcos), g, texto con anclas,
  linearGradient/radialGradient con unidades, transform, fill/stroke/opacity,
  viewBox con preserveAspectRatio.

### events/
- `events.ts`: `EngineEvent` (bubbling por tipo, cancelable por tipo,
  preventDefault/stopPropagation/stopImmediatePropagation), dispatch en tres
  fases, hit-testing recursivo que replica el orden de pintura (z positivos →
  atomics → fragmentos de texto → flujo → negativos → caja), coordenadas
  documento/viewport y scroll de contenedores.
- `input.ts`: puente del canvas anfitrión: hover con enter/leave y
  invalidación de estilos, mousedown/up/click/dblclick, foco con focus/blur/
  focusin/focusout, rueda con scroll del contenedor más profundo, edición de
  texto (caret, Backspace, flechas, Enter con envío implícito), acciones por
  defecto (labels, checkboxes/radios con grupos, submit/reset de formularios,
  enlaces con anclas), activación de :active.

### js/
- `runtime.ts`: QuickJS (wasmfile, release sync) con límites de memoria
  (256 MB), stack (1 MB) e interrupt handler (presupuesto por tarea).
  Bindings: `document` completo, `window`/globals, `location`, `navigator`,
  `console`, timers (setTimeout/setInterval/clear…), rAF, getComputedStyle,
  matchMedia, scrollTo/By, viewport/scroll getters, Storage Aurora por origen
  virtual (backend local/session del navegador cuando está disponible),
  clases Event/MouseEvent/…, alert, history stub, fetch explícitamente no
  disponible. Los nodos se envuelven con identidad estable (uid) y lifetime
  gestionado (caché posee el original, los llamadores reciben dup). Los errores
  de la página se reportan a la consola del motor y como evento `error`.

### animation/
- `animation.ts`: transiciones (detección tras recalcular, interpolación de
  colores/longitudes/transform/sombras, easing con cubic-bezier por bisección,
  delay) y animaciones keyframes (duración, iteraciones infinitas, dirección
  alternate, fill-mode, delay, play-state). Los overrides se aplican a los
  valores computados antes de cada layout.

### resources/
- Carga de hojas externas, imágenes (con SVG externo parseado para dibujarlo
  con el motor), fuentes @font-face vía FontFace del host (mismos archivos que
  el navegador de referencia) y resolución de URLs relativas.

### engine.ts
- Orquestador: carga de documentos (parse → hojas → fuentes → estilos → layout
  → paint → scripts → DOMContentLoaded → imágenes → load), scheduler con rAF
  (rAF callbacks, animaciones, transiciones, scroll suave, sticky), scroll
  (root y contenedores, con eventos), foco, viewport con re-evaluación de media
  queries, consola, API de inspección (serializeDom, getComputedStyleInfo) y
  eventos para la UI.

## La Página A (index.html + src/ui/app.ts)

Cliente sin framework (DOM nativo) que instancia el motor sobre un canvas, con: barra de URL +
carga por archivo/portapapeles + recarga, presets y tamaño manual de viewport,
modo inspección (el clic selecciona el nodo), panel de Consola (por niveles y
con fuente página/motor), árbol de Elementos con geometría por caja, panel de
Estilos (reglas aplicadas con especificidad + box model + computados) y barra
de estado (fps, tiempo de paint, cajas, runs). Expone `window.__ENGINE__` para
las pruebas.

## Decisiones de frontera con el anfitrión

1. Canvas 2D = rasterizador (como Skia en un navegador real).
2. `measureText` = métrica de glifos (como la plataforma de texto).
3. QuickJS = ejecución ECMAScript aislada; el DOM que ve la página es el del
   motor, nunca el del anfitrión.
4. `document.fonts` + FontFace para compartir exactamente los mismos archivos
   tipográficos entre motor y referencia.
