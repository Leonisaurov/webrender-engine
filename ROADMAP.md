# ROADMAP — Etapas y objetivos

## Decoraciones de gaps en Flexbox y Grid

`row-rule` y `column-rule` pintan las separaciones entre items y líneas sin
cambiar tamaños ni regiones de entrada. Las reglas se desplazan con el
contenido del scrollport. El reftest `flex-gap-decorations-002` coincide en
píxeles con la referencia de WPT.
Grid también corta las reglas junto a los items que abarcan pistas. Los
reftests `grid-gap-decorations-002` y `006` coinciden con sus referencias.
`rule-break` controla los cortes con `none`, `normal` e `intersection`.
`rule-overlap` controla el orden de pintura cuando se cruzan las reglas.
Las listas de ancho, estilo y color se repiten por gap. Grid conserva un
único gap entre pistas activas cuando se colapsan pistas intermedias con
`auto-fit`. Los reftests `grid-gap-decorations-061` a `063` coinciden en
todos los píxeles.
Los patrones `repeat()` de ancho, estilo y color se asignan a los gaps
reales y reservan los extremos para los valores que rodean `repeat(auto)`.
Los alias históricos de `gap` recuperan la separación de las pistas en
cuatro reftests de Grid que ahora coinciden píxel a píxel.
Los shorthands `rule`, `rule-width`, `rule-style` y `rule-color` actúan
sobre ambos ejes. CSSOM comprueba el alineamiento de las listas y
conserva la prioridad de sus longhands inline.
Grid combina `rule-visibility-items` con `rule-break` para recortar reglas
junto a celdas vacías. Seis reftests coinciden con sus referencias.
Multicolumna aplica el mismo filtro a columnas ocupadas. Los grupos de
bloques indivisibles se balancean por separado alrededor de cada spanner y
usan el espacio restante. Coinciden los seis reftests `027` a `032`.

## Gaps de Flexbox con tamaño cruzado automático

Las separaciones entre líneas forman parte del alto medido, incluidas las de
un Flexbox anidado en una columna. Los porcentajes cíclicos usan base cero.
`align-content` reparte el espacio cruzado propio con `space-around`,
`space-evenly` y `normal`, incluso con `wrap-reverse`.
En el viewport móvil de la página de ejemplo, corregir tres gaps reduce la
diferencia de altura de 65,87 px a 0,27 px y la visual del 9,09 % al 0,98 %.
El margen superior exterior de un primer hijo flex o grid colapsa con su
padre de bloque cuando no hay una barrera en el padre.
Los flex de bloque `vertical-lr` con ancho automático resuelven el tamaño a
partir de las líneas o items y completan los 12 rectángulos del WPT `004`.
Los cuatro reftests de gaps flex coinciden también en píxeles tras ajustar la
pintura de rellenos y bordes sólidos rectangulares.

## Anclaje del scroll raíz y anidado

Se conserva la posición de lectura al insertar o quitar contenido anterior.
Las pruebas comparan los offsets, rectángulos y hit testing con Chromium,
además del opt-out por scrollport o subárbol y la supresión por estilo. Los
scrollports anidados conservan el ancla cuando su caja completa se desplaza.
`document.scrollingElement` expone el scroll raíz y el offset se pone al día
en la primera lectura tras una mutación. Un área enfocada y visible tiene
prioridad, incluido su bloque contenedor cuando el foco está en un inline.
En `vertical-lr`, el ajuste sigue `scrollLeft` y el viewport incluye el
desbordamiento de las columnas en su ancho desplazable.
El ajuste se suprime cuando un cambio a o desde `absolute`/`fixed` altera el
flujo del scrollport, incluidos los casos de WPT con overflow intermedio.
La selección de Scroll Snap permite ajustes dentro del rango de un destino
sobredimensionado y conserva el destino activo.

## Filas de Grid con altura indefinida

En escritura horizontal, las filas y gaps porcentuales de Grid se resuelven
contra la altura intrínseca, igual que las columnas de escritura vertical.
El motor ajusta el alto usado de los items a la pista final. La fixture de
WPT confirmó las 288 alturas esperadas.

## Dimensionado de items Grid en escritura vertical

