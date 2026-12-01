# COMPATIBILITY — Funcionalidades implementadas

Leyenda: **✅ implementado y probado · 🟡 parcial · ❌ no implementado**

## HTML parser
✅ Tokens: texto, etiquetas, atributos (simples/dobles/sin valor), comentarios,
DOCTYPE, CDATA · ✅ Elementos vacíos (13 del estándar) · ✅ RAWTEXT
(script/style/…) y RCDATA (title/textarea) · ✅ Entidades nombradas (~120) y
numéricas dec/hex · ✅ html/head/body implícitos y explícitos · ✅ Cierre
automático (p, li, dt/dd, td/th/tr, tbody/thead/tfoot, h1-h6, a) · ✅ Foster
parenting de texto en tablas · ✅ Contenido extranjero SVG con capitalización y
self-closing · ✅ Ajuste de nombres SVG del estándar (linearGradient, clipPath,
viewBox, gradientUnits… — §13.2.6.2) · ✅ Recuperación de malformados (end tags sueltos, sin cerrar) ·
🟡 Adoption agency completa (misnested formatting) — recuperación simple
❌ Plantillas/template contents · ❌ Errores con línea/columna exacta

## DOM
✅ Document/Element/Text/Comment/DocumentFragment/DocumentType · ✅ Árbol:
appendChild/insertBefore/removeChild/replaceChild/contains · ✅ Atributos:
get/set/remove/has/hasAttributeNS · ✅ classList completo (add/remove/toggle
con force/contains/replace/item/value) · ✅ querySelector/querySelectorAll
(selectores completos) · ✅ matches/closest · ✅ innerHTML/outerHTML/
textContent/innerText/insertAdjacentHTML · ✅ children/firstElementChild/
nextElementSibling… · ✅ dataset (Proxy) · ✅ createElement(NS)/createTextNode/
createDocumentFragment · ✅ append/prepend/before/after/replaceWith/remove ·
✅ cloneNode · ✅ Formularios: value/checked/disabled/readonly/required/
maxLength/checkValidity/validity/form · ✅ getBoundingClientRect/
getClientRects (con scroll del documento) · ✅ scrollTop/Left/scrollWidth/
scrollHeight/clientWidth/Height/offsetWidth/Height · 🟡 Selection/Range ❌
MutationObserver · ❌ Nodes/Element traversal iterators completos

## CSS parser
✅ Reglas, declaraciones, !important · ✅ @media (and/or/not/coma,
min/max-width/height, orientation) · ✅ @keyframes (from/to/%, múltiples
selectores de frame) · ✅ @font-face (family/src/weight/style/display) ·
✅ @import (se ignora la cascada de import en cadena) · 🟡 @supports (se ignora)
❌ @layer/@container/@scope

## Selectores
✅ Tipo/universal · ✅ .clase #id · ✅ Atributos = ^= $= *= ~= |= · ✅
Descendiente/child/+/~ · ✅ :hover :active :focus :focus-visible :focus-within
:checked :disabled :enabled :valid :invalid :user-invalid :required :optional
:read-only :read-write :placeholder-shown :empty :root :scope :link :any-link
:target :defined :modal · ✅ :first/last/only-child · ✅ :first/last/only-of-type
· ✅ :nth-child/last-child/of-type/last-of-type (an+b, odd, even) · ✅ :not()
(lista) · ✅ :is()/:where() · ✅ :has() (descendiente, >, +, ~ y listas, con
recascada completa al mutar el DOM) · ✅ ::before ::after (content texto/attr) ·
🟡 ::first-letter (solo en cascada simple) · ❌ ::selection ::marker ::backdrop ·
🟡 :lang/:dir (declarados, sin efecto) · ❌ namespaces

