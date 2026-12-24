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
textContent/innerText/insertAdjacentHTML · ✅ parentElement en elementos, texto y
comentarios · ✅ children/firstElementChild/nextElementSibling… · ✅ dataset
(Proxy) · ✅ createElement(NS)/createTextNode/
createDocumentFragment · ✅ append/prepend/before/after/replaceWith/remove ·
✅ cloneNode · ✅ Formularios: value/checked/disabled/readonly/required/
maxLength/checkValidity/validity/form · ✅ getBoundingClientRect/
getClientRects (con scroll del documento) · 🟡 `document.elementFromPoint()` y `elementsFromPoint()` usan coordenadas de viewport, scroll raíz y orden de pintura inverso; `elementsFromPoint()` devuelve las cajas DOM superpuestas, incluidas transforms 3D. Las subformas SVG geométricas resuelven fill/stroke, transforms 2D/3D, orden, `fill-rule`, `pointer-events` y `clip-path:url(#id)` local; texto SVG y la lista de ancestros no geométricos en `elementsFromPoint()` siguen aproximados. Las cajas de texto anónimas también son aproximadas · ✅ scrollTop/Left/scrollWidth/
scrollHeight/clientWidth/Height/offsetWidth/Height · 🟡 `Range`/`Selection`:
límites en texto y elementos, comparación de puntos, `toString()`, inserción y
borrado, y clone/extract parciales con markup. `Selection` conserva un rango,
dirección y operaciones básicas; `modify()` mueve/extiende por carácter o
palabra, además de límites de documento/oración y saltos de línea explícitos.
El movimiento por línea visual no tiene métricas de línea, `createContextualFragment()`
usa contexto genérico, `getClientRects()` aproxima con cajas del elemento y no
se pinta el resaltado nativo de selección ·
· 🟡 MutationObserver: entrega por microtarea para cambios de atributos,
caracteres e hijos; `subtree`, `attributeFilter`, oldValue, `disconnect()` y
`takeRecords()` probados; faltan detalles avanzados de adopción y namespaces ·
🟡 `<dialog>`: show/showModal/close/returnValue, apertura
visual, `:modal`, centrado modal con geometría/hit-testing, `::backdrop` con
fondos y filtros, bloqueo por hit-test y cancelación con Escape; sin top layer
general ni gestión/restauración de foco · ✅ `TreeWalker`/`NodeIterator` y `NodeFilter`:
máscaras, filtro, recorrido en ambos sentidos y nodo raíz de `NodeIterator`; 🟡
no se reajusta el puntero de
`NodeIterator` al mutar el árbol y `detach()` es no-op obsoleto

## Módulos CSS pendientes de inventario