La matriz de Grid vertical pasa 31 configuraciones con dimensiones
porcentuales de celda, padding, márgenes auto, stretch independiente
y spans en ejes invertidos. Las filas de tamaño fijo omiten la medición
intrínseca previa al layout final y permiten agrupar primera y última baseline
con texto, márgenes e items de escritura ortogonal. El tamaño intrínseco de
columnas usa el alto de los items, incluso al distribuir pistas `fr`. Las
filas intrínsecas usan el ancho de las cajas y del texto vertical envuelto.
Las columnas con porcentajes cíclicos y los gaps se resuelven después de
establecer el alto intrínseco del grid.

## Alineación de bloques en escritura vertical

`justify-self` y `justify-items` ajustan y alinean hijos block en el eje inline
vertical. La comparación cubre ambos sentidos de escritura vertical,
márgenes auto, RTL, `self-start/end`, posiciones físicas y overflow seguro.

## Insets de sticky al desplazar la página

El scrollport aplica los insets a los bordes de la caja sticky y conserva los
márgenes para el límite del containing block. Se verificaron Grid, Flexbox y
tablas, scroll raíz y anidado, y desplazamiento horizontal de ida y vuelta.

## CSS Environment Variables

`env()` usa los fallbacks de segmentos cuando falta el dato en una pantalla
continua. Con un perfil plegable suministrado por el embedding, resuelve ambos
segmentos y sus coordenadas. `test:css-environment` compara el caso continuo
y un plegable emulado con Chromium, además de comprobar sintaxis e invalidación.

## Texto visible en campos multilínea

`textarea` compone el placeholder y el valor por líneas con las métricas de
texto del motor. Respeta dirección, alineación y clipping del contenido. En
una página de más de 3800 px, la regresión compara tinta, geometría CSSOM y
hit-testing tras scroll real con rueda a DPR 1 y 2.

## Flexbox vertical dentro del flujo

`inline-flex` vertical limita el tamaño de una fila al alto disponible,
respetando el mínimo intrínseco y los márgenes. Las cajas atómicas en líneas
verticales avanzan por su altura y las columnas de anchos distintos acumulan
su avance horizontal. Seis casos adicionales comparan el contenedor, sus hijos
y el siguiente inline contra Chromium, incluida la geometría de CSSOM.

La comparación suma 48 configuraciones con tamaños intrínsecos de altura,
límites aplicados antes del wrap, texto de escritura mixta y grupos de baseline
en filas y columnas. Se verifican márgenes y padding porcentuales contra el
alto de contenido definido, incluida la geometría que devuelve CSSOM. Las
bases flex definidas se materializan aunque el reparto no cambie su tamaño.
Se verifican min/max-content de bloques verticales anidados, incluida su
geometría dentro del item.
Siguen pendientes las baselines de contenedores anidados
y las contribuciones intrínsecas complejas.

## Actualización de cobertura CSS (2026-12-14)

Flexbox ahora separa `row`/`column` lógicos de los ejes físicos en
`writing-mode:vertical-rl/lr`. Corrige la posición de las cajas de items y
respeta `direction:rtl`, `*-reverse`, márgenes principales, alineación cruzada,
wrapping, `wrap-reverse` y gaps porcentuales en esos ejes. El tamaño automático
de una columna vertical ahora suma las contribuciones max-content de ancho y
los `row-gap`, y una fila vertical sin alto definido ajusta su altura a sus
items. La prueba
`test:css-flex-vertical-writing` compara los rectángulos de los contenedores y
de cada item en veintidós layouts contra Chromium, incluidos anchos y altos
automáticos, auto-márgenes, distribución `align-content`, overflow cruzado
`safe`/`unsafe` y los dos sentidos de escritura vertical. También pasan
`min-content` de ancho y las regresiones de alineación segura, tamaño mínimo
automático y `aspect-ratio` de Flexbox.

Siguen parciales el min/max-content en el otro eje, el shrink-to-fit de
`inline-flex`, los grupos de baseline vertical y los items con escrituras
mezcladas. No se ejecutó la suite completa.

## Actualización de cobertura CSS (2026-12-14)