## Cascada y valores
✅ Origen UA/autor/inline · ✅ Importancia · ✅ Especificidad (a,b,c con :not/:is)
· ✅ Orden de aparición · ✅ Herencia selectiva · ✅ Valores iniciales (UA sheet
tipo Chrome) · ✅ Variables CSS (incl. dentro de calc()) · ✅ Shorthand `background` multicapa
con gradientes anidados (rgba/calc dentro del gradiente, paréntesis balanceados) con var() y fallback · ✅ Shorthands: margin,
padding, inset, border*, radius, overflow, gap, flex, flex-flow, place-*,
text-decoration, font, background, transition, animation, outline, list-style,
grid-area/row/column, margin/padding-block/inline, inset-block/inline · ✅
calc() (+-*/ con unidades mezcladas) · ✅ min()/max()/clamp() · ✅ Unidades
px/em/rem/vw/vh/vmin/vmax/%/ex/ch/pt/cm/mm/in · ✅ Colores hex3/hex6/hex8,
rgb/rgba (clásica y moderna con /), hsl/hsla, named (~130), transparent,
currentColor · 🟡 oklch/oklab/color-mix ❌ · ✅ Gradientes linear/radial
(ángulos, to-*, posiciones, % de paradas) · 🟡 repeating/conic ❌ · ✅
Transforms 2D (translate/scale/rotate/skew/matrix + variantes, 3D aplanado) ·
✅ border-radius (con clamp por caja) · ✅ box-shadow exterior (blur/spread) ·
❌ box-shadow inset · ✅ text-shadow (primer shadow) · ✅ filter: blur() en
fondos · ❌ backdrop-filter, drop-shadow, otros filtros

## Layout
✅ Flujo de bloques con colapso de márgenes (hermanos + escape primer/último) ·
✅ Bloques anónimos para contenido mixto · ✅ Inline: composición de líneas,
half-leading, alineación (left/center/right), text-indent, white-space
(normal/pre/pre-wrap/nowrap/pre-line), decoraciones heredadas · ✅
inline-block/inline-flex/inline-grid atómicos con baseline · ✅ Anchos: auto,
fill, shrink-to-fit, min/max · ✅ Altos: auto, explícitos, porcentajes contra
altura definida propia, min/max · ✅ margin auto centrado · ✅ box-sizing
content-box/border-box · ✅ Flexbox: dirección fila/columna + reverse, wrap,
grow/shrink con congelación, basis, justify (5), align-items/self (6),
align-content, gap, order · ✅ Grid: repeat(N/auto-fill/auto-fit), minmax, fr,
% / px / auto, spans y líneas explícitas, auto-flow row, gap, align/justify
items/self, content básico · ✅ Tablas: filas/celdas/secciones, colspan,
anchos por contenido, border-spacing, collapse (aprox) · ✅ Position:
static/relative/absolute/fixed/sticky (top/bottom) con containing block
correcto · ✅ Overflow: visible/hidden/auto/scroll con scroll de contenedores
(rueda, scrollbars, scrollTop) · ✅ Flotantes ❌ · 🟡 Clear · ❌ Multi-columna ·
❌ writing-mode vertical

## Texto
✅ Medición por fuente/peso/estilo con cache · ✅ Salto de línea por palabras
con espacios colapsados · ✅ line-height (número, longitud, normal) con
half-leading · ✅ letter-spacing / word-spacing · ✅ text-align
left/center/right/start/end · 🟡 justify (como left) · ✅ text-transform ·
✅ text-decoration underline/line-through (con herencia entre inlines) · ✅
white-space · ✅ vertical-align baseline/top/bottom/middle/sub/super/px ·
🟡 Alineación de baseline de inline-block con líneas internas (aprox) · ❌
Kerning/shaping fino, ligaduras · ❌ Line breaking UAX#14 completo (CJK)

## Pintura
✅ Orden de pintura por fases con stacking contexts (z<0, flujo, inline,
z>0) · ✅ Fondos: color, gradientes, url con size/repeat/position por capa ·
✅ background-clip padding-box/content-box, background-clip: text · ✅ Bordes
por lado con estilos solid/dashed/dotted y radios · ✅ Sombras exteriores ·
✅ Opacidad por grupo · ✅ Transform 2D con transform-origin · ✅ Clipping por
overflow con radios anidados · ✅ Texto con letter-spacing (ctx nativo),
decoraciones, text-shadow · ✅ Imágenes object-fit cover/contain/scale-down/fill
· ✅ SVG completo (módulo propio) · ✅ Scrollbars de contenedores · ✅ Marcas de
lista (disc/circle/square/decimal) · ✅ Controles de formulario pintados ·
🟡 box-shadow inset ❌ · 🟡 mix-blend-mode ❌ · ❌ Filtros completos, masks,
clip-path