❌ CSS Anchor Positioning, CSS View Transitions y CSS Paged
Media (`@page` y cajas de margen). La auditoría inicial cruzó las familias de
[WPT](https://github.com/web-platform-tests/wpt/tree/master/css) con el
[CSS Snapshot](https://www.w3.org/TR/CSS/) y el motor. Falta completar la
auditoría del resto de módulos y de sus interacciones.

🟡 CSS Gaps tiene separaciones geométricas, reglas de columna en
multicolumna y decoraciones `row-rule`/`column-rule` en Flexbox y
Grid. Las reglas siguen la escritura y el scroll, conservan geometría e
hit testing y, en Grid, se interrumpen en las áreas que cruzan varias pistas.
Grid y Flexbox aplican `rule-break` y sus longhands para reglas continuas o
interrumpidas en las intersecciones. `rule-overlap` determina qué regla pinta
encima cuando sus áreas coinciden. Los shorthands por eje y los longhands
de ancho, estilo y color admiten listas separadas por comas y
`repeat(<integer>|auto, …)`. Los alias históricos `grid-gap`,
`grid-row-gap` y `grid-column-gap` usan la misma cascada y geometría que
sus nombres actuales. Los shorthands `rule`, `rule-width`, `rule-style`
y `rule-color` controlan ambos ejes y se exponen en CSSOM. En Grid,
`rule-visibility-items` filtra los segmentos junto a celdas vacías.
En multicolumna filtra según la ocupación de las columnas y respeta los
spanners en los casos verificados. Quedan `column-wrap`,
`column-height`, reglas de fila multicolumna, offsets, interpolación y
fragmentación.

## CSS parser
✅ Reglas, declaraciones, !important · ✅ @media con o sin espacio antes de `(`
(and/or/not/coma, comparaciones y rangos encadenados de Media Queries 4 para width/height/aspect-ratio/resolution,
min/max-width/height, orientation); conserva reglas `@font-face`, `@keyframes` y `@property` dentro de grupos condicionales y recalcula su activación al cambiar viewport · ✅ @keyframes (from/to/%, múltiples
selectores de frame) · ✅ `@font-face` parsea family/src/weight/style/display, rangos `font-weight`/`font-stretch`, `unicode-range`, `font-variant`, OpenType feature/variation settings y métricas ascent/descent/line-gap/`size-adjust`; resuelve URL relativas, conserva fuentes alternativas y delega la selección por `format()`/`tech()` y la aplicación de descriptores en `FontFace`. Verificado que `tech()` desconocido no solicita esa fuente y continúa con la alternativa; `font-variation-settings` modifica métricas de una fuente variable y `size-adjust` escala el texto en la proporción declarada. La selección de tecnologías disponibles y la rasterización dependen del host ·
🟡 CSS Nesting: `&` explícito, descendientes implícitos, listas de selectores con la especificidad máxima del padre, orden de declaraciones intercaladas y reglas anidadas `@media`/`@supports`/`@layer`/`@container`/`@scope`; falta cubrir toda la gramática de reglas anidadas ·
🟡 @import carga hojas anidadas en paralelo, resuelve URLs relativas a cada hoja, conserva el orden de `link`/`style` y de capas, y aplica `layer()`, `supports()` y consultas de medio a reglas importadas; strings y `url()` interpretan escapes CSS y delimitadores dentro de comillas. Siguen pendientes algunas features avanzadas de media queries y propagar la capa importada a reglas que no son de estilo · ✅ @supports y CSS.supports (propiedades y shorthand implementados, condiciones booleanas anidadas y selector() limitado a selectores ejecutables por el motor; capacidades desconocidas devuelven false) · ✅ @layer (capas nombradas/anónimas, orden entre hojas e inversión de prioridad para !important) · 🟡 @property: registro tipado, los tipos estándar, `+`/`#`, validación dimensional de `calc()` y las funciones matemáticas (`min/max/clamp`, trigonometría, `atan2`, `round`, `mod/rem`, `abs/sign`, potencias, raíces y logaritmos), herencia y valor inicial independiente; faltan escapes CSS complejos y más combinaciones de gramática · ✅ CSS.escape · ✅ CSS.registerProperty (validación, errores de duplicado y recascada dinámica)
✅ Media features `prefers-color-scheme`, `prefers-reduced-motion`, `prefers-contrast`, `forced-colors`, `inverted-colors`, `hover`/`any-hover`, `pointer`/`any-pointer`, `display-mode`, `update` y `scripting`; toma las preferencias del navegador anfitrión y `EngineOptions.mediaFeatures`/`setMediaFeatures()` permiten fijar y actualizar el perfil. `any-pointer` conserva múltiples dispositivos apuntadores ·
🟡 `env()` resuelve safe-area, teclado y escala de texto, y consume segmentos
de viewport y datos de la barra de título proporcionados por
`EngineOptions.environmentVariables`/`setEnvironmentVariables()`. En pantallas
continuas, los segmentos ausentes activan el fallback. Se verificaron dos
segmentos con bisagra en la emulación plegable de Chromium, normalización de
índices, fallback vacío, valores inválidos en tiempo de cómputo y recascada al
retirar un dato. El embedding aún debe aportar las medidas físicas.
La sustitución en descriptores de reglas sigue pendiente ·
🟡 @container: contenedores `size`/`inline-size`, consultas de tamaño, `style()` y `scroll-state()` para `scrollable`, `scrolled`, `stuck` y `snapped`; combina condiciones de tamaño y scroll seleccionando el contenedor elegible para cada parte, incluso si son ancestros distintos. Los cambios por scroll de entrada, `scrollTop`/`scrollLeft`, snap targets y scroll raíz recalculan consultas. El motor selecciona destinos en los ejes activos de Scroll Snap; `inline-size`/`block-size`, su elegibilidad y `contain-intrinsic-inline-size` siguen el eje lógico de `writing-mode`. Nombres, lógica `and`/`or`/`not`, tamaños de respaldo `contain-intrinsic-size` y unidades `cqw`/`cqh`/`cqi`/`cqb`/`cqmin`/`cqmax` están implementados; las unidades recurren al viewport cuando no existe un contenedor elegible. El recálculo tras layout está limitado a cuatro pasadas. Faltan tamaños recordados de `auto`, contribuciones intrínsecas completas en flex/grid, integración con `content-visibility` y prevención completa de ciclos · 🟡 @scope: raíces implícitas o por selector, límites `to()`, anidación, pseudoclase `:scope`, frontera de selector y proximidad en la cascada; falta integración con shadow DOM y casos avanzados de árboles compuestos

🟡 @namespace: prefijos y namespace predeterminado por hoja, selectores de tipo/universal/atributo, reglas condicionales anidadas y APIs DOM `*NS`; los selectores explícitos con prefijo en `matches()`/`querySelector()` no tienen resolver y el parser HTML solo asigna namespaces de atributos extranjeros conocidos (`xml`, `xlink`, `xmlns`)

🟡 CSS Containment: `contain:size`/`inline-size` limita aportes intrínsecos usando `contain-intrinsic-size`; `layout` y `paint` crean contexto de formato y containing block, y `paint` recorta descendientes al padding-box; `style` aísla counters y comillas, y `content`/`strict` combinan los modos estándar. `content-visibility:hidden` conserva geometría y tamaño intrínseco, pero omite pintura y hit-testing del contenido. `visible`/`auto` se aceptan y aplican containment; `auto` todavía no omite layout ni pintura fuera del viewport.

## Selectores
✅ Tipo/universal · ✅ .clase #id (con escapes CSS) · ✅ Atributos = ^= $= *= ~= |= · ✅
Descendiente/child/+/~ · ✅ :hover :active :focus :focus-visible :focus-within
:checked :disabled :enabled :valid :invalid :user-invalid :required :optional
:read-only :read-write :placeholder-shown :empty :root :scope :link :any-link
:target (fragmento de la URL del documento) :defined :modal · ✅ :first/last/only-child · ✅ :first/last/only-of-type
· ✅ :nth-child/last-child/of-type/last-of-type (an+b, odd, even; `of <selector-list>` en `:nth-child()`/`:nth-last-child()`) · ✅ :not()
(lista) · ✅ :is()/:where() · ✅ :has() (descendiente, >, +, ~ y listas, con
recascada completa al mutar el DOM) · ✅ ::before ::after (content texto/attr y
escapes CSS hexadecimales) · ✅ `::placeholder` aplica color, opacidad y
propiedades tipográficas de texto a placeholders de input/textarea. El
placeholder y el valor de `textarea` se componen en líneas y se recortan al área
de contenido. Las muestras del placeholder en LTR y RTL después de scroll con
rueda coinciden con Chromium a DPR 1 y 2 ·
🟡 ::first-letter (solo en cascada simple) · 🟡 `::marker` aplica cadenas,
`attr()`, `counter()` y `counters()` con estilos integrados, color y tipografía;
la composición avanzada del marcador sigue parcial · 🟡 `::selection` pinta rangos `Selection` con color y fondo;
el resaltado nativo por interacción de ratón/teclado aún no existe · 🟡 `::backdrop`
pinta el fondo de diálogos modales y cubre el hit-test; el top layer general
sigue fuera de soporte ·
🟡 :lang/:dir: `:lang()` aplica herencia `lang`/`xml:lang`, rangos extendidos RFC 4647, escapes CSS, tags grandfathered/extlang y aliases del registro IANA; faltan fuentes de idioma del protocolo y reglas de otros lenguajes de documento. `:dir()` hereda `ltr`/`rtl`, resuelve `<bdi>`, controles y `dir=auto` con clases bidireccionales Unicode 18 y omite subárboles con dirección propia.

## Cascada y valores
✅ CSS counters: `counter-reset`, `counter-increment`, `counter-set`, `counter()`
y `counters()` en `::before`, `::after` y `::marker`, con scopes anidados y
contadores `list-item` normales/invertidos; `quotes` admite pares custom y
`open-quote`/`close-quote`/`no-open-quote`/`no-close-quote`. `quotes:auto` cubre
inglés, francés, alemán y neerlandés · ✅ `@counter-style`: sistemas `cyclic`,
`numeric`, `alphabetic`, `symbolic`, `additive` y `fixed`, con `symbols`,
`additive-symbols`, `negative`, `prefix`, `suffix`, `range`, `pad` y `fallback`;
se usan desde `list-style-type`, `list-style`, `counter()` y `counters()`, y las
definiciones condicionales respetan `@media` y el orden de la hoja. Los símbolos
de imagen y `speak-as` no se renderizan; los símbolos textuales con escapes CSS
complejos siguen limitados · `counter-reset: reversed(name)` calcula su valor
inicial contando los incrementos dentro del alcance; un entero explícito lo
reemplaza. Los límites avanzados con alcances entre pseudoelementos aún son
parciales ·
✅ Origen UA/autor/inline · ✅ Importancia con precedencia invertida para UA `!important` · ✅ Especificidad (a,b,c con :not/:is)
· ✅ Orden de aparición y prioridad por capas · ✅ `revert`/`revert-layer` (rollback en shorthands y custom properties) · ✅ `all` con palabras clave CSS-wide · ✅ Herencia selectiva · ✅ Valores iniciales (UA sheet
tipo Chrome) · ✅ Variables CSS con cascada, `var()` (incl. dentro de calc()) y registros `@property` tipados · ✅ Shorthand `background` multicapa
con gradientes anidados (rgba/calc dentro del gradiente, paréntesis balanceados) con var() y fallback · ✅ Shorthands: all, margin,
padding, inset, border*, radius, border-image, overflow, gap, flex, flex-flow, place-*,
text-decoration, font, background, transition, animation, outline, list-style
(type/image/position),
grid-area/row/column/template, margin/padding/inset-block/inline, border-block/inline
(incl. start/end, width/style/color), `inline-size`/`block-size` y sus límites mínimos y máximos · ✅
Los lados y tamaños lógicos se mapean a dimensiones físicas según `writing-mode`
y `direction`; el layout vertical completo sigue parcial · ✅
calc() (+-*/ con unidades mezcladas) · ✅ min()/max()/clamp(), round()/mod()/rem(),
abs()/sign(), sin()/cos()/tan(), asin()/acos()/atan()/atan2(), pow()/sqrt(),
hypot(), log()/exp() · ✅ Unidades
px/em/rem/vw/vh/vmin/vmax/svw/svh/svi/svb/svmin/svmax/lvw/lvh/lvi/lvb/lvmin/lvmax/dvw/dvh/dvi/dvb/dvmin/dvmax/%/ex/ch/pt/cm/mm/in · 🟡
las unidades de viewport pequeñas, grandes y dinámicas comparten las dimensiones
del viewport CSS disponible, ya que el motor no modela barras del navegador · 🟡 `aspect-ratio` positivo
con ancho/alto automático en bloques, inline-block y SVG; respeta `box-sizing`
para el par de dimensiones probado y usa el ratio intrínseco con `auto` en
imágenes/SVG; Grid transfiere una altura definida al ancho automático y evita
el stretch normal para items con ratio declarado. Flex transfiere dimensiones
definidas entre sus ejes en filas y columnas, incluso con `box-sizing`, y aplica
`min-width`/`max-width` y `flex-basis` antes de resolver el tamaño usado. Los
aportes intrínsecos complejos y combinaciones avanzadas de flex siguen parciales · ✅ Colores hex3/hex6/hex8,
rgb/rgba (clásica y moderna con /), hsl/hsla, transparent, currentColor,
los 148 nombres CSS, oklab y oklch · ✅ `color()` (`srgb`, `srgb-linear`, `display-p3`,
`a98-rgb`, `prophoto-rgb`, `rec2020`, `xyz`, `xyz-d50`, `xyz-d65`) conserva
coordenadas XYZ y usa el mapeo local-MINDE de CSS Color 4 al pintar en canvas sRGB · 🟡
`color-scheme` hereda `normal`, `light`, `dark`, `only` y esquemas personalizados; los 19 colores del sistema toman su valor de la paleta del navegador anfitrión y respetan el esquema y la propiedad CSS que los usa. `light-dark()` selecciona por el esquema usado; la paleta UA de campos, botones, selectores, marcas, casillas y radios cambia con `color-scheme`, y `accent-color:auto` ajusta el contraste en oscuro. Los interiores comparados con Chromium coinciden en 18 muestras · ✅ `light-dark()` · 🟡 color-mix() (`srgb`,
`srgb-linear`, RGB amplios, XYZ, Lab/LCH, Oklab/Oklch, HSL y HWB; rutas de tono,
componentes `none` con reglas análogas, `currentColor` contextual (también en mezclas anidadas, gradientes, sombras y `fill`/`stroke` SVG), colores anidados, pesos numéricos y porcentajes con `calc()`/`min()`/`max()`/`clamp()`, y alfa; conserva color amplio en los cálculos y usa
mapeo local-MINDE al pintar en canvas sRGB) · ✅ `image(<color>)` de CSS Images 4 representa imágenes sólidas y funciona en `background`/`background-image`, `mask-image` y `shape-outside`; el fondo y el ajuste de líneas alrededor de floats se comparan con Chromium · ✅ Gradientes
linear/radial/conic (ángulos, to-*, posiciones, tamaños radiales circulares/elípticos y radios explícitos con unidades del viewport) · 🟡 repeating-* lineal/radial/cónico; expande hasta 16.384 stops y aproxima frecuencias mayores con promedio de área premultiplicado, contrastado con Chromium · 🟡 Transforms 2D/3D: `translate`/`scale`/`rotate`/`skew`/`matrix` y variantes 3D (`translateZ`/`translate3d`, `scaleZ`/`scale3d`, `rotateX`/`rotateY`/`rotate3d`, `matrix3d`, `perspective()`); propiedades independientes 3D, `transform-origin` XYZ, `perspective`/`perspective-origin`, `transform-style:preserve-3d`, `backface-visibility` y `transform-box`. En cajas HTML se comparan pintura, hit-testing y `getBoundingClientRect()`/`getClientRects()` con ancestros que aplanan o conservan profundidad, scroll de página y scroll dentro de contenedores transformados; `getComputedStyle()` serializa matrices 2D/3D, resuelve `transform-origin`/`perspective-origin` y valores de perspectiva/transformaciones individuales como CSSOM y matrices descompuestas para sufijos incompatibles; `perspective()` interpola su coeficiente inverso. En gráficos SVG, transforms CSS 2D/3D y propiedades individuales aplican `transform-origin` y cajas `content-box`/`border-box`/`fill-box`/`stroke-box`/`view-box`; los grupos y formas rectangulares, circulares, lineales y poligonales tienen comparación visual directa con Chromium. Los límites de `<path>` calculan extremos geométricos de curvas cúbicas `C`/`S`, cuadráticas `Q`/`T` y arcos `A` rotados, incluso bajo transforms affine SVG, para que `transform-box:fill-box` y `transform-origin` usen la caja real; siguen pendientes límites precisos para texto, `<use>`, marcadores; `vector-effect:non-scaling-stroke` conserva el ancho en formas y paths bajo transforms SVG 2D afines y proyección 3D, también en trazos simples que cruzan el plano de cámara; en texto también mantiene ancho y patrón de guiones bajo escalas y rotaciones afines uniformes, aunque la escala no uniforme y la proyección 3D siguen aproximadas; los contornos compuestos recortados siguen parciales. Los grupos SVG con `preserve-3d` proyectan los descendientes y ordenan por profundidad las hojas que comparten el contexto, también entre ramas anidadas que conservan profundidad. `perspective` y `rotateX()`/`rotateY()` proyectan `<rect>` con y sin radios, círculos/elipses y polígonos rellenos con color plano; círculos, curvas y esquinas redondeadas usan segmentos adaptativos. Polígonos cerrados, `<line>`, `<polyline>` y paths muestreados recortan geometría simple al cruzar el plano de cámara; el rectángulo y el path de prueba coinciden con Chromium en más del 98% del área a DPR 1 y 2. Los gradientes lineales y radiales de formas y paths se muestrean en el plano proyectado, incluidos fill y stroke; `<text>` con gradientes bajo proyección 3D y los contornos compuestos que se separan en varias regiones al recortarse siguen pendientes. Los trazos 3D sólidos y discontinuos de `<rect>`, `<line>`, `<polyline>`, `<polygon>` y `<path>`, además de `<circle>` y `<ellipse>`, se construyen en coordenadas SVG antes de la proyección; se respetan cap/join y `stroke-width`, `stroke-dasharray` y `stroke-dashoffset` resuelven longitudes CSS y porcentajes del `viewBox`. El caso anidado con `translateZ()` y `rotateY()` coincide píxel a píxel con su equivalente HTML a DPR 1 y 2; Chromium actual aplana SVG y pinta ese caso por orden del árbol, en desacuerdo con el comportamiento CSS esperado. Las transiciones individuales de `translate`/`rotate`/`scale`/`perspective` y `transform-origin` se comparan con animaciones nativas; las pruebas HTML 3D cubren DPR 1 y 2. Los contenedores de perspectiva crean el containing block de absolutos/fixed; el aplanado por propiedades de agrupación y la opacidad del grupo están cubiertos. `overflow:clip` conserva `preserve-3d` según [CSS Transforms 2, §7.1](https://drafts.csswg.org/css-transforms-2/#grouping-property-values); Chromium aplana ese caso en la prueba comparativa y devuelve otro resultado de hit-testing, así que la prueba verifica la regla especificada y deja visible la divergencia. El cruce del plano de cámara se compara visualmente con Chromium para rotateX/rotateY, perspectiva en función y propiedad, grupos con opacidad y DPR 1/2, y la geometría `getBoundingClientRect()` coincide; `elementFromPoint()` de Chromium omite entre 23% y 35% de los puntos interiores visibles en una cuadrícula de 10 px al cruzar la cámara; el hit-test del motor acierta todas las muestras interiores en DPR 1 y 2. La discrepancia nativa queda registrada y los bordes cercanos al plano requieren una malla de muestreo más fina; persisten diferencias de rasterización en otros efectos combinados ·
✅ `border-radius` con radios elípticos independientes por esquina y normalización CSS · 🟡 `border-image` con fuentes URL raster, `image-set()` (URL mediante `url()` o cadena, y gradientes) por densidad (`x`/`dppx`/`dpi`/`dpcm`, `type()`), gradientes lineales/radiales/cónicos y `cross-fade()` estándar y `-webkit-cross-fade()` (URLs, image-set y gradientes; compositado y cacheado según tamaño/DPR); shorthand y longhands `slice`/`fill`, `width`, `outset` y `stretch`/`repeat`/`round`/`space`, recortados en nueve zonas. Siguen pendientes comparación de radios y transforms complejos y otras fuentes CSS como `element()` · ✅ box-shadow exterior (blur/spread) ·
🟡 `outline` con ancho, offset, `invert`, solid/dashed/dotted/double; groove/ridge/inset/outset usan biseles de dos tonos aproximados y `auto` se aproxima a solid ·
🟡 box-shadow inset (capas con blur/spread y recorte interior; radios complejos
aproximados) · ✅ text-shadow múltiple (lista, em/rem, color con nombre) · 🟡
`filter` admite las funciones estándar `blur`, `brightness`, `contrast`,
`grayscale`, `hue-rotate`, `invert`, `opacity`, `saturate`, `sepia` y
`drop-shadow`, listas compuestas y referencias `url(...#id)` a filtros SVG
locales o externos. Las referencias externas se cargan con CORS, se cachean y
resuelven URLs relativas a la hoja CSS de la regla ganadora en la cascada; ambos árboles
se copian al documento Canvas anfitrión. Los filtros se refrescan al mutar su subárbol y se aplican al
grupo completo del elemento. Los estilos CSS `color`, `color-interpolation-filters`,
`flood-color`, `flood-opacity` y `lighting-color` se resuelven en primitivas del
documento del motor. El CSS interno de SVG externos y las referencias a recursos
fuera del subárbol del filtro siguen parciales. Buffers mayores de 32 MP vuelven
al pintado por operación; las combinaciones con clipping, masking y transforms
requieren más paridad. En formas y grupos SVG, `filter:url(#id)` local y externo
se integra con funciones CSS y respeta `color-interpolation-filters` en los casos
comparados; filtros mayores de 32 MP conservan el fallback por dibujo · 🟡 `backdrop-filter` admite listas y referencias SVG
locales y externas probadas, con caché e intervalos de resolución adaptativa
para blur; las combinaciones complejas de efectos siguen parciales

## Layout
🟡 Flujo de bloques: los márgenes de hermanos colapsan con positivos/negativos,
los márgenes superior e inferior atraviesan cadenas de bloques anidados, y las
cadenas de bloques vacíos mantienen un único grupo colapsado; `absolute`/
`fixed`, bordes, padding, overflow y BFC separan el colapso donde corresponde.
El margen exterior de un primer hijo flex o grid puede colapsar con su padre
en flujo de bloques, incluso si el hijo tiene borde.
`clear:left/right/both` y `inline-start` con dirección LTR/RTL comparan el borde
del float y la caja completa tras márgenes positivos/negativos, floats en ambos
lados y descendientes dentro del mismo contexto (`test:css-clearance-margins`).
La interacción restante con floats, clearance vertical y fragmentación aún es
parcial ·
✅ Bloques anónimos para contenido mixto · ✅ Inline: composición de líneas,
half-leading, alineación (left/center/right), text-indent, white-space
(normal/pre/pre-wrap/nowrap/pre-line), decoraciones heredadas · ✅
`display:contents` aplana descendientes en bloques, flex, grid y tablas · ✅
inline-block/inline-flex/inline-grid atómicos con baseline · ✅ Anchos: auto,
fill, shrink-to-fit, min/max; `min-content`, `max-content` y `fit-content` en
`width`/`min-width`/`max-width` para bloques, flex y posicionamiento absoluto;
el mismo dimensionado intrínseco de `width` se aplica a contenedores grid,
tablas y SVG · ✅
`justify-self` posiciona hijos de bloque con start/end/center y bordes físicos;
`justify-items` llega a `justify-self:auto`; anchos auto alineados se ajustan al
contenido, `safe/unsafe` conserva la regla de overflow, RTL cambia el inicio
lógico y los márgenes auto mantienen su prioridad. En bloques de escritura
vertical se compara el ajuste de alto y el alineamiento de hijos block
en un eje inline definido, con RTL, escritura mixta, márgenes auto y overflow · ✅
Altos: auto, explícitos, porcentajes contra
altura definida propia, min/max · ✅ margin auto centrado · ✅ box-sizing
content-box/border-box · 🟡 Flexbox: dirección fila/columna + reverse, wrap,
grow/shrink con congelación, basis, justify (5), align-items/self (6),
align-content, gap, order; `safe center/end` vuelve a `start` si el item se
desborda, mientras `unsafe` conserva el centrado o extremo solicitado en los
ejes principal y cruzado. En `writing-mode:vertical-rl/lr`, row/column se
proyectan sobre los ejes inline/bloque físicos correctos; reverse, RTL, márgenes
de inicio, wrapping, alineación de líneas (`center`, `space-between`, `space-around`, `space-evenly` y overflow
`safe`/`unsafe`) y gaps porcentuales comparan con Chromium. Las
líneas multilínea manejan
`align-content:safe/unsafe center/end`; `normal` estira las líneas con espacio
disponible y la distribución usa el tamaño cruzado del propio flex. `self-start/end`
respeta el borde de inicio propio en el eje cruzado, incluso en columna RTL. El
mínimo automático conserva min-content si el overflow no crea un scroll
container y permite encogimiento con `min-width:0` o overflow scrollable. La
contribución de ancho para columnas verticales cubre min/max-content y el tamaño
automático; las filas verticales calculan alto automático desde sus items.
Los flex de bloque verticales con ancho automático se dimensionan por sus
líneas o items. En una fila `vertical-lr`, el gap inline porcentual usa el alto
resuelto al decidir dónde envolver.
El ajuste al contenido de `inline-flex` vertical se verifica dentro del flujo
horizontal y vertical, con wrap, alto disponible inferior a min-content,
márgenes lógicos en RTL, gaps y cajas en líneas consecutivas. Las filas verticales resuelven `height:min-content/max-content` y sus
restricciones antes de repartir los items y envolver líneas. Se compararon
alturas automáticas con texto de escritura mixta y altura intrínseca de una
columna con hijos de tamaño definido. En aportes de bloques verticales
anidados se mide la extensión del contenido sin propagar el alto artificial
del sondeo. Las filas verticales alinean primera y
última baseline con las líneas de texto y la síntesis central o alfabética
desde el borde. Las columnas añaden grupos de baseline con items horizontales
y verticales y verifican el borde de agrupamiento con `wrap-reverse` en RTL.
Un `flex-basis` definido fija el tamaño usado incluso si el reparto flexible
conserva el tamaño base. Se compararon un alto, un ancho y una base de cero.
Con alto definido, márgenes y padding porcentuales de los items usan el
tamaño inline del contenedor en filas, columnas y escritura mixta. La
geometría y los longhands físicos de CSSOM se comparan con Chromium.
Los gaps entre líneas se conservan al calcular el tamaño cruzado automático.
Los porcentajes cíclicos del gap cruzado usan base cero y conservan los
términos fijos de `calc()`.
Siguen parciales las contribuciones anidadas y con porcentajes cíclicos,
baselines exportadas y casos complejos de escrituras mixtas · 🟡 Grid:
repeat(N/auto-fill/auto-fit en filas y
columnas (incluye grupos de varias pistas, colapso de pistas vacías y sus gaps,
y límites mínimos)), minmax,
`fit-content(<longitud | porcentaje>)`, fr, % / px / auto, spans numéricos y con línea nombrada, líneas numeradas y nombres
de línea con `repeat()`,
`grid-template-areas` rectangulares, reserva de items con posiciones explícitas,
colocación por `grid-area` y sus líneas `name-start`/`name-end`, shorthand
`grid-template`/`grid`, auto-flow por filas/columnas con `dense`, gap,
`grid-auto-rows`/`grid-auto-columns` con listas cíclicas de tracks `minmax()`,
factores `fr` fraccionarios y congelamiento de filas flexibles por mínimos; align/justify
items/self y content (stretch, start/end, center, space-between/around/evenly);
`align-items`/`align-self` con primera o última baseline agrupa elementos de una
misma fila horizontal y usa su aporte para dimensionar la pista. En `vertical-rl`
y `vertical-lr`, las posiciones de pistas asignadas explícitamente y por
auto-placement mapean columnas al eje inline y filas al bloque, incluidos gaps,
spans, dirección RTL, distribución de pistas y alineación lógica de items con
`self-start`/`self-end` según la escritura propia del item y overflow
`safe`/`unsafe`. Las pistas `fr`, porcentuales y los gaps porcentuales usan el
tamaño del eje correspondiente si está definido (`test:css-grid-vertical-writing`).
El stretch por defecto y el stretch independiente por eje se comparan con
items de escritura horizontal y vertical. Los tamaños y márgenes porcentuales se
resuelven desde la celda física, los márgenes auto absorben el espacio antes
de la alineación y los spans verticales RTL usan el origen físico de toda
el área. Las columnas `min-content`, `max-content` y `fr` toman aportes del
eje inline físico. Las pruebas cubren alto automático, mínimos de pistas
flexibles con alto definido y un item ortogonal en una fila de tamaño fijo.
Las filas intrínsecas usan el ancho del item, incluido el que ocupan las
líneas de texto vertical envuelto y el padding porcentual.
Con `height:auto`, los porcentajes cíclicos de columnas se tratan como `auto`
al medir el alto del grid. El layout final resuelve las pistas y los gaps
porcentuales contra ese alto, incluso si el contenido desborda. Se compararon
`minmax()` con `fr` en RTL y el scroll de un gap porcentual.
Los grupos de primera y última baseline en filas de tamaño fijo
alinean líneas de texto e items que requieren una baseline sintetizada,
incluidos márgenes y escritura ortogonal. Siguen parciales el dimensionado
intrínseco, los porcentajes con ejes indefinidos, las baselines exportadas
o con spans, subgrid y las contribuciones intrínsecas entre ejes verticales.
En escritura horizontal, las filas y gaps porcentuales con altura indefinida
se resuelven después de medir el alto intrínseco. Los items pueden estirarse
hasta una fila porcentual más corta que su contenido. Las filas `fr` con
alto indefinido conservan sus proporciones en los casos probados.
Con escritura horizontal,
`direction:rtl` ordena las columnas y el auto-placement desde el borde inline
derecho, resuelve `justify-content:start/end` y `left/right` en sus ejes
normativos, conserva las pistas implícitas creadas por líneas negativas y
mantiene el auto-placement por filas y columnas. `justify-self:start/end`
considera ambos márgenes; en ambos ejes, `safe` evita el desbordamiento al
volver al inicio cuando el item no cabe, `unsafe` mantiene el desbordamiento,
`self-start/self-end` resuelve los bordes propios del item;
el auto-placement considera líneas definidas en start/end, reserva el eje mayor
según `grid-auto-flow` y ordena las fases por el orden modificado por `order`;
los items de texto anónimos conservan su orden entre elementos hermanos;
los anchos automáticos y porcentuales usan el área completa de celda, y el
estiramiento de filas solo reemplaza alturas `auto`, descontando márgenes,
padding y bordes según `box-sizing`;
índices de línea negativos desde el final explícito, referencias a ocurrencias de
líneas nombradas fuera de la plantilla que extienden la cuadrícula implícita,
incluidas las formas `name 4` y `4 name`, nombres Unicode y escapados, y spans
nombrados desde ambos bordes;
spans auto-colocados mayores que la plantilla que crean pistas y continúan en
la fila siguiente · distribuye aportes min-content y max-content de spans entre
pistas compatibles en ambos ejes según sus funciones, mínimos intrínsecos, gaps
y topes de crecimiento, y redistribuye el excedente al alcanzar un tope;
incluye los márgenes exteriores del item; los aportes de filas que abarcan varias
pistas redistribuyen el excedente cuando una pista alcanza su máximo · `subgrid`
hereda tamaños, gaps y nombres de línea, y transmite contribuciones min/max-content por pista
para descendientes en ambos ejes, incluso a través de subgrids anidados; las columnas subgrid
transmiten aportes de texto anónimo incluso junto a elementos. La prueba anidada compara
la anchura/altura de pista con Chromium. Los spans
complejos, varias interacciones de colocación y dimensionado con pistas
implícitas, y el algoritmo completo siguen parciales · ✅
Tablas: captions superior/inferior con `caption-side` e influencia intrínseca
en el ancho automático; filas/celdas/secciones, colspan, `rowspan` (incluido
`rowspan="0"` dentro del grupo), anchos por contenido, modo fijo con `table-layout: fixed`
(ancho explícito, columnas y primera fila), `empty-cells`, `border-spacing`;
los anchos declarados en columnas/grupos limitan las pistas en los modos
automático y fijo. `border-collapse: collapse` resuelve conflictos de celdas,
filas, grupos de filas, columnas y grupos de columnas por ancho, estilo y
origen, y reparte el borde ganador; los bordes exteriores de la tabla y los
tramos de un mismo borde con ganadores distintos siguen aproximados. `visibility: collapse`
elimina filas/secciones y pistas de columnas; las celdas que abarcan a la vez
pistas colapsadas y visibles aún reenvuelven su contenido · ✅ Position:
static/relative/absolute/fixed/sticky; sticky usa los cuatro inset físicos,
márgenes exteriores y límites del bloque contenedor en el scroll raíz y en
scrollports anidados con `auto`/`scroll`/`hidden`; Grid, Flexbox y tablas
resuelven una sola vez los insets de cajas `absolute`/`fixed`, y sus
contenedores sticky siguen el scroll raíz y los scrollports anidados, con la
caja DOM sincronizada. Los insets del scrollport limitan el borde de la caja
aunque tenga márgenes. Se verificó al iniciar, desplazar y volver al origen,
junto con sus descendientes; los
casos con transformaciones y fragmentación siguen parciales · ✅ Overflow:
visible/hidden/clip/auto/scroll; `clip` recorta sin crear
un scroll programático ni un nuevo contexto de formato · 🟡 `overflow-clip-margin`
acepta longitudes con signo y `border-box`/`padding-box`/`content-box`; para
contenedores scroll limita el recorte a la caja de padding e ignora el offset
con `border-box`, mientras los offsets negativos encogen el área. Pintura y
hit-testing comparten la geometría con radios elípticos; el `fixed` que escapa,
la expansión de un solo eje y los insets negativos tienen pruebas específicas.
Chromium actual difiere en esos dos últimos casos según CSS Overflow 3 · ✅
scroll de contenedores (rueda, scrollbars, scrollTop) y `overscroll-behavior`
auto/contain/none para el encadenamiento · 🟡 CSS Scroll Anchoring conserva la
posición de lectura del viewport y de scrollports anidados en escritura horizontal
y `vertical-lr`, incluidos scrollports RTL.
`overflow-anchor:auto|none` se valida en hojas, estilos inline y `CSS.supports()`.
Aplica el opt-out raíz o de subárbol, `scroll-padding` y los cambios de estilo
que suprimen el ajuste en la caja ancla y sus ancestros. Si un elemento del
scrollport entra o sale del flujo por `position`, se suprime el ajuste incluso
cuando ese elemento no es el ancla. El ajuste anidado usa
coordenadas relativas al scrollport. El área enfocada tiene prioridad si es
visible y elegible. Si el eje de bloque está ajustado por Scroll Snap, el delta
debe ser compatible con volver a ajustar al mismo destino. Quedan pendientes
los scrollports con eje de bloque invertido y la coincidencia activa de búsqueda
· 🟡 CSS Scroll Snap: `scroll-snap-type`,
`scroll-snap-align`, `scroll-snap-stop`, `scroll-padding` y `scroll-margin`
físicos/lógicos; selección de destino en ejes activos, proximidad/mandatory y
alineación start/center/end; `always` detiene la entrada de rueda/gesto en el
primer destino cruzado y el scroll programático ajusta al destino más cercano.
El ajuste funciona en rueda/gestos y `scrollTop`/`scrollLeft`; conserva y re-alinea
el destino activo al cambiar el layout, permite recorrer el intervalo interior de
áreas sobredimensionadas y expone `scroll-state(snapped: ...)`. La navegación inicial a `#id` y `a[name]` usa el área de snap con `scroll-padding`/`scroll-margin`; faltan los desempates entre áreas solapadas, cambios de hash después de carga y las diferencias detalladas de escritura vertical · ✅
🟡 CSSOM View de scroll: `document.scrollingElement` identifica el scroll raíz.
`window` y elementos exponen `scroll()`/`scrollTo()`/
`scrollBy()`; `Element.scrollIntoView()` acepta booleano u opciones `block`, `inline`
y `behavior`, recorre contenedores anidados y usa `scroll-padding`/`scroll-margin`.
`scroll-behavior:auto|smooth` se aplica al scroll API y las asignaciones directas
`scrollTop`/`scrollLeft` interrumpen animaciones; la curva/duración smooth del motor
es fija y aproximada · ✅
`scrollbar-width:auto/thin/none`
y `scrollbar-color` personalizan las barras overlay · 🟡 `float:left/right` con sizing
shrink-to-fit y `shape-outside` para `circle()`, `ellipse()`, `inset()`, `polygon()`,
`path()`/`shape()`, cajas de referencia, URLs raster/SVG y gradientes lineales,
radiales, cónicos, repetidos y candidatas `image-set()`/`cross-fade()` de fuentes raster/SVG/gradiente; combina el alfa ponderado y aplica
`shape-image-threshold` y `shape-margin`. Las diecisiete variantes de la prueba, incluidas seis imágenes de
gradiente y las composiciones `image-set()`/`cross-fade()`, coinciden con Chromium dentro de 1 px en las líneas muestreadas.
las fuentes de imagen bloqueadas por CORS y polígonos
cóncavos que producen varios intervalos siguen pendientes.
`float`/`clear` también resuelven
inline-start/end por `direction` en escritura horizontal; floats que no caben
junto a exclusiones activas bajan al siguiente borde libre, y `clear` espera al
borde de margen correspondiente; algunos casos de BFC siguen aproximados · 🟡 Multi-columna: `column-count`, `column-width`,
`columns`, gap, `column-fill`, reglas, `column-span`, cortes forzados y
fragmentación de líneas de párrafo; respeta `break-inside:avoid(-column)` y los
cortes evitados en límites entre bloques; los floats directos conservan su
exclusión sobre el texto sin consumir la posición de flujo, y `widows`/`orphans`
desplazan líneas entre columnas. Con altura fija el contenido puede continuar
en columnas de desbordamiento. Los bloques anidados complejos, floats dentro de
esos flujos, balanceo completo y fragmentación de reglas siguen parciales ·
🟡 `writing-mode`/`text-orientation`: flujo de texto inline en horizontal,
vertical y sideways, con columnas verticales y giro básico de glifos; secuencias
simples de bloques directos avanzan en el eje de bloque (`vertical-rl` de
derecha a izquierda, `vertical-lr` de izquierda a derecha). Los hijos de bloque
de texto con `width:auto` calculan el tamaño de bloque desde sus columnas
inline, respetando `min-width`/`max-width` y `box-sizing`; `direction:rtl`
alinea el eje inline al borde inferior. Los contenedores verticales automáticos
propagan el alto inline disponible a los hijos; bloques anidados simples se
comparan con Chromium en `vertical-rl` y `vertical-lr`. Los flujos mixtos,
elementos reemplazados, flex/grid, floats y decoraciones verticales aún no
comparten por completo ese algoritmo

## Texto
✅ Medición por fuente/peso/estilo con cache · ✅ Salto de línea por palabras
con espacios colapsados · ✅ overflow-wrap/word-wrap conserva palabras si caben al inicio de una línea y aplica cortes de emergencia solo a palabras más anchas; word-break:break-all crea cortes por grafema · ✅ line-height (número, longitud, normal) con
half-leading · ✅ letter-spacing / word-spacing · ✅ `text-align` left/center/right/start/end/justify, `match-parent` y `justify-all`; el shorthand restablece `text-align-last:auto`, salvo `justify-all`, que justifica también la última línea. `start`/`end` siguen `direction` · ✅ text-indent acepta longitudes y porcentajes con `hanging`/`each-line`; afecta los anchos disponibles al envolver y distingue los cortes suaves de los saltos forzados con `<br>` · ✅ text-align-last
auto/start/end/left/right/center/justify; `start`/`end` siguen `direction` · ✅
`text-justify` acepta e hereda `auto`/`none`/`inter-word`/`inter-character`; `auto` elige inter-caracteres para líneas con escrituras CJK e inter-palabras para las demás. Distribuye el espacio sobrante entre sus oportunidades y alinea hacia `start` cuando no hay ninguna ·
`white-space`: normal/pre/pre-wrap/pre-line/nowrap/break-spaces · ✅
`white-space-collapse`: collapse/discard/preserve/preserve-breaks/preserve-spaces/
break-spaces; hereda y se integra al shorthand moderno `white-space` con sus
componentes de colapso y ajuste de línea. `preserve-spaces` convierte saltos de
segmento en espacios; `discard` elimina los espacios CSS, incluida la oportunidad
de corte (la especificación CSS Text 4 deja ese detalle abierto). La prueba
compara esos dos valores de CSS Text 4 con texto de referencia equivalente,
porque Chromium aún no los acepta. `white-space-trim:none/discard-before/discard-after/
discard-inner` ya acepta los valores oficiales, no hereda y se incluye en el
shorthand moderno; el motor recorta los bordes de cajas inline y los saltos de
segmento en bloques, y conserva los offsets originales de texto. El recorte que
cruza cajas atómicas o formatos de bloque y el contenido generado requiere más
cobertura.
En los valores que implementa Chromium, los saltos
de caracteres no blancos e `innerText` coinciden en los modos medidos. El ancho
de avance puede diferir del `Range` de Chromium para espacios colgantes al final
de línea y por la medición subpíxel de fuentes. `text-transform` acepta las
combinaciones oficiales de `capitalize`/`uppercase`/`lowercase`, `full-width` y
`full-size-kana`; aplica los mapas Unicode de formas anchas/estrechas y Small
Kana de CSS Text 4. MathML `<mi>` usa `math-auto` por defecto y `mathvariant="normal"`
lo desactiva; el mapeo de una sola letra conserva offsets de `Range`/Selection.
La conversión de mayúsculas todavía no usa reglas locales como la turca y
`capitalize` no implementa por completo los límites de palabra de cada idioma · ✅
`text-overflow: clip/ellipsis/<string>` con una o dos marcas, recorte en ambos
bordes, scroll horizontal y dirección LTR/RTL · ✅
🟡 `text-wrap:balance` redistribuye cortes en texto y elementos inline atómicos
cuando el ancho de línea es estático; los cortes y anchos de `inline-block`
coinciden con Chromium en la prueba focalizada. `pretty` y
`avoid-short-last-line` evitan líneas finales de una sola palabra en párrafos
simples. `stable` acepta el valor oficial y usa los mismos cortes estáticos que
`auto`; la estabilidad durante edición dinámica no se modela. El balanceo cae
al algoritmo normal con floats o cortes de emergencia. `text-wrap-mode:
wrap/nowrap` y el shorthand `text-wrap` admiten `auto`, `balance`, `stable`,
`pretty` y `avoid-short-last-line` ·
✅ `text-decoration-line`: underline/overline/line-through y combinaciones; las decoraciones del bloque y de ancestros atraviesan inlines y mantienen el color de su origen · ✅ `text-decoration-color`, `text-decoration-style` (solid/double/dotted/dashed/wavy), `text-decoration-thickness` (auto/from-font/longitud/porcentaje), `text-decoration-skip-ink` (none/auto/all) y `text-underline-offset` (auto/longitud/porcentaje). `auto` omite el trazo bajo tinta que intersecta el subrayado; `all` aplica la misma separación a las otras líneas. La geometría por grafema aproxima grupos de glifos complejos · 🟡 `from-font` usa un grosor de reserva y la forma ondulada/rasterización se aproxima con Canvas · ✅
✅ vertical-align baseline/top/bottom/middle/sub/super/px ·
🟡 Alineación de baseline de inline-block con líneas internas (aprox) · 🟡
`font-kerning:auto/normal/none` usa la métrica y el pintado de Canvas · 🟡
`font-variant-caps` se delega a Canvas; `font-stretch` porcentual se asigna al
nombre de ancho Canvas más cercano · 🟡 `text-rendering` acepta sus cuatro
valores y los pasa a Canvas, aunque Chromium puede no cambiar la rasterización ·
🟡 Canvas hace shaping y ligaduras por fragmento cuando el host lo ofrece; al
fragmentar el texto puede cambiar el contexto de shaping. Los cortes CJK corrigen
apertura/cierre de puntuación y algunos kana, pero el shaping OpenType avanzado,
las corridas bidi complejas y UAX#14 completo siguen sin implementarse

## Pintura
✅ Orden de pintura por fases con stacking contexts (z<0, flujo, inline,
z>0) · ✅ Fondos: color, gradientes, url, `image-set()` con URL (`url()` o cadena) y gradientes por densidad (selección por DPR y precarga del candidato elegido) y `cross-fade()` (`-webkit-cross-fade()` incluido para URL, image-set y gradiente), con size/repeat/position por capa ·
✅ `background-position` con keywords, porcentajes, longitudes y la sintaxis
de tres valores con offset desde cualquiera de sus bordes; 343 combinaciones de
tres tokens coinciden con Chromium y ocho composiciones visuales dan 0% de
diferencia a DPR 1/2 · ✅ `background-origin` border/padding/content-box; el tamaño y
posición usan su caja y el pintado respeta `background-clip` · ✅
`background-clip` padding-box/content-box y `text` · ✅ `background-repeat: space/round` · ✅ Bordes
por lado con estilos solid/dashed/dotted y radios. Las cajas sin radio con
bordes del mismo color y relleno sólido ajustan sus contornos en pintura a
la cuadrícula de píxeles CSS, manteniendo geometría fraccionaria en CSSOM
· ✅ `background-attachment: scroll/fixed/local` (fixed anclado al viewport; local sigue el scroll del contenedor) · ✅ Sombras exteriores ·
✅ `background-blend-mode` con modos CSS de mezcla por capa, incluida la pintura cacheada ·
✅ Opacidad por grupo · ✅ Transform 2D con transform-origin · ✅ Clipping por
overflow con radios anidados · ✅ Texto con letter-spacing (ctx nativo),
decoraciones, text-shadow · ✅ Imágenes object-fit cover/contain/scale-down/fill
· ✅ `object-position` con `<position>` de uno a cuatro valores, offsets desde
bordes, keywords, porcentajes, longitudes y `calc()` · ✅ SVG inline y
externo (raster nativo cacheado si coincide con la proporción intrínseca;
renderer propio para conservar `preserveAspectRatio` en los demás casos) · ✅
La gramática de tres valores de `<position>` está activa también en
`object-position`, `mask-position` y `perspective-origin` según CSS Values 4;
Chromium actual rechaza esos casos en `CSS.supports`, así que esa parte prioriza
la gramática estándar. ·
🟡 `image-rendering` acepta los valores estándar; `pixelated`/`crisp-edges`
usan nearest-neighbor, mientras `auto`/`smooth`/`high-quality` comparten el
suavizado de Canvas ·
Scrollbars de contenedores · ✅ Marcas
de lista (viñetas, decimal con cero inicial, romano, armenio, alfabético latino/griego,
20 estilos adicionales de contador arábigo-indio, índico, tibetano y cjk,
cadenas personalizadas, `list-style-image` con tamaño intrínseco, `::marker` y
`list-style-position` inside/outside); `<ol start>`,
`reversed` y `<li value>` actualizan sus contadores · ✅ Controles de formulario pintados · ✅ `appearance:none`/`auto`/`base`/`base-select` y valores `compat-auto`/`compat-special`; los widgets UA usan `auto`, mientras `none` quita la decoración de checkbox/radio y conserva fondo, borde y radio CSS ·
✅ CSS UI `resize:none/both/horizontal/vertical/block/inline`; los `textarea` usan el valor UA `both` y overflow `auto`. El tirador sigue el extremo lógico de escritura/dirección; mouse y touch actualizan `style.width`/`style.height`, continúan el arrastre fuera del canvas y respetan `min-width`/`max-width`/`min-height`/`max-height` ·
🟡 box-shadow inset · 🟡 `mix-blend-mode` aplica los modos estándar al grupo rasterizado y `isolation:isolate` contiene las mezclas descendientes; reutiliza superficies del tamaño del canvas. Filtros dentro del grupo aún se aplican por dibujo y grupos de más de 32 MP caen a `normal` · 🟡 `mask-image` con listas de
gradientes, `url()` a imágenes raster/SVG, `image-set()` de URL (`url()` o cadena) y gradientes por densidad, `cross-fade()` y capas `none`; `mask-mode:
alpha/luminance/match-source`, repeat, size y position por capa;
`mask-composite: add/subtract/intersect/exclude`; en recursos cross-origin sin
CORS, luminance cae a alpha; referencias locales `url(#id)` a `<mask>` inline SVG
rasterizan formas SVG básicas, unidades `objectBoundingBox` y el `match-source`
predeterminado de luminancia. `url(archivo.svg#id)` también carga `<mask>` externo
con CORS y resuelve la URL con la hoja de la regla ganadora; filtros SVG y la integración
completa de estilos dentro de máscaras externas siguen parciales · 🟡 `clip-path` pinta y filtra el
hit-test con `inset()`, `circle()`, `ellipse()`, `polygon()`, `rect()`,
`xywh()` y `shape()`; maneja radios elípticos por esquina y los comandos
absolutos y relativos `move`, `line`, `hline`, `vline`, `curve`, `smooth`,
`arc` y `close` en `shape()`, y referencias
locales `url(#id)` a `<clipPath>` SVG; unidades `userSpaceOnUse`/
`objectBoundingBox`, porcentajes, `clip-rule`, transforms, `<use>` y geometría
`display:none`; `path()` con datos SVG y reglas `nonzero`/`evenodd`; admite
`border-box`, `padding-box`, `content-box` y `margin-box`; `fill-box`,
`stroke-box` y `view-box` resuelven el bounds geométrico del `<svg>` inline,
incluido el ancho del trazo y el alineamiento del `viewBox`; en gráficos SVG
individuales se aplican `inset()`, `circle()`, `ellipse()`, `polygon()`,
`rect()`, `xywh()`, `shape()` y `path()` con `fill-box`, `stroke-box` o
`view-box`, también al hit-test para
gráficos SVG 2D; `url(#id)` recorta grupos y formas SVG con hijos geométricos
locales. En cajas HTML, `url(archivo.svg#id)` también carga `clipPath` externo
con CORS, resuelve la ruta respecto a la hoja CSS de la regla ganadora y sincroniza pintura con
hit-testing; las formas y grupos SVG 2D también soportan referencias externas
con la misma resolución de cascada. La mezcla de reglas de relleno en clips y
clips bajo proyección 3D siguen pendientes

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
(identidad, capture, once) + window-level · ✅ dispatchEvent con fases, clases
Event*, preventDefault, stopPropagation y composedPath · ✅
getComputedStyle (lectura; expone las propiedades longhand, alias soportados y valores de propiedades personalizadas con `getPropertyValue()`) · ✅ matchMedia con `matches` vivo, eventos `change`, `onchange` y aliases `addListener`/`removeListener` · ✅ getBoundingClientRect
· ✅ innerHTML/textContent/classList/style (camelCase, CSSOM enumerado desde las propiedades CSS implementadas, shorthands y setProperty) · ✅
dataset · ✅ scrollTo/By + scrollX/Y · ✅ localStorage/sessionStorage (memoria)
· ✅ FormData (append/set/get/getAll/has/delete/entries/keys/values/forEach y
constructor desde <form>) y URLSearchParams · ✅ document.write/writeln ·
✅ createEvent · ✅ propiedades booleanas del DOM como true/false
· ✅ `DOMMatrix`/`DOMMatrixReadOnly` y `DOMPoint`/`DOMPointReadOnly`: constructores 2D/3D, secuencias y matrices CSS, banderas `is2D`/`isIdentity`, aliases `a`–`f`, multiplicación, transformaciones, inversión, proyección de puntos, arreglos Float32/Float64, `fromMatrix()`/`fromPoint()`, `toJSON()` y `WebKitCSSMatrix` · ✅ Límites: memoria, stack, tiempo por tarea; errores aislados a la consola ·
✅ fetch + Headers/Request/Response (texto, CORS/red del host y límites de
tamaño) · 🟡 XMLHttpRequest (texto/JSON asíncrono, estados, headers y eventos
básicos; sin sync, upload ni tipos binarios completos) · ✅ CSS.supports/CSS.escape/CSS.registerProperty · ❌ WebSocket · ❌
Módulos ES con imports · ❌ Workers · ❌ WebGL/WebGL2 · ❌
localStorage persistente

## Animaciones
✅ transition con varias entradas, listas longhand cíclicas, delays negativos y
curvas `cubic-bezier()`, `steps()` y `linear()`; interpola colores, longitudes,
transform y opacity. `transition-behavior: allow-discrete` habilita cambios de
`display` con el salto de entrada/salida definido por CSS; `visibility` usa su
interpolación discreta especial · 🟡 `@starting-style` anidado y superior proporciona
valores iniciales para elementos insertados o que pasan de `display:none` a visibles;
opacidad y `display` con `allow-discrete` verificados, faltan casos avanzados de
valores computados · ✅ @keyframes permite varias animaciones por
elemento, listas cíclicas, iteraciones, dirección, fill-mode, delay y play-state · 🟡
sombras se interpolan con crossfade · ❌ Web Animations API · ❌ spring physics

## SVG
✅ Shapes: rect(rx)/circle/ellipse/line/polyline/polygon/path · ✅
Arcos elípticos (conversión a arcos de canvas) · ✅ g + transform (todos) ·
✅ Gradientes lineales/radiales con unidades `userSpaceOnUse`/`objectBoundingBox`, porcentajes de espacio de usuario, `gradientTransform`, herencia por `href`, radios focales `fx`/`fy`/`fr`, elipses `objectBoundingBox` y `spreadMethod:repeat/reflect` lineal/radial en ambas unidades; las transforms 3D directas de hojas SVG se aplanan al CTM 2D que Chromium expone para esos nodos; gradientes lineales y radiales de dos y tres stops, incluso con foco desplazado, difieren como máximo 0.15% en píxeles interiores y 0.08% en geometría a DPR 1/2. En grupos `preserve-3d`, el radial de tres stops difiere 0.137%/0.043% en color, pero su silueta aún difiere 8.10%/7.91%; esa combinación sigue parcial. Un `<text>` con `linearGradient` también se rasteriza en su plano; la comparación directa con Chromium mide 0.339%/0.259% de diferencia en la región y 1/0.5 px de delta máximo en límites a DPR 1/2. Las capas proyectadas de texto mayores de 8 MP usan un fallback afín para limitar el coste. `stop-color` y `stop-opacity` participan en la cascada CSS de los `<stop>` y aceptan clases, presentación SVG y colores CSS · 🟡 `<text>` con `text-anchor`, `<tspan>` y `<textPath href>` conserva estilos por tramo, colapsa espacios, resuelve posiciones `x`/`y`/`dx`/`dy`, `textLength`/`lengthAdjust` (`spacing` y `spacingAndGlyphs`) y `rotate` por carácter; recorre paths locales curvos con `startOffset` y `pathLength`, aplica el transform del path referenciado e iguala a Chromium cuando hay transforms en ancestros distintos dentro o fuera de `<defs>` (la prueba completa difiere 0.04%/0.041% de píxeles a DPR 1/2 y sus límites quedan dentro de 2 px). `transform-box:fill-box`/`stroke-box` calcula una caja de texto aproximada desde métricas de glifos. El `fill`, `stroke` y gradiente de texto bajo proyección 3D se rasterizan antes de proyectarse; la prueba mantiene diferencias de píxeles y límites medibles, y `textPath` 3D requiere comparación específica. `vector-effect:non-scaling-stroke` conserva ancho y guiones bajo escala y rotación afines uniformes. El hit-testing de texto usa celdas por glifo, también para spans y paths; los contornos exactos de tinta, escala no uniforme y paths transformados de otro documento aún son parciales · ✅ viewBox + preserveAspectRatio (meet/slice, alignments y none) · ✅ `<use>` para
referencias locales y externas a grupos, formas y `symbol`, con gradientes del documento externo y límites de recursión · ✅
`stroke-dasharray`/`stroke-dashoffset`, cap/join y opacidad por forma · CSS `fill`, `stroke`, `fill-opacity`, `stroke-opacity`, reglas y anchos de trazo, cap/join, dash y clip-rule aceptan estilos de clase y atributos SVG dentro de la cascada; las propiedades heredables llegan a los descendientes y `CSS.supports` valida los valores alpha y dash · trazos sólidos y discontinuos de `<rect>`, `<line>`, `<polyline>`, `<polygon>` y `<path>`, además de dash en `<circle>` y `<ellipse>`, se construyen en coordenadas SVG antes de proyectar las transformaciones 3D; las curvas de `<path>` se aplanan con error proyectado acotado; `em`, `calc()` y porcentajes de ancho y dash se resuelven según el tamaño de fuente y la diagonal normalizada del `viewBox` · las transformaciones CSS de clases y `opacity` de formas se aplican a SVG · 🟡 la opacidad CSS de grupos y formas se compone en una capa aislada y coincide con Chromium en superposiciones probadas; viewports de más de 32 MP usan el fallback por dibujo · 🟡 CSS
`clip-path:url(#id)` rasteriza geometría local de `<clipPath>`, convierte
unidades SVG y filtra pintura/hit-test; bajo proyección 3D transforma la geometría local junto con el shape, incluyendo `objectBoundingBox`, transforms anidados y formas `rect`, `circle`, `ellipse`, `polygon`, `polyline` y `path`. Los casos medidos con clips rectangulares y `<path>` retienen 66.1%/64.0% del área del motor frente a 61.6%/59.3% en Chromium a DPR 1, y 66.1%/64.0% frente a 61.9%/59.5% a DPR 2; la diferencia de píxeles en cada región completa es 5.3–6.0%. La presentación SVG `clip-path` recorta `<g>` y formas con varios hijos geométricos locales. `clip-path` CSS `circle()`, `inset()` redondeado, `polygon()` y `path()` también se proyectan en SVG 3D; las regiones medidas difieren 3.0–3.8% de Chromium y la captura completa 1.95%/2.14% a DPR 1/2. Los `clip-rule` mixtos en 2D se rasterizan por forma y su unión conserva el hit-testing; las reglas mixtas bajo `preserve-3d` siguen parciales. `<mask>`/`mask-image` en gráficos SVG aplica referencias URL locales o externas a formas y grupos aislados, respeta `objectBoundingBox`/`userSpaceOnUse`, modos alfa/luminancia y capas URL con `mask-composite`; `mask-image` también rasteriza gradientes CSS lineales, radiales y cónicos sobre el `fill-box` de formas/grupos. Las referencias a `<mask>` y máscaras de gradiente CSS se proyectan con el elemento en 3D; una máscara alfa de media anchura retiene 54.6% del área del motor frente a 49.7% en Chromium a DPR 1, y 54.6% frente a 50.0% a DPR 2, con 5.3% de diferencia de píxeles en la región afectada. `mask-image` también admite URL raster e `image-set()`, con `mask-size` (`auto`, longitudes, porcentajes, `cover`/`contain`), repetición y posición comunes antes de proyectar la capa; la prueba `image-set()` difiere 5.2%/0.8% en la región a DPR 1/2. `cross-fade()` también combina imágenes raster y gradientes antes de proyectarlos; comparado con dos capas CSS alfa aditivas equivalentes en Chromium, difiere 5.4%/5.6% en la región a DPR 1/2. La reproyección de imágenes cross-origin que tañen el canvas aún es parcial. Las funciones CSS `filter()` y `filter:url(#id)` se rasterizan por grupo en formas/grupos SVG; referencias locales/externas y listas mixtas de URL con funciones coinciden en los casos medidos. Los paint servers `<pattern>` admiten `fill`/`stroke`, unidades object/user space, contenido object/user space, porcentajes, `viewBox`, `patternTransform`, `href` y URLs externas; los casos 2D de unidades, porcentajes, herencia y `viewBox` coinciden píxel a píxel con Chromium a DPR 1/2; los patrones rasterizados también se proyectan en `preserve-3d` (bandas user-space: 0.512%/0.516% de diferencia regional a DPR 1/2); patrones grandes y combinaciones con clipping/filtros aún requieren más comparación; imágenes cross-origin que tañen el canvas no pueden reproyectarse · 🟡 Eventos por shape: fill/stroke, transforms y `pointer-events` en geometría básica; los límites de texto y clips complejos aún son aproximados

`paint-order` reordena fill/stroke/markers y hereda en grupos. `marker-start`,
`marker-mid`, `marker-end` y el shorthand `marker` dibujan referencias locales
a `<marker>` en líneas, polilíneas, polígonos, paths, rectángulos de esquinas
cuadradas o redondeadas, círculos y elipses. Los rectángulos redondeados colocan
marcadores en las uniones entre segmentos rectos y arcos de su contorno; la
prueba compara el rectángulo con un `<path>` equivalente porque
Chromium no pinta actualmente los marcadores en los shapes. Incluye
`orient` fijo/`auto`/`auto-start-reverse`, `markerUnits`, `viewBox`, `refX`/
`refY` y `context-fill`/`context-stroke`. Una referencia externa absoluta con
un marcador de color plano se compara con su equivalente inline. Los recursos
anidados dentro de un marcador externo siguen parciales. El hit-testing de un
marcador con color plano devuelve la forma que lo referencia; Chromium devuelve
el `<svg>` raíz para un punto dentro del marcador y fuera del trazo. Las
combinaciones con clips complejos y la proyección 3D aún son parciales.

## Recursos
✅ Hojas externas (<link>) con orden de cascada · ✅ <style> inline · ✅
<img> con tamaño natural/ratio + object-fit + alt de error · ✅ SVG externo ·
✅ @font-face con fuentes locales (mismos archivos que la referencia) · ✅
favicon/manifest se ignoran silenciosamente · 🟡 Recursos remotos (política
host/CORS; fetch del runtime declara modo CORS y omite cookies) · 🟡 `<video>`
se dimensiona como caja reemplazada, carga el poster y dibuja controles en el
canvas; no reproduce, los controles no son interactivos y falta la API de medios
completa · ❌ srcset, preload/prefetch

## Animaciones y transiciones (nuevo)
✅ @keyframes con fill-mode (backwards/forwards/both) — las animaciones
terminadas conservan su efecto y **no se reinician** aunque el estilo se
recalcule · ✅ iteration-count/direction (alternate, reverse, alternate-reverse)
· ✅ play-state paused · ✅ Transiciones CSS múltiples (property/duration/delay/timing)
con detección valor-viejo→valor-nuevo antes de invalidar estilos · ✅ Interpolación de
colores, longitudes, transform (matrix), opacity · ✅ Optimización: las
propiedades paint-only (transform/opacity/colores/sombras) no provocan
re-layout; capas blur y sombras cacheadas por versión de estilos.

## Interacción (nuevo)
✅ Hit-test que ignora `visibility: hidden` y `display: none` · ✅
`Element.click()` conforme a DOM §2.4 (click sintético en el propio elemento,
sin hit-test) · ✅ keydown/keyup burbujean hasta el documento (Esc cierra
modal, "/" enfoca búsqueda) · ✅ Sticky offsets coherentes al scroll antes del
paint.
