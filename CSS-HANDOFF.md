# Traspaso: cobertura CSS

## Continuación (2026-12-14)

Se añadió soporte de colocación Grid en los ejes lógicos para `vertical-rl` y
`vertical-lr`: pistas explícitas, spans, auto-placement, gaps, RTL, distribución
de tracks, pistas `fr`/porcentuales y gaps porcentuales con dimensiones
definidas, stretch por defecto en ambos ejes y stretch de un eje para items con
escritura horizontal, `height:auto` desde tracks de columna y alineación
`safe`/`unsafe`. La comparación `test:css-grid-vertical-writing` compara trece
layouts y las cajas de los contenedores con Chromium; incluye
`self-start`/`self-end` según la escritura del item y fallback seguro ante
overflow. También pasaron las regresiones Grid RTL, complejo, intrinsic
spans/rows y nested subgrid.
`typecheck` y build pasaron.

También se añadió `test:css-clearance-margins`: diez comparaciones de los
bordes de floats y cajas despejadas con Chromium, con márgenes positivos y
negativos, valores `clear` lógicos en LTR/RTL, ambos lados y descendientes. Pasó;
el soporte de clearance vertical y sus interacciones con fragmentación siguen
parciales.

Esto no completa Grid vertical. Sus contribuciones intrínsecas, porcentajes con
ejes indefinidos, stretch de items de escritura vertical, baseline y propagación
de subgrid todavía necesitan adaptar tamaños físicos a los ejes lógicos. Seguir
desde `COMPATIBILITY.md`; conservar el
criterio de no marcar CSS completo mientras queden apartados parciales. No se
ejecutó la suite total en esta continuación.

Fecha: 2026-12-14. Repositorio: `Leonisaurov/webrender-engine`.

## Estado

La cobertura CSS **no está completa**. `COMPATIBILITY.md` es el inventario de referencia y conserva las marcas parciales y pendientes. `ROADMAP.md` registra las mejoras recientes. El siguiente chat debe continuar implementando CSS estándar, comparar con Chromium y actualizar esos dos documentos; no declarar 100% mientras el inventario siga mostrando brechas.

Una corrida concurrente de `npm test` falló en dos pruebas de SVG. El motor
ya había marcado `ready`, pero la suite mide imágenes y documentos SVG que
se asientan después. El harness ahora espera `readyState:complete` con un
límite de 60 segundos. La repetición dio 152/152. En el bloque reciente de
decoraciones también pasaron 187/187 funcionalidades y 13/13 interacciones.

## CSS Gaps en Flexbox y Grid

`test:css-flex-gap-decorations` reproduce separadores ausentes con un flex de
dos líneas. Verifica el color sobre las líneas, la prioridad de `row-rule`
en la intersección, el recorte tras `scrollTop:30`, la dirección RTL en
`vertical-lr`, las cajas de los items y `elementFromPoint()`. También
comprueba el shorthand, sus longhands computados y el descarte de valores
inválidos. Aurora y Chromium coincidieron píxel a píxel con la referencia de
`flex-gap-decorations-002`. Pasaron build, typecheck, Flexbox vertical,
gaps y multicolumna. El pintor usa segmentos relativos a cada caja para que
una decoración siga al elemento al colocarlo o desplazar su contenido.
`test:css-grid-gap-decorations` pasó de 3/13 a 13/13 muestras, con RTL
vertical y spans transparentes en ambos ejes. La decoración se interrumpe
en el área que cruza pistas, hasta el borde del gap perpendicular. El hit
test sigue identificando el item que abarca la cuadrícula. Cero píxeles
distintos frente a Chromium y sus referencias en WPT `grid-gap-decorations-002`
y `006`. Pasaron las matrices de Grid RTL y vertical.

`rule-break` y sus longhands controlan los cortes con `none`, `normal` e
`intersection`. El shorthand inline expande ambos longhands, conserva
prioridad y devuelve el valor al usar `removeProperty()`. Pasaron los 33
casos de parseo, CSSOM computado y expansión de WPT tanto en Aurora como en
Chromium. `grid-gap-decorations-007` coincide con su referencia en todos los
píxeles. En Flexbox, `009` y `010` coinciden en las máscaras de color de las
reglas y quedan 559 píxeles distintos fuera de ellas en cada fixture.
`rule-overlap` permite pintar la columna encima de la fila, incluido el caso
de un ancho de regla mayor que el gap. Las reglas entre items flex terminan
en el borde de su línea. En `grid-gap-decorations-023` coincide toda la
imagen y en `flex-gap-decorations-012` coinciden las máscaras coloreadas de
las reglas. Esta última fixture conserva 553 píxeles distintos en otros
elementos. Las regresiones de texto de `textarea` y `border-image` pasaron.