Grid ahora coloca las pistas en los ejes lógicos para `writing-mode:vertical-rl`
y `vertical-lr`: columnas avanzan por el eje inline y filas por el de bloque.
La comparación focalizada cubre pistas explícitas, spans, auto-placement, gaps,
`direction:rtl`, distribución de pistas y alineación de items con overflow
`safe`/`unsafe` contra Chromium. Las pistas `fr`, los porcentajes y los gaps
porcentuales usan la dimensión correcta cuando el eje tiene un tamaño definido.
El stretch por defecto llena ambos ejes, y los valores de stretch explícitos
actúan sobre el eje correcto para items de escritura horizontal. `height:auto`
crece según las pistas de columna en la combinación verificada.
`test:css-grid-vertical-writing` compara trece layouts y también las cajas de los
contenedores, incluidos
`self-start`/`self-end` según la escritura del item y el fallback seguro ante
overflow. También pasan las regresiones de Grid RTL, complejo, aportes
intrínsecos de columnas y filas, y subgrid anidado.

La comparación `test:css-clearance-margins` verifica diez combinaciones de
`clear:left/right/both/inline-start`, dirección LTR/RTL, márgenes positivos y
negativos, dos floats con alturas distintas, márgenes del float y clearance de
un descendiente. Las cajas de hosts, floats y bloques despejados coinciden con
Chromium.

Esta cobertura vertical sigue parcial: el dimensionado intrínseco, los
porcentajes con eje indefinido, stretch de items de escritura vertical, baseline
y propagación de contribuciones por subgrid aún usan rutas que asumen ejes
físicos horizontales. `typecheck` y build pasan. No se ejecutó la suite completa.

## Actualización de cobertura CSS (2026-12-07)

Flexbox ya compara el overflow de `justify-content` y `align-items` en los ejes
principal y cruzado para `safe`/`unsafe`, incluyendo `row-reverse`, columna RTL
y los bordes `self-start/end`. `align-content` también conserva el offset
negativo de `unsafe center/end` en contenedores multilínea y hace fallback a
inicio para la alineación segura. La prueba focalizada compara once layouts con
Chromium; `test:flex-auto-min-size` y `test:css-flex-aspect-ratio` también pasan.

Los bloques normales ya aplican `justify-self` a sus hijos y resuelven
`justify-items` cuando el hijo conserva `justify-self:auto`. El ancho automático
se ajusta al contenido antes de alinear; `safe/unsafe`, `left/right`, RTL,
`self-start/end`, anchos porcentuales y la prioridad de márgenes auto se comparan
con Chromium en siete layouts. `test:css-float-layout` y
`test:css-writing-mode-blocks` pasan sin diferencias.

El colapso de márgenes conserva los componentes positivos y negativos al
atravesar bloques vacíos, alinea cadenas anidadas de márgenes superiores con su
primer descendiente y propaga márgenes inferiores hasta el contenedor que los
consume. El layout ahora trata `absolute` y `fixed` como barreras de colapso y
respeta las barreras de BFC existentes. `test:css-block-margin-collapse`
compara siete grupos de casos con Chromium; la prueba de floats también pasa.

`overflow-clip-margin` ahora acepta offsets negativos según CSS Overflow 3.
La geometría de recorte es compartida entre pintura y `elementFromPoint()`,
incluye radios elípticos y la excepción de descendientes `fixed`; en
contenedores scroll limita el borde a la caja de padding y aplica solo el
encogimiento normativo. Se cubrieron la expansión por un eje y los insets
negativos, registrando las diferencias del Chromium instalado frente al borrador
vigente.

Verificación: `typecheck`, `build`, `test:features` 187/187,
`test:css-overflow-clip-margin` y `test:css-clip-basic-shapes` pasan. El commit
`98cd9ff` está publicado en `main`.

También se implementó `image(<color>)` de CSS Images 4 como fuente sólida de
imagen. El parser común la expone en fondos, máscaras y `shape-outside`; la
comparación con Chromium verifica composición alfa de fondo/máscara y wrapping
de floats con fuente opaca y transparente. `test:css-image-color` pasa junto
con `typecheck` y build.

En `writing-mode` vertical, los bloques automáticos calculan el ancho desde sus
columnas inline o desde los bloques hijos, respetan `min-width`/`max-width` y
propagan el alto inline disponible por contenedores anidados simples. La
comparación cubre `vertical-rl`, `vertical-lr`, `direction:rtl` y límites de
caja; 20 rectángulos coinciden con Chromium. `test:css-writing-mode-blocks`,
`typecheck` y build pasan.