## Interacción
✅ Hit-testing con orden de pintura, transforms y scroll · ✅ mousemove/hover
con enter/leave y re-estilos · ✅ mousedown/up/click/dblclick · ✅ Foco con
tabindex implícito por rol · ✅ Teclado keydown/keyup con key/code/modifiers ·
✅ Edición de texto en inputs/textarea (caret visible, backspace, flechas) ·
✅ Rueda con scroll del contenedor más profundo y del documento · ✅ Acciones
por defecto: labels, checkbox/radio con grupos, submit/reset, enlaces y
anclas · ✅ Formularios: input/change/submit/reset/invalid, checkValidity,
:invalid · 🟡 Arrastre de scrollbar (solo rueda y programático) · 🟡 select
desplegable nativo (no hay popup) · ❌ Drag and drop · ❌ IME/composición

## JavaScript
✅ QuickJS ES2020+ (clases, closures, promesas, async/await, getters/setters,
Proxy, JSON, Math, RegExp) · ✅ document/window/location/navigator/console ·
✅ Timers + rAF orquestados por el motor · ✅ addEventListener/removeEventListener
(captura, once) + window-level · ✅ dispatchEvent con clases Event* · ✅
getComputedStyle (lectura) · ✅ matchMedia (estático) · ✅ getBoundingClientRect
· ✅ innerHTML/textContent/classList/style (camelCase + setProperty) · ✅
dataset · ✅ scrollTo/By + scrollX/Y · ✅ localStorage/sessionStorage (memoria)
· ✅ FormData (append/set/get/getAll/has/delete/entries/keys/values/forEach y
constructor desde <form>) y URLSearchParams · ✅ document.write/writeln ·
✅ createEvent · ✅ propiedades booleanas del DOM como true/false
· ✅ Límites: memoria, stack, tiempo por tarea; errores aislados a la consola ·
❌ fetch/XHR/WebSocket · ❌ Módulos ES con imports · ❌ Workers · ❌
localStorage persistente

## Animaciones
✅ transition (propiedad/duración/timing con cubic-bezier/delay, colores,
longitudes, transform, opacity) · ✅ @keyframes (iteraciones, infinite,
direction, fill-mode, delay, play-state) · 🟡 transition de sombras
(crossfade) · ❌ Web Animations API · ❌ spring physics

## SVG
✅ Shapes: rect(rx)/circle/ellipse/line/polyline/polygon/path completo · ✅
Arcos elípticos (conversión a arcos de canvas) · ✅ g + transform (todos) ·
✅ Gradientes lineales/radiales con unidades · ✅ text con anchor · ✅
viewBox + preserveAspectRatio (meet/slice) · ✅ stroke dash/cap/join, opacity ·
❌ <use>, <clipPath>, <mask>, <pattern>, <filter> · ❌ Eventos por shape

## Recursos
✅ Hojas externas (<link>) con orden de cascada · ✅ <style> inline · ✅
<img> con tamaño natural/ratio + object-fit + alt de error · ✅ SVG externo ·
✅ @font-face con fuentes locales (mismos archivos que la referencia) · ✅
favicon/manifest se ignoran silenciosamente · 🟡 Recursos remotos CORS (fetch
simple sin modo CORS explícito) · ❌ srcset, preload/prefetch

## Animaciones y transiciones (nuevo)
✅ @keyframes con fill-mode (backwards/forwards/both) — las animaciones
terminadas conservan su efecto y **no se reinician** aunque el estilo se
recalcule · ✅ iteration-count/direction (alternate, reverse, alternate-reverse)
· ✅ play-state paused · ✅ Transiciones CSS (property/duration/delay/timing)
con detección valor-viejo→valor-nuevo tras la recascada · ✅ Interpolación de
colores, longitudes, transform (matrix), opacity · ✅ Optimización: las
propiedades paint-only (transform/opacity/colores/sombras) no provocan
re-layout; capas blur y sombras cacheadas por versión de estilos.

## Interacción (nuevo)
✅ Hit-test que ignora `visibility: hidden` y `display: none` · ✅
`Element.click()` conforme a DOM §2.4 (click sintético en el propio elemento,
sin hit-test) · ✅ keydown/keyup burbujean hasta el documento (Esc cierra
modal, "/" enfoca búsqueda) · ✅ Sticky offsets coherentes al scroll antes del
paint.