Los shorthands por eje y los longhands de ancho, estilo y color admiten
listas separadas por comas. Las listas se repiten de forma independiente y
todos los segmentos de un mismo gap conservan su posición en la secuencia.
La regresión de Flexbox recorre la secuencia en RTL. Grid conserva un único
gap entre pistas activas cuando colapsa pistas intermedias con `auto-fit` y
elimina los gaps de los extremos. Los reftests `grid-gap-decorations-061`,
`062` y `063` pasaron de 1600, 4000 y cero píxeles distintos a cero en los
tres frente a Chromium y sus referencias.
[CSS Gaps §3](https://www.w3.org/TR/css-gaps-1/#gap-decorations) ·
[CSS Grid §11.1](https://www.w3.org/TR/css-grid-2/#auto-repeat) ·
[WPT](https://wpt.live/css/css-gaps/grid/grid-gap-decorations-061.html).

`repeat(<integer>|auto, …)` conserva la lista en CSSOM computado y asigna
valores por índice sin expandir en memoria el número de repeticiones. En
Flexbox la secuencia continúa entre líneas y en Grid cuenta los gaps
colapsados como una unidad. Los alias históricos `grid-gap`,
`grid-row-gap` y `grid-column-gap` comparten la cascada, la geometría y la
consulta CSSOM de los nombres actuales. En WPT `grid-gap-decorations-048`
a `051` faltaban los 10 px de `grid-gap` y las decoraciones. Cada imagen
tenía 99150 píxeles distintos. Con las dos correcciones, las cuatro
coinciden en todos los píxeles con Chromium y la referencia. Pasaron
Flexbox vertical, Grid vertical y saltos multicolumna. En 212 aserciones
WPT de longhands por eje, Aurora pasó 204 y Chromium pasó todas. Las ocho
diferencias corresponden a serialización de `color-mix()` y a colores
relativos, que producen un valor incorrecto.
[CSS Gaps §2.4](https://www.w3.org/TR/css-gaps-1/#gap-legacy) ·
[CSS Gaps §4.5](https://www.w3.org/TR/css-gaps-1/#lists-repeat) ·
[WPT](https://wpt.live/css/css-gaps/grid/grid-gap-decorations-048.html).

`rule`, `rule-width`, `rule-style` y `rule-color` expanden ambos ejes.
CSSOM reconstruye los shorthands solo si coinciden la estructura de las
listas, las prioridades inline y los valores de ambos ejes cuando
corresponde. Las 219 aserciones de WPT ejecutadas sobre sintaxis, CSSOM y
prioridad coincidieron con Chromium. En `flex-gap-decorations-019`,
ambos pintaron los mismos 10000 píxeles verdes en el cuadrado y cero
rojos. Quedan 729 píxeles distintos en el texto de esa imagen y faltan
offsets, interpolación y fragmentación en el módulo.
[CSS Gaps §4.8](https://www.w3.org/TR/css-gaps-1/#serialization) ·
[WPT](https://wpt.live/css/css-gaps/flex/flex-gap-decorations-019.html).

Grid aplica `rule-visibility-items` a las celdas vecinas de cada gap.
`around` requiere ocupación de un lado y `between` de ambos. Los segmentos
ocultos incluyen los cruces adyacentes y conservan la secuencia de valores
de la regla. Los seis reftests `054` a `057`, `064` y `065` tenían entre
1200 y 5016 píxeles distintos. Ahora coinciden con Chromium y la referencia.
Pasaron las 43 aserciones de sintaxis y CSSOM.
[CSS Gaps §3.4](https://www.w3.org/TR/css-gaps-1/#visibility) ·
[WPT](https://wpt.live/css/css-gaps/grid/grid-gap-decorations-054.html).

Multicolumna cuenta fragmentos por columna al pintar reglas. `normal`
y `between` requieren dos columnas ocupadas y `around` requiere una.
Los grupos de bloques indivisibles que preceden a un spanner se balancean
por separado. La altura del último grupo se limita al espacio restante,
lo que permite las columnas de desbordamiento que corresponden. Las reglas
continuas cruzan los spanners y `all` extiende las reglas de columnas de
desbordamiento a todo el alto disponible. `test:multicol-breaks` iguala
los rectángulos y todos los píxeles de Chromium en los casos añadidos.
Los WPT `multicol-gap-decorations-027` a `032` pasaron de 1575–11600
píxeles distintos a cero en las seis imágenes. `035` conserva 1160
píxeles distintos y usa `column-height`, `column-wrap` y reglas de fila,
que siguen pendientes junto con el balance completo de grupos fragmentables.
En la repetición general de este bloque pasaron 152/152 pruebas unitarias,
187/187 funcionalidades y 13/13 interacciones.
[CSS Multicol §8.1](https://www.w3.org/TR/css-multicol-2/#cf) ·
[WPT](https://wpt.live/css/css-gaps/multicol/multicol-gap-decorations-027.html).

## Flexbox, gaps entre líneas y desfase móvil

Al calcular el tamaño cruzado automático, una base de porcentaje ausente
anulaba también el gap fijo. Faltaban 14,4 px entre botones, 22,4 px entre
filas de estadísticas y 28,8 px al medir el flex anidado de logotipos. Los
porcentajes cíclicos del eje cruzado ahora usan base cero y se conserva la
parte fija de `calc()`. `test:css-flex-wrap-gaps` pasó de 1/5 a 5/5, incluidos
RTL, `wrap-reverse`, flex anidado y porcentaje con alto definido. Pasaron
typecheck, build, Flexbox vertical y la matriz de alineación segura.

En el recorrido completo con rueda de `/target/index.html?static=1`, el
viewport móvil de Chromium de escritorio de 375×812 a DPR 2 pasó de 9,09 % a
0,98 % de píxeles distintos en 19 posiciones. La altura de Aurora pasó de
12258,13 a 12323,73 px y la de Chromium fue 12324 px. Las fixtures WPT
`flexbox-column-row-gap-001`, `002` y `003` coincidieron en sus 14 rectángulos
cada una tras corregir `align-content`. Se usa la dimensión cruzada resuelta
del flex para distribuir líneas, se añaden los espacios laterales de
`space-around` y `space-evenly` y `normal` actúa como `stretch`. Se eliminó
el cálculo repetido de la distribución principal antes de medir las líneas.
La regresión ampliada pasó de 5/9 a 9/9. En la fixture `004`, el margen de
20 px del primer flex se acumulaba con el margen de 8 px del body. Tras
corregir el colapso del margen exterior de flex, grid y bloques con borde,
coincidieron 8 de 12 rectángulos. La corrección del ancho automático en
`vertical-lr` completa los 12. Una fila con `column-gap:10%` usa el alto
resuelto de 100 px y envuelve dos items de 50 px en dos columnas. Una
columna con `row-gap:20%` y ancho automático conserva un ancho de 100 px
porque ese porcentaje es cíclico. La matriz vertical alcanza 50 casos.
Pasaron las matrices de colapso de márgenes, clearance y Scroll Anchoring.
Las cuatro fixtures contrastadas con sus referencias suman 54 rectángulos
iguales. Los 328 y 656 píxeles distintos de `001` y `003` venían del suavizado
de bordes con origen fraccionario. El ajuste de los bordes sólidos y sus fondos
a la cuadrícula de píxeles CSS deja los cuatro reftests con cero diferencias.
`test:css-solid-box-pixels` pasó de 84 y 521 píxeles distintos a cero en DPR
1 y 2 y conserva `getBoundingClientRect().left` en 12,5 px.
[CSS Gaps §2.3](https://www.w3.org/TR/css-gaps-1/#gap-percent) ·
[WPT de gaps flex](https://wpt.live/css/css-flexbox/flexbox-column-row-gap-001.html).

En dos pares alternados de la página estática móvil, con tres muestras de
layout y pintura en cada carga, los promedios de las medianas por carga tras
el cambio de gaps fueron 62,1 → 66,6 ms de layout y 81,6 → 60,6 ms de pintura.
Cuatro posiciones de scroll con pintura pasaron de 1460,1 a 1536,2 ms.
El canvas visible con el motor listo pasó de 5328 a 3570 ms y el heap JS de
58,7 a 69,4 MiB. La dispersión entre las dos cargas deja sin resolver la
atribución de estos cambios y la medición de memoria en estado estable.

## CSS Scroll Anchoring en el viewport y scrollports anidados

Al insertar 48 px antes del ancla, Aurora saltaba 48 px en pantalla. Al
retirar una caja anterior de 70 px, el comienzo del ancla salía del viewport.
`test:css-scroll-anchoring` comprueba que `scrollY` pasa de 670 a 718 y de
670 a 600, respectivamente, y que el ancla sigue en `top: 0` con hit testing
correcto. Otras cuatro variantes cubren opt-out raíz y de subárbol, supresión
por cambio de margen y offset cero. Valida la cascada y CSSOM cuando hay
valores inválidos en hojas, estilos inline y sustitución de `var()`.
Se selecciona un ancla del layout previo y se aplica su delta después de
estabilizar las consultas de contenedor. Los cinco casos anidados amplían la
matriz a once. Cuando crece 47 px la caja anterior, `scrollTop` pasa de 455 a
502 y el texto conserva la posición relativa a un scrollport que puede moverse
38 px a la vez. La primera lectura de `scrollTop` o `window.scrollY` actualiza
el layout. Se añadió `document.scrollingElement` para CSSOM View.
La matriz llega a quince casos con el foco. Un editable visible conserva el
ancla incluso si otro bloque visible aparece antes. El foco inline usa su
ancestro con caja y un subárbol con `overflow-anchor:none` conserva el opt-out.
Para un foco no editable, la especificación mantiene la prioridad. Aurora ajusta
48 px en ese caso y Chromium 156 limita la prioridad al foco editable.
Aurora y Chromium pasaron ocho subpruebas originales de WPT en un harness local,
incluidas `focus-prioritized`, `scroll-padding-affects-anchoring` y
`reading-scroll-forces-anchoring`. Cuatro casos en `vertical-lr` amplían la
matriz a diecinueve. En el viewport, `scrollLeft` era 0 porque el ancho del
documento omitía el desbordamiento de las columnas. Con un desplazamiento
inicial de 450 px y 47 px de crecimiento, el offset pasa a 497 px y el ancla
conserva su posición. En el scrollport LTR y RTL pasa de 455 a 502 y el
crecimiento solo en el eje inline deja el offset intacto. Pasaron typecheck,
build y las matrices de Grid y Flexbox vertical. Las suites generales de este
bloque pasaron con 152/152 unitarias, 187/187 de funcionalidades y 13/13 de
interacción, sobre el build con anclaje raíz y anidado.
Pendientes el eje de bloque invertido, la coincidencia activa de búsqueda y
otros casos de selección, fragmentación y ajuste.
[CSS Scroll Anchoring §2](https://www.w3.org/TR/css-scroll-anchoring-1/#description) ·
[WPT](https://wpt.live/css/css-scroll-anchoring/).

La matriz llega a 23 casos con la supresión por `position`. Una caja de 50 px
salía del flujo en una fixture de WPT y el offset de Aurora cambiaba de 200 a
175. Ahora permanece en 200, igual que Chromium. Los cambios entre dos modos
en flujo o entre dos modos fuera de flujo conservan el ajuste. Un ancestro con
`overflow:hidden` sin contenido desbordado permite examinar sus descendientes.
Pasaron cinco subpruebas de `position-change-heuristic`,
`position-change-heuristic-in-nested-scroll-box` y `exclude-fixed-position`.

La matriz llega a 26 casos con Scroll Snap. Un snap en el eje inline deja
actuar al anclaje en el eje de bloque. Dentro del rango libre de un destino
sobredimensionado, `scrollTop` pasa de 455 a 502, como en Chromium. Para un
delta que queda fuera del rango válido del mismo destino, Aurora conserva 455
según la restricción de re-snap de CSS Scroll Anchoring §2. Chromium 156 llega a
575 en esa fixture.

## Recorrido con rueda de la página de ejemplo

Se recorrió `/target/index.html?static=1` con eventos de rueda CDP desde el
inicio hasta el final. El escritorio Chromium de 1440×900 a DPR 1 dio 0,97 %
de píxeles distintos en 11 posiciones. El viewport móvil de Chromium de
escritorio de 375×812 a DPR 2 dio 9,09 % en 19 posiciones, con altos de
12324 px en Chromium y 12258,13 px en Aurora. Se revisaron las capturas desde
la cabecera sticky hasta el pie. Android sigue pendiente de un dispositivo o
emulador disponible.

## Filas y gaps cíclicos de Grid horizontal

Las filas porcentuales de un grid horizontal con alto indefinido se miden
como `auto`. Una segunda pasada resuelve pistas y gaps contra el alto
intrínseco, conserva el alto del contenedor y puede encoger items con stretch.
Se comprueban también un item porcentual, filas flexibles indefinidas y
`minmax(0, 1fr)` con alto definido. La regresión de filas intrínsecas conserva
las cinco comparaciones de spans y añade seis casos de dimensionado.

En un harness local con la fixture y la fuente Ahem originales, Aurora y
Chromium coincidieron con los 288 atributos `data-expected-height` del
[WPT de porcentajes en filas con altura indefinida](https://wpt.live/css/css-grid/grid-definition/grid-percentage-rows-indefinite-height-001.html).
Pasaron typecheck, build, Grid complejo y la matriz vertical.

## Porcentajes cíclicos en columnas de Grid vertical

La matriz pasa 31 configuraciones. En un eje inline con alto indefinido, la
primera pasada trata las pistas porcentuales como `auto` y conserva solo
la parte fija de los gaps. La segunda calcula las pistas y gaps contra el
alto intrínseco. Las pruebas comparan dimensiones, `minmax()` con `fr` en
RTL, overflow, `scrollHeight` y el desplazamiento del item. Pasaron también
Grid complejo y subgrid anidado. Referencias
[CSS Grid §7.2.1](https://www.w3.org/TR/css-grid-2/#track-sizes) y
[WPT porcentajes con altura indefinida](https://wpt.live/css/css-grid/grid-definition/grid-percentage-rows-indefinite-height-001.html).

## Filas intrínsecas de Grid vertical

La matriz pasa 28 configuraciones. Las filas `min-content` y `max-content`
usan el ancho físico del item. La medición pasa el alto de su área, cuenta
las columnas de texto envuelto y aplica los márgenes y padding de la caja.
Pasaron typecheck, build, Grid vertical y la comparación de filas
intrínsecas. Quedan los casos de pistas cíclicas y las contribuciones de
subgrids con ejes mezclados.

## Columnas intrínsecas y flexibles de Grid vertical

Cuatro comparaciones nuevas elevan la matriz a 25 configuraciones.
`min-content`, `max-content` y `fr` usan el aporte de altura. Con una fila
definida, el sondeo de un item ortogonal usa el ancho real de la fila.
Pasan typecheck, build, Grid vertical, las comparaciones de spans y filas
intrínsecas y Flexbox vertical. Restan los aportes de ancho para filas
intrínsecas verticales, la retroalimentación entre ambos ejes y subgrid.
Se contrastaron [CSS Grid §12.5](https://www.w3.org/TR/css-grid-2/#algo-content)
y [§12.7](https://www.w3.org/TR/css-grid-2/#algo-flex-tracks).

Al reanudar en `ec07bb4`, los informes de las ejecuciones estándar
confirmaron `npm test` 152/152 y `test:features` 187/187.

## Contribuciones intrínsecas de bloques verticales anidados

En una fila Flexbox vertical, un bloque anidado con alto automático podía
aportar el alto artificial del sondeo: 100 000 px para max-content o cero
para min-content. El motor toma la extensión de líneas y descendientes en
flujo antes de aplicar los límites de altura. La matriz Flexbox pasa 48
casos y comprueba todo el contenedor, sus hijos y los bloques anidados.
Pasan las regresiones de Grid vertical y alineación de bloques.

## Baseline de Grid vertical

La matriz pasa 21 configuraciones. Las tres nuevas comparan primera y
última baseline en filas verticales de tamaño fijo, con márgenes, texto y
síntesis para un item de escritura ortogonal. Se comparte el cálculo de la
baseline vertical con Flexbox. Restan baselines con spans, dimensionado
intrínseco de pistas y exportación de baselines de contenedores anidados.
Consultados los WPT
[grid-align-baseline-vertical](https://wpt.live/css/css-grid/alignment/grid-align-baseline-vertical.html)
y [grid-align-baseline-vertical-mixed](https://wpt.live/css/css-grid/alignment/grid-align-baseline-vertical-mixed.html).

## Grid vertical con celdas y spans de tamaño definido

`test:css-grid-vertical-writing` pasa 18 configuraciones. Ahora compara
porcentajes de width, height y box model contra su celda, stretch independiente
de items verticales, márgenes auto y spans por filas y columnas en
`vertical-rl` con RTL. Pistas fijas evitan un layout preliminar. Pasan también
Grid RTL, Grid complejo y subgrid anidado. Restan los aportes intrínsecos con
pistas indefinidas y las baselines de Grid vertical.

## Alineación de bloques en escritura vertical

`test:css-block-justify-self` suma dos matrices verticales en `vertical-rl`
y `vertical-lr`. Verifica `justify-self` y `justify-items` en hijos block con
un eje inline definido, incluidos ajuste al texto, RTL, márgenes auto,
`self-start/end` y overflow seguro e inseguro. También pasa la regresión
de flujo de bloques vertical. Siguen pendientes flujos verticales mixtos
con floats o fragmentación.

## Insets sticky y verificación de suites

La suite unitaria instrumentada completó 152/152. Una ejecución instrumentada
de `test:features` completó 186/187 y expuso un error en los insets de sticky
con márgenes. Chromium colocaba los bordes horizontales a 10 y 1380 px en
un viewport de 1440 px, frente a 15 y 1373 px en el motor. La corrección
aplica los insets del scrollport al border-box, según
[CSS Positioned Layout §3.4](https://www.w3.org/TR/css-position-3/#sticky-pos).
Pasan la comparación focalizada de sticky y la de `@container scroll-state()`.
Después de la corrección, el segundo diagnóstico completó 187/187 en
`test:features`. El recorrido interactivo del documento de ejemplo completó
13/13 comprobaciones, incluidas pestañas, acordeón, formulario y navegación.
Los casos de insets en ambos lados con restricciones incompatibles siguen
pendientes.

## Rendimiento de la página de ejemplo

Se usó la misma copia local de `/target/index.html?static=1` para comparar
`7becb99` con el build que incluía la corrección de texto y la del box model.
Cada perfil tuvo una carga y cinco muestras de layout, pintura y scroll
con pintura. La memoria indica heap de JS tras GC, en MiB. Este muestreo
no aísla el coste de cada commit.

| Perfil | Primer render visible (ms) | Layout (ms) | Pintura (ms) | Scroll y pintura (ms) | Heap JS (MiB) |
|---|---:|---:|---:|---:|---:|
| 1440 × 900, DPR 1 | 5301 → 3796 | 41,9 → 43,3 | 27,2 → 21,8 | 409,9 → 401,8 | 22,87 → 21,86 |
| 375 × 812, DPR 2 | 3533 → 3913 | 51,5 → 60,6 | 16,3 → 14,3 | 409,5 → 381,0 | 22,25 → 21,13 |

## CSS Environment Variables

Se corrigió la definición artificial de un segmento `0 0` en una pantalla
continua. La prueba compara Chromium en un viewport de 900 px sin bisagra
y con una bisagra vertical de 20 px después de 390 px. Verifica fallback de
segmento y barra de título, índices equivalentes, sintaxis inválida, fallback
vacío y valores inválidos en tiempo de cómputo. Pasaron typecheck, build
y `test:css-environment`. Consulta
[CSS Environment Variables §2.3](https://www.w3.org/TR/css-env-1/#viewport-segments)
y [WPT css-env](https://github.com/web-platform-tests/wpt/tree/master/css/css-env).
El inventario añade módulos pendientes que no tenían entrada propia.
Con un harness local mínimo, Chromium y el motor aprobaron las 16 aserciones
de los WPT de fallback multiparámetro y sustitución, usando sus declaraciones
y pruebas de valores computados.

## Texto visible en campos multilínea

El recorrido de `/target/index.html` localizó un placeholder de formulario
parcialmente invisible al final de la página. El pintor anterior trazaba la
cadena completa en una sola línea, incluso cuando Chromium la envolvía.
La regresión `test:css-textarea-placeholder` verifica la tinta de dos líneas y
el recorte de un campo de poca altura, la cabecera sticky, la geometría
`getBoundingClientRect()` y el hit-test después de 1800 px de rueda. Pasó
en Chromium de escritorio con DPR 1 y 2. Antes faltaban los 515 píxeles
de tinta medidos en la segunda línea LTR y los 524 de la segunda línea RTL.
La prueba cubre ese fallo reproducible. La visibilidad general de texto en
sitios arbitrarios requiere más recorridos.

La comparación de la página de ejemplo recorrió hasta el final con 11
capturas de escritorio (1440 × 900) y 19 de viewport móvil de escritorio
(375 × 812), ambas a DPR 1. La diferencia total fue 0,97 % y 9,20 %,
respectivamente. Persisten diferencias de posición y tamaño entre secciones
del viewport móvil. Cloud carece de dispositivo o emulador Android disponible.

## Flexbox vertical dentro del flujo

Checkout `work` sincronizado con `origin/main` en `a08db2c` al iniciar.
Se corrigieron el ajuste al contenido de filas `inline-flex` con wrap, los
márgenes de cajas atómicas RTL y el avance de columnas con anchos distintos.
`test:css-flex-vertical-writing` compara 28 configuraciones, seis de ellas dentro
del flujo y también verificadas con `getBoundingClientRect()`. Se contrastaron
[CSS Flexbox §9.9](https://www.w3.org/TR/css-flexbox-1/#intrinsic-sizes) y
[WPT css-flexbox](https://github.com/web-platform-tests/wpt/tree/master/css/css-flexbox).
En el commit base pasaron typecheck, build y las 22 comparaciones existentes.
`npm test` y `test:features` se acotaron a 110 s cada una y expiraron con código
124. La última línea de `test:features` fue la prueba de `@container style()`,
inmediatamente antes del bloque de `@scope`.

## Flexbox con base definida

La matriz suma 46 configuraciones. Una base definida prevalece sobre el
tamaño preferido cuando el reparto conserva esa base, incluidos una fila
vertical, una columna vertical y una fila horizontal con base cero.
`typecheck`, build, la matriz vertical y las pruebas de ratio y tamaño mínimo
automático pasan. Las bases intrínsecas siguen en el inventario parcial.

## Porcentajes del box model en Flexbox vertical

La comparación pasa 43 configuraciones. Tres casos verifican que los
márgenes y paddings porcentuales toman el alto del área de contenido cuando
el eje inline del contenedor es vertical y definido. Incluyen un item de
escritura horizontal, `box-sizing:border-box`, rectángulos y valores usados
de márgenes y padding en `getComputedStyle()`. Los porcentajes cíclicos y
los ejes indefinidos requieren pruebas adicionales.

## Baseline en columnas verticales

La comparación suma 40 configuraciones. Tres casos comprueban la síntesis y
la alineación por baseline de columnas en `vertical-lr` y `vertical-rl`, con
`direction:rtl` y `wrap-reverse`, y un grupo que mezcla texto horizontal con
un item vertical. Se aislaron las reglas de la fixture de las de la página
de ejemplo. Siguen pendientes las baselines exportadas de contenedores
anidados y las combinaciones avanzadas de escrituras mixtas.

## Altura intrínseca y baseline en filas verticales

`test:css-flex-vertical-writing` pasa 37 configuraciones en Chromium 156.
Los casos nuevos cubren `height:min-content/max-content`, límites intrínsecos
antes del wrapping, `align-content:normal` con tamaño cruzado definido, un item
de escritura horizontal junto con otro vertical, y primera y última baseline
por síntesis central o alfabética. Se contrastaron
[CSS Flexbox §9.4 y §9.9](https://www.w3.org/TR/css-flexbox-1/#layout-algorithm),
[CSS Box Alignment §9](https://www.w3.org/TR/css-align-3/#baseline-rules)
y el WPT [baseline-synthesis-vert-lr-line-under.html](https://wpt.live/css/css-flexbox/baseline-synthesis-vert-lr-line-under.html).
El alcance pendiente incluye contribuciones anidadas con porcentajes,
baselines exportadas por contenedores anidados y baselines de columnas.
`typecheck`, build y la prueba vertical pasaron. La prueba focalizada de
`@scope` también pasó. Al pausar los dos Chromium huérfanos de las suites
acotadas, sus pilas estaban en pintura de contextos de apilado e interpolación
de transforms de animación. Esto no confirma la causa del atasco.

## Continuación anterior

Flexbox ya mapea `row` y `column` a los ejes físicos de `vertical-rl/lr`, con
`direction`, reversa, wrapping, alineación, auto-márgenes y porcentaje de gaps.
El max-content de ancho para columnas verticales suma items y row-gaps; las
filas verticales sin altura especificada crecen con sus items.
`tests/css-flex-vertical-writing.mjs` compara veintidós configuraciones y
todas las cajas de items contra Chromium, con distribución y overflow seguro de
líneas. El min/max-content en el otro eje, `inline-flex` shrink-to-fit, los
grupos de baseline vertical y los items de escritura mixta aún necesitan
implementación y comparación.

## Trabajo publicado en esta ronda

- `7f36ffe` — `justify-self` de Grid RTL: `safe/unsafe`, `self-start/end`, tracks implícitos y auto-placement comparados con Chromium.
- `2355501` — `align-items`/`align-self` de Grid: overflow seguro e inseguro en ambos ejes.
- `7963826` — Flexbox: overflow `safe/unsafe` en alineación principal, cruzada y multilínea; reverse, RTL y bordes propios del item.
- `0ea85ae` — bloques normales: `justify-self`/`justify-items`, ancho automático ajustado al contenido, LTR/RTL, márgenes y overflow.
- `b4c8355` — colapso de márgenes de bloque a través de cajas vacías y cadenas anidadas; `absolute`/`fixed` ahora actúan como barreras de colapso.
- Flexbox en escritura vertical: mapeo lógico a ejes físicos, tamaños automáticos, `min-content`, gaps porcentuales, auto-márgenes, reversa, wrapping, distribución y overflow de líneas; veintidós layouts comparados con Chromium.

Los commits anteriores de esta línea incluyen correcciones de sticky en Grid, Flexbox y tablas, inset duplicado de hijos posicionados y tracks RTL implícitos; ver `git log --oneline`.

## Verificación histórica hasta a08db2c

Pasaron `typecheck`, build, `test:css-flex-vertical-writing` (veintidós layouts),
`test:css-flex-safe-alignment`, `test:flex-auto-min-size`,
`test:css-flex-aspect-ratio`, la comparación de margen de bloque (diez casos)
y las comparaciones focalizadas de escritura vertical de bloques, Grid
complejo/RTL/vertical, Grid intrínseco, subgrid, sticky y scroll state. No se
ejecutó `npm test` completo.

Ejecuciones anteriores de `npm test` y `npm run test:features` no terminaron: Chromium mantuvo CPU alta y se detuvieron. Ninguna debe citarse como aprobada; en esta ronda no se ejecutó la suite completa.

## Pendientes claros

- Colapso de márgenes todavía marcado parcial en `COMPATIBILITY.md`: ampliar clearance, floats y fragmentación, además de comprobar interacciones de márgenes vacíos y escapes en todo el flujo.
- Grid aún marca parciales las interacciones complejas de pistas implícitas y `writing-mode` vertical. Extender las comparaciones de alineación Grid fuera de escritura horizontal.
- Flexbox aún requiere contribuciones intrínsecas de altura con contenido, grupos de baseline e items con `writing-mode` mixto.
- `@container`, `@scope`, CSS Nesting, SVG 3D, texto vertical y otras áreas parciales siguen detalladas en `COMPATIBILITY.md`.
- `justify-self` de bloque cubre hijos block con ejes inline definidos. Quedan las combinaciones con fragmentación y otros contextos de formato.

## Continuación recomendada

Elegir una brecha oficial de `COMPATIBILITY.md`, crear una comparación pequeña contra Chromium que cubra la caja completa y los casos de overflow, corregir el algoritmo, correr pruebas focalizadas, actualizar el inventario y publicar un commit. No gastar tiempo en una suite completa si se queda consumiendo CPU sin progreso observable.

## Checkout y push

El checkout local usa la rama `work`; no tiene rama local `main`. Los cambios publicados se subieron explícitamente con:

```sh
git push origin HEAD:refs/heads/main
```

`dist/` es salida local de build y no se debe añadir al commit.