`text-wrap:balance` ahora planifica líneas con `inline-block` y otros elementos
inline atómicos. Ajusté el límite subpíxel de salto para no dejar que contenido
rebasara el ancho de su línea al colocar elementos atómicos; los cortes
automáticos y balanceados de la prueba focalizada coinciden con Chromium, con
diferencias menores a 0.1 px en anchos. Floats y cortes de emergencia aún usan
el ajuste greedy.

CSS Grid con escritura horizontal ahora ubica sus columnas desde el inicio
lógico en `direction:rtl`, incluida la colocación automática y las áreas que
abarcan varias columnas. `justify-content:start/end` conserva el sentido lógico;
`left/right` conserva el físico; `justify-self:start/end` convierte el sentido y
respeta ambos márgenes; `safe/unsafe` controlan el desbordamiento en los dos
ejes, también cuando los valores llegan por `justify-items`/`align-items`, y
`self-start/self-end` resuelven los dos ejes para items horizontales. Extendí
las comparaciones de overflow con Chromium para combinaciones LTR y RTL.
También eliminé
la segunda aplicación de `left/top` en layouts Grid `absolute`/`fixed`, que
desplazaba dos veces los hijos. Extendí la misma corrección a Flexbox y tablas.
`test:css-grid-rtl` compara doce distribuciones RTL (incluye líneas negativas,
auto-placement por filas/columnas, spans, distribución de tracks, márgenes,
`safe/unsafe` y `self-start/end`) y dos casos LTR contra Chromium;
`test:css-positioned-layout-containers` compara seis
contenedores `absolute`/`fixed` de Grid, Flexbox y tablas con Chromium.
`test:grid-complex`, `typecheck` y build pasan.

`position:sticky` ahora también instala el estado de scroll en contenedores
Grid, Flexbox y tablas. Al desplazarse, se sincroniza `_primaryBox` y las cajas
de sus descendientes con el árbol pintado, para que la geometría de DOM siga la
posición visible. `test:css-sticky-formatting-containers` compara el sticky de
los tres formatos y un hijo en cada uno con Chromium tras scroll raíz y en
scrollports anidados. Cada pasada de layout vuelve a calcular sticky después de
reconstruir el árbol, incluso cuando `@container scroll-state()` provoca una
recascada.

## Actualización de cobertura CSS (2026-12-06)

Esta ronda corrigió la distribución de aportes intrínsecos en spans de Grid,
en columnas y filas, incluidos aportes min-content/max-content y los límites de
crecimiento de `fit-content()`. Se añadieron comparaciones de cinco combinaciones
de filas intrínsecas contra Chromium. La opacidad CSS de grupos SVG ahora se
compone como una capa aislada para conservar el color de las superposiciones.
Los estilos CSS de color y alfa de primitivas `feFlood` y de interpolación de
filtros se copian desde el estilo computado al grafo SVG nativo. Las referencias
CSS `filter:url(...#id)` cargan SVG locales y externos, resuelven rutas relativas
a la declaración ganadora y aplican el efecto al grupo completo; el render se
invalida al terminar la carga externa. `clip-path:url(archivo.svg#id)` también
resuelve `clipPath` externos para cajas HTML y gráficos/grupos SVG 2D; la misma
referencia alimenta pintura y hit-testing. `mask-image:url(archivo.svg#id)` acepta
`<mask>` externos y conserva el modo alfa/luminancia al aplicar la máscara al
grupo CSS. En SVG inline, `mask`/`mask-image` ahora aísla formas y grupos, aplica
referencias locales y externas, y respeta las unidades y el modo alfa/luminancia.
Las funciones CSS `filter()` también se aplican a formas y grupos como unidad
rasterizada; las referencias SVG `filter:url(#id)` en gráficos SVG quedan aparte.

