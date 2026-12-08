# ARCHITECTURE — Arquitectura del motor Aurora

## Visión general

Aurora mantiene la plataforma web en el motor y permite que JavaScript y Lua
la consuman desde runtimes separados. El DOM, eventos, red, almacenamiento y
renderizado no pertenecen a ninguno de esos lenguajes:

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
InputController (ratón/teclado/rueda) ──► Event system compartido
                                                    ├──► QuickJS + bindings JS
                                                    └──► Lua 5.4 Wasm + bindings Lua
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
  Los listeners viven en el nodo; el dispatch compartido está en `events/`.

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
  virtual (backend local/session del navegador cuando está disponible), clases
  Event/MouseEvent/…, `fetch`, XHR parcial y `MutationObserver`. QuickJS limita
  `fetch` a 64 solicitudes activas, 16 MiB por respuesta y 32 MiB de payload
  crudo agregado entre streams concurrentes; limita también timers/rAF a 1.024,
  listeners a 4.096, microtareas pendientes a 1.024 y observers a 128 con
  colas de hasta 512 registros por observer/4.096 por runtime. Los nodos se
  envuelven con identidad estable (uid) y lifetime gestionado (la caché posee
  el original, los llamadores reciben dup). Los errores de la página se
  reportan a la consola del motor y como evento `error`.

### lua/
- `runtime.ts` adapta la VM oficial PUC Lua 5.4.9 compilada con Emscripten a
  WebAssembly. Mantiene su propio estado y allocator, stack, hook de trabajo,
  userdata y corrutinas; el runtime se puede ejecutar sin inicializar QuickJS.
- `bindings.ts` y `scripting/web-idl.ts` conectan los servicios compartidos del
  DOM y las APIs soportadas con userdata Lua. El descriptor cubre un subconjunto
  de interfaces y verifica implementaciones/disponibilidad; todavía no genera
  automáticamente los wrappers ni define una ABI nativa reutilizable.
- Expone timers/rAF, eventos y `MutationObserver`, Storage por origen virtual,
  `window.location`, `URL`, `URLSearchParams`, `FormData`, `task.spawn/wait`, y
  un `fetch` mínimo que `task.await` puede esperar. `require` solo carga módulos
  estáticos declarados y precargados. Las APIs y conversiones continúan siendo
  parciales; consultar `POLYGLOT_STATUS.md` para cuotas y límites vigentes.

### animation/
- `animation.ts`: transiciones (detección tras recalcular, interpolación de
  colores/longitudes/transform/sombras, easing con cubic-bezier por bisección,
  delay) y animaciones keyframes (duración, iteraciones infinitas, dirección
  alternate, fill-mode, delay, play-state). Los overrides se aplican a los
  valores computados antes de cada layout.

### resources/
- Carga de hojas externas, imágenes (con SVG externo parseado para dibujarlo
  con el motor) y fuentes `@font-face`. Para hojas, SVG y fuentes, el loader
  comprueba el origen virtual, rechaza redirecciones y limita el cuerpo antes
  de exponerlo al documento; las fuentes validadas se pasan al `FontFace` del
  anfitrión mediante URLs `blob:` temporales. Las imágenes aún tienen rutas de
  decodificación anfitrionas adicionales y no todas las familias de recursos
  aplican CSP/Same-Origin completos. Las URL relativas se resuelven contra el
  documento virtual.

### engine.ts
- Orquestador: carga de documentos (parse → hojas → fuentes → estilos → layout
  → paint → scripts → DOMContentLoaded → imágenes → load), coordinador con rAF
  (rAF callbacks, animaciones, transiciones, scroll suave, sticky), scroll
  (root y contenedores, con eventos), foco, viewport con re-evaluación de media
  queries, consola, API de inspección (serializeDom, getComputedStyleInfo) y
  eventos para la UI. JS y Lua tienen runtimes distintos. QuickJS implementa
  `queueMicrotask` como una reacción del Promise nativo capturado al iniciar el
  runtime, por lo que ambos usan la cola FIFO privada de jobs QuickJS. El
  runtime pide al Engine checkpoints de un job, acotados por runtime y documento;
  la cola FIFO Engine comparte su presupuesto por tanda entre la entrega de
  `MutationObserver`, los resumes de `task.await(fetch(...))` y esos checkpoints.
  QuickJS no expone un hook con el orden de encolado de sus jobs, así que no se
  garantiza un orden global HTML exacto entre jobs internos y tareas host.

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
3. QuickJS y Lua Wasm son runtimes de lenguaje separados; ambos acceden al DOM
   compartido de Aurora, nunca al DOM anfitrión.
4. Las fuentes se cargan y validan contra la URL virtual de Aurora; `FontFace`
   y `document.fonts` del host sirven para reutilizar los mismos bytes
   tipográficos que la referencia del navegador.