Verificación: `test:features` 186/186; `test:grid-intrinsic-rows`,
`test:grid-intrinsic-spans`, `test:grid-complex` y `test:grid-fit-content`
pasan frente a Chromium; `test:css-svg-group-opacity`,
`test:css-svg-filter-primitive-styles`, `test:css-svg-external-references` (filtros, clip, masks y filter CSS en SVG; hit-testing),
`test:css-svg-3d-depth`, `test:css-svg-filters` y `test:svg-clip-path` cubren opacidad, estilos de
primitivas, proyección, filtros y clipping SVG.
Esta ronda añade patrones SVG para `fill`/`stroke`: `patternUnits` y
`patternContentUnits`, porcentajes, `viewBox`, `patternTransform`, herencia de
atributos/contenido mediante `href`, referencias locales/externas y fallback de
pintura. Los filtros `url(#id)` ahora se aplican a grupos y formas SVG junto con
funciones CSS; el orden y `color-interpolation-filters` siguen la salida de
Chromium en los casos medidos. Las máscaras SVG de CSS aceptan capas de
referencias `<mask>` con modos alfa/luminancia y `mask-composite`. `paint-order`
reordena fill/stroke/markers y hereda en grupos. Se añadieron los longhands SVG
`marker-start/mid/end` y el shorthand `marker`, con `orient`, `markerUnits`,
`viewBox`, referencias `refX/refY`, pinturas `context-fill/context-stroke` y
marcadores para líneas, polilíneas, polígonos y paths. `test:svg-markers`
compara colores y orden de pintura píxel a píxel con Chromium. Otra prueba
confirma que Chromium deja sin pintar marcadores asignados a `<rect>`;
referencias externas y hit-testing de las marcas siguen sin cubrir.

Se verificó `@font-face` con fuentes variables, `size-adjust` y selección de
alternativas por `tech()`. CSS Shapes ya aplica `shape-outside` a círculos,
elipses, `inset()`, polígonos, paths, URLs con alfa y gradientes lineales,
radiales, cónicos, repetidos e `image-set()`/`cross-fade()` raster/SVG/gradiente; diecisiete variantes coinciden con Chromium
dentro de 1 px. Siguen pendientes `image()`, los
intervalos múltiples de polígonos cóncavos y las fuentes de imagen bloqueadas por CORS.

Verificación de esta ronda: `typecheck`, `build`, `test:css-svg-external-references`,
`test:css-svg-filters`, `test:css-svg-filter-primitive-styles`,
`test:css-svg-group-opacity`, `test:svg-clip-path` y
`test:svg-shape-hit-testing` pasan; `test:svg-markers` pasa; `npm test` pasa 152/152 y
`test:features` pasa 186/186. La pintura de patrones, filtros y máscaras
combinadas coincide en las muestras comparadas con Chromium.
La cobertura CSS sigue incompleta; quedan el resto de límites enumerados en
`COMPATIBILITY.md`, incluidas integraciones SVG con efectos simultáneos,
referencias/dependencias de filtro fuera del subárbol y geometrías 3D complejas.

El texto SVG ya pinta tramos `<tspan>` con estilos y posiciones `x`/`y`/`dx`/`dy`,
y recorre paths locales con `<textPath>`, `startOffset` y calibración `pathLength`.
`test:svg-text-tspan` deja 176 píxeles distintos de 76 800 al comparar dos líneas,
una curva y texto anclado con Chromium; `test:svg-external-use` coincide a cero
píxeles al cargar grupos, símbolos y gradientes desde otro archivo SVG. El texto SVG también cubre `textLength`/`lengthAdjust` (`spacing` y `spacingAndGlyphs`), rotación por carácter y paths locales con transforms afines 2D. El hit-testing sigue celdas por glifo; quedan pendientes los contornos de tinta exactos, transforms 3D y paths transformados externos.

## Actualización de esta ronda (fidelidad + optimización)

Corregidos y verificados: reinicio en bucle de animaciones ( ciclo de vida con
estado finished + fill), tick sin recascada por frame + cachés de blur/sombras
(FPS 4→40), colapso de espacios entre elementos inline, medición de botones
(hoja UA `white-space: pre`), bases flex border-box consistentes (solapes y
desbordes), spans de grid, estirado de items grid, calc() con operador `-`
(tokenizer), shorthand `background` multicapa con paréntesis anidados,
ajuste de nombres SVG (linearGradient/viewBox), blur de capa completa,
hit-test de `visibility: hidden`, `Element.click()` sin hit-test, bubbling de
teclado. Resultados: 41/41 unitarias, 13/13 interacciones, diff visual
desktop 29.7→9.94 % / móvil 20.8→13.3 %, FPS 40-41.

Prioridades siguientes (por impacto):
1. Compositor por capas / dirty-rect → 60 fps con animaciones.
2. Half-leading por fragmento (line-height heredado por item) para cerrar el
   drift vertical residual de ±10-30 px en secciones profundas.
3. Más documentos de prueba reales (tablas complejas, formularios largos,
   otros temas oscuros).


Estado al cierre de esta sesión: **etapas 1-6 con recorrido completo y verificación
automatizada** (41/41 unitarias, 13/13 interacciones, comparación visual con 0
errores de JS). El motor renderiza el documento objetivo completo y responde a
todas sus interacciones. Lo que sigue es profundización de fidelidad y alcance.

## Etapa 1 — Infraestructura ✅
- [x] Dos páginas independientes que comparten el documento
- [x] Superficie de renderizado (Canvas 2D con DPR)
- [x] Carga por URL / archivo / portapapeles
- [x] Arquitectura modular (14 módulos con fronteras claras)
- [x] HTML parser con máquina de estados + tree builder tolerante
- [x] DOM propio con las APIs esenciales

## Etapa 2 — Primer renderizado real ✅
- [x] CSS parser completo (reglas, at-rules, shorthands)
- [x] Cascada (origen/importancia/especificidad/orden) + herencia
- [x] Box model + flujo de bloques + colapso de márgenes
- [x] Texto medido y compuesto en líneas
- [x] Paint engine con orden de pintura

## Etapa 3 — CSS moderno ✅
- [x] Selectores avanzados (atributos, combinadores, nth-*, :not/:is)
- [x] Flexbox completo · [x] Grid (auto-fill, minmax, fr, spans)
- [x] Positioning static/relative/absolute/fixed/sticky
- [x] Media queries con re-evaluación en resize
- [x] Pseudoelementos ::before/::after
- [x] Variables CSS · [x] Transiciones · [x] @keyframes
- [x] Sombras, gradientes, overflow, fuentes @font-face

## Etapa 4 — JavaScript ✅
- [x] Runtime QuickJS WASM aislado con límites de recursos
- [x] Bindings DOM (document, elementos, classList, style, dataset, formularios)
- [x] Eventos con captura/bubbling y acciones por defecto
- [x] Manipulación dinámica con re-render (mutaciones → relayout)
- [x] Timers + requestAnimationFrame + promesas
- [x] Interacciones reales verificadas (13/13)

## Etapa 5 — Compatibilidad avanzada ✅ (núcleo)
- [x] SVG inline y externo (paths, arcos, gradientes, texto)
- [x] Imágenes con object-fit y tamaño natural
- [x] Fuentes externas compartidas con la referencia
- [x] Animaciones/transiciones activadas por CSS y JS
- [x] Gestión de errores aislada por origen (parser/CSS/layout/pintura/JS)
- [ ] Mejoras pendientes: ver "Siguiente horizonte"

## Etapa 6 — Pruebas de fidelidad ✅
- [x] Comparación automatizada contra Chromium (pixelmatch + MAE + regiones)
- [x] Pruebas unitarias y de interacción automatizadas en navegador real
- [x] Documento distinto al original soportado (carga por URL/archivo/portapapeles)
- [x] Problemas conocidos documentados

## Siguiente horizonte (prioridad sugerida)

### Fidelidad
1. **Botones inline-flex**: terminar el trazado del shrink-to-fit (STATUS.md,
   problema abierto 1) — es el defecto visual más visible.
2. **Métrica de líneas**: ajustar el modelo de half-leading/baseline al
   comportamiento exacto de Chromium para reducir el diff de texto.
3. **box-shadow inset** y **text-shadow múltiple**.
4. **Repeating gradients** y `conic-gradient`.
5. **Flotantes (float/clear)** con wrapping de líneas.
6. **Distribución de texto justificado** real.

### Alcance
7. **Módulos ES** con imports (variante asyncify de QuickJS o precarga).
8. **fetch()** con base URL del documento y CORS del anfitrión.
9. ~~**Selectores :has()**~~ ✅ implementado (recascada completa al mutar el DOM).
10. **Invalidación de estilos por subárbol** en vez de global (rendimiento).
11. **Custom properties heredadas reactivas** por nodo (registro estilo Houdini-lite).
12. **Tabla fija** (table-layout: fixed) y colapso de bordes real.

### Robustez
13. **Fuzzing del parser HTML/CSS** con documentos rotos.
14. **Perfiles de rendimiento** (tiempos por fase en la UI ya existen; añadir
    grafo de llama por módulo).
15. **Más documentos de prueba** (blog, dashboard de datos, landing minimalista)
    para impedir sobreajuste al documento original.
