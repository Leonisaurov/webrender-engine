# Auditoría de renderizado, APIs y rendimiento

## Plan ejecutado

1. Comparar el documento objetivo completo con Chromium en desktop, laptop,
   tablet y dos móviles; capturar todo el scroll y medir cajas.
2. Recorrer `example.com`, CERN, Hacker News y Wikipedia, incluido el scroll bajo;
   inspeccionar también Instabox.sh y las tecnologías que bloquean su ejecución.
3. Trazar las diferencias visuales hasta reglas de cascada, flujo de bloques,
   tablas, floats y métricas de texto.
4. Corregir las causas reproducibles, agregar regresiones y repetir las medidas.
5. Registrar los resultados y delimitar lo que estas pruebas no cubren.

La pasada final del documento propio produjo 74 comparaciones de scroll y cinco
matrices geométricas. La prueba externa recorrió cuatro páginas en Chromium, con
10 posiciones en Wikipedia y dos en Hacker News.

## Método

- Chromium como referencia, fuentes listas, animaciones y transiciones apagadas.
- El documento propio se captura cada 80% del alto del viewport, incluida la
  posición inferior. Viewports: 1440×900, 1024×768, 768×1024, 414×896 y 375×812.
- Cada caja se empareja por ruta DOM. Se informan las diferencias de rectángulo
  mayores de 2 px y la altura total.
- La diferencia propia usa `pixelmatch` con umbral 0.12. Incluye rasterizado y
  color; sirve para comparar iteraciones, no es una nota universal.
- Las capturas externas también usan `pixelmatch` con umbral 0.12. Sus páginas
  y cantidades de posiciones son distintas, así que sus promedios no son una
  nota comparable entre sitios.

## Correcciones de esta iteración

- `line-height` heredado como longitud (`em`, `%`, `px`) conserva el largo
  computado por el elemento padre. Los valores numéricos siguen heredándose como
  factor y escalan con la fuente del hijo.
- Los bloques vacíos en línea ya no cortan el colapso de márgenes si no producen
  línea ni fragmento visible. Los floats conservan los márgenes pendientes; un
  bloque con `clear` avanza hasta el borde inferior del float que debe limpiar.
- El alto de documento no suma por segunda vez el margen superior del hijo raíz.
- Se mantuvo el descendente de una imagen en línea antes de bloques normales.
  En una celda de tabla, Chromium sí lo suprime si después viene otra tabla; el
  motor aplica esa excepción solo a ese contexto.
- Se añadieron regresiones para herencia de `line-height`, márgenes a través de
  un inline vacío, `clear`, y el descendente de imagen antes de bloques y tablas.
- La cascada ahora procesa `@layer` (incluidas capas anónimas y !important entre
  hojas) y `@property` para custom properties registradas: sintaxis común,
  valor inicial y control de herencia. Las custom properties también compiten
  por especificidad y prioridad como las propiedades normales.
- Se corrigió la prioridad invertida de `!important` para reglas UA y autor; la
  cascada aplica `revert`, `revert-layer` (también al expandir shorthands) y el
  shorthand `all` para los valores CSS-wide.
- `@container` ya conserva las reglas en el parser y evalúa consultas de tamaño
  con nombre, rangos y lógica `and`/`or`/`not`. El motor vuelve a calcular estilos
  después del layout hasta cuatro pasadas si el tamaño altera la consulta. Añadí
  contención básica de altura automática para `size`, contribuciones inline
  intrínsecas contenidas y el contexto de formato asociado. El orden de cascada
  ahora atraviesa hojas de estilo, y las firmas de consulta agrupan los
  descendientes por condición y contenedor para limitar evaluaciones repetidas.
  Se añadieron las unidades `cqw`/`cqh`/`cqi`/`cqb`/`cqmin`/`cqmax`, su fallback
  al viewport y una pasada adicional de cascada/layout cuando cambia el tamaño
  del contenedor. El ciclo sigue limitado a cuatro pasadas.
  `style()` compara custom properties en contenedores nombrados o anónimos y
  admite combinación lógica; la prueba también cambia el valor en ejecución
  para verificar que se recascade. `contain-intrinsic-size` (shorthand y
  longhands físicos/lógicos) aporta tamaños de respaldo a la contención
  automática en flujo de bloque e inline-block. Siguen faltando dimensiones
  recordadas de `auto`, contribuciones intrínsecas completas en flex/grid,
  integración con `content-visibility`, consultas `scroll-state()` y reglas
  completas de prevención de ciclos.
- `@scope` ahora parsea raíces explícitas o implícitas, límites `to()`, ámbitos
  anidados y selectores `:scope`. Las reglas quedan limitadas por su raíz, los
  límites excluyen el subárbol correspondiente y la proximidad de la raíz
  participa en el desempate de cascada. Aún no se integra con shadow DOM ni con
  árboles compuestos.
- `aspect-ratio` ahora aporta la dimensión automática en bloques,
  inline-blocks y SVG; con `box-sizing:border-box`, la proporción se aplica al
  border-box. `auto <ratio>` conserva el ratio natural disponible en imágenes
  y SVG. Flex/grid todavía no transfieren esa sugerencia por todos los ejes.
- `box-shadow: inset` ahora pinta capas internas con blur y spread, recortadas
  al padding edge. Las capas se cachean por tamaño, radios, bordes, color y
  geometría; las curvas complejas aún son aproximadas.
- `border-radius` ahora conserva radios x/y del shorthand y de cada esquina.
  La normalización CSS se comparte con los clips; fondos, bordes, sombras,
  imágenes y SVG pintan las curvas elípticas.
- `background-position` ahora afecta la pintura: keywords, porcentajes,
  longitudes, `calc()` y offsets desde los bordes se miden contra la caja de
  posicionamiento. `background-origin` define esa caja; `background-clip` se
  aplica por capa. El shorthand `background` expande sus cajas visuales.
- `background-attachment: scroll/fixed/local` se resuelve por capa. `fixed`
  queda anclado al viewport, `local` acompaña el scroll interno y `scroll`
  conserva el movimiento del fondo con el documento.
- `outline` ya pinta después de los descendientes, fuera del clip propio, y
  respeta ancho, `outline-offset`, estilos solid/dashed/dotted/double y el color
  `invert`. Groove, ridge, inset y outset pintan biseles de dos tonos; el
  sombreado es aproximado. `auto` continúa aproximándose a solid.
- `:lang()` y `:dir()` ahora consultan idioma/dirección heredados, y `dir=auto`
  usa el primer carácter fuerte como heurística. `:target` resuelve el fragmento
  activo, incluidos IDs percent-encoded y anchors `<a name>` de respaldo.
- La capa de `backdrop-filter` se conserva entre repintados estáticos. Se invalida
  con cambios de estilo/contenido, scroll y animaciones; una prueba cambia el
  contenido bajo el vidrio y verifica que se pinta el nuevo píxel.
- `overflow-clip-margin` resuelve su borde visual (`border-box`, `padding-box`
  o `content-box`) y longitudes negativas. Para contenedores scroll, el borde se
  limita a la caja de padding y `border-box` equivale a `padding-box`; los
  insets negativos encogen el área desplazable visible. El mismo borde y las
  esquinas elípticas se usan al pintar y en `elementFromPoint`; los descendientes
  `fixed` que escapan del contenedor quedan fuera de ese clip. Chromium aún no
  coincide con la especificación vigente en la expansión de un solo eje ni en
  los insets negativos de contenedores scroll.
- Los fondos radiales conservan radios elípticos explícitos y resuelven `vw`/
  `vh` con el viewport actual. En el hero móvil, el peor scroll medido bajó de
  5.56% a 2.15% de diferencia visual.

Estos cambios corrigen el desfase de los encabezados de Wikipedia, recuperan el
espacio perdido por `clear: both` antes de sus cajas de navegación y acercan su
altura completa de 6749 px a 6749.07 px. También conservaron el resultado de
Hacker News dentro de 3.33 px de Chromium.

## Documento propio: comparación completa

| Viewport | Capturas | Diferencia visual | Error medio | Alto referencia / motor | Elementos con rect >2 px |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1440×900 | 11 | 0.85% | 2.13 | 7622 / 7621.38 px (−0.62) | 0 |
| 1024×768 | 14 | 1.09% | 2.35 | 8133 / 8133.01 px (+0.01) | 0 |
| 768×1024 | 13 | 1.02% | 2.18 | 10540 / 10539.72 px (−0.28) | 0 |
| 414×896 | 17 | 1.39% | 3.09 | 11994 / 11993.34 px (−0.66) | 0 |
| 375×812 | 19 | 1.32% | 2.96 | 12324 / 12323.73 px (−0.27) | 0 |

Las 469 rutas de referencia están presentes en los cinco viewports, sin
omisiones ni diferencias de visibilidad. Hay cinco nodos extra de metadatos del
motor. No quedan rectángulos con delta mayor de 2 px; algunas cajas ausentes de
ambas métricas no producen rectángulo medible. La altura total casi coincidente
no elimina las diferencias de rasterizado.

Los peores puntos siguen concentrándose en texto, bordes finos y rasterizado, no
en desplazamientos acumulados: 2.55% en 414 px a y=2864 y 2.19% en 375 px a
y=9735. El error medio de píxel móvil es 3.09 y 2.96; la geometría completa
permanece dentro de 0.66 px de altura y sin cajas con delta superior a 2 px.

La prueba de glifos no reprodujo el antiguo texto invisible en los documentos,
fuentes y cadenas medidas. No cubre todos los scripts Unicode ni todas las
fuentes y estilos.

## Páginas externas y scroll inferior

| Página | Posiciones | Diferencia visual | Alto referencia / motor | Errores de consola |
| --- | ---: | ---: | ---: | ---: |
| example.com | 1 | 0.10% | 900 / 900 px | 0 |
| CERN | 1 | 1.52% | 900 / 900 px | 0 |
| Hacker News | 2 | 2.26% | 1183 / 1186.33 px (+3.33) | 0 |
| Wikipedia | 10 | 6.67% | 6749 / 6749.07 px (+0.07) | 0 |

La diferencia de Wikipedia sigue alta aunque el alto completo y las secciones
quedaron alineados. La revisión de los peores diffs muestra sobre todo rasterizado
de texto y pequeños cambios en enlaces/cajas; la palabra `Technologies` que se
partía antes ahora se mantiene completa al inicio de la línea. El poster remoto
no se pudo decodificar en Chromium por el error TLS del recurso; el motor dibuja
un estado de carga aproximado y no implementa reproducción ni controles de video
nativos completos.

### Instabox.sh: caso de ejecución moderna

El sitio real responde y Chromium lo muestra, pero aún no se puede comparar su
página ejecutada directamente en Aurora: la aplicación usa un módulo ES de
aprox. 1.02 MB con imports y un modelo WebGL en canvas; Aurora todavía no carga
el grafo de módulos ES ni implementa WebGL/WebGL2, y el acceso `?doc=` al dominio
remoto queda bloqueado por CORS. La escena 3D observada procede del canvas, no de
un cubo CSS.

Sí se auditó su hoja Tailwind 4 localmente: 155,637 caracteres, 48 registros
`@property`, cinco nombres de capa y 1,344 reglas de estilo que el parser
reconoce. Eso permitió añadir cascada por `@layer`, registros `@property` y
radiales elípticos. No implica fidelidad completa de Instabox: su CSS también
usa máscaras y APIs de dibujo pendientes; la escena central usa WebGL y no se
reproduce con transformaciones CSS 3D.

Datos y capturas: `tests/comparisons/report.json`,
`tests/comparisons/external-sites.json`, `tests/geometry-report-*.json` y
`tests/comparisons/`. La última corrida de 74 posiciones está en
`docs/visual-report-2026-12-03.json`; sus capturas de referencia, motor y diff
están en `tests/comparisons/`.

## APIs, interacciones y verificación

- Unitarias: 152/152 (último conteo registrado en ROADMAP).
- Funciones DOM/CSS/JS: 187/187; el CSSOM enumera 354 nombres longhand y shorthand
  del motor y `CSS.supports()` valida sus valores computados; incluye escapes CSS en identificadores,
  `:target`, `:lang()`/`:dir()`, `outline`, radios elípticos,
  `backdrop-filter` con listas de filtros cacheadas, `background-blend-mode`,
  `CSS.registerProperty`,
  `aspect-ratio` en bloques,
  inline-blocks y SVG, `box-shadow:inset`, `overflow-clip-margin`, consultas
  `@container`, tamaños
  `contain-intrinsic-size`, filtros CSS, rollback de
  capas, gradientes repetidos, `background-position` con offsets desde ambos
  bordes, `background-repeat: space/round`, `background-attachment`, `:target`,
  `:lang()`/`:dir()` y `background-origin`/`background-clip`
  por capa y en shorthand, `text-align:justify`/`text-align-last`, decoraciones
  de texto con color de origen propagado, estilos, grosor y offset, offsets
  de borde de `object-position`, `overflow:clip`, sombras de texto, `TreeWalker`,
  `Range`/`Selection`, `MutationObserver`,
  `fetch`, XHR y `<dialog>`.
- Overflow clip margin: 6 casos comprobados de pintura/hit-testing, con
  comparación nativa para bordes redondeados, hijos fixed y expansión de un eje;
  los márgenes negativos se verifican contra CSS Overflow 3 porque Chromium los
  ignora en estas pruebas.
- CSS Images 4 `image(<color>)`: `background`, `mask-image` y `shape-outside`
  comparan con Chromium; la prueba verifica composición alfa y wrapping alrededor
  de floats opacos y transparentes.
- CSS Text `text-wrap:balance`: el planificador redistribuye cortes entre
  `inline-block` atómicos; cortes automáticos y balanceados coinciden con
  Chromium y las anchuras difieren menos de 0.1 px en la prueba focalizada.
- `writing-mode:vertical-rl/lr`: los bloques directos de texto resuelven
  `width:auto` desde sus columnas; contenedores verticales anidados propagan el
  alto inline disponible y resuelven el ancho desde sus bloques hijos. También
  se cubren `min-width`, `max-width`, `box-sizing:border-box` y padding/borde;
  nueve casos y 20 cajas comparadas con Chromium quedan alineados.
- Interacciones: 13/13.
- `typecheck` y build minificado pasan; las cuatro páginas externas no dieron
  errores de consola.
- Bundle minificado actual: 531.4 kB, sin compresión de transporte.

La cobertura comprueba las APIs ejercitadas, no conformidad completa con HTML,
CSS, DOM o JavaScript. Límites conocidos: diálogo sin top layer ni `::backdrop`
y con manejo incompleto del foco; XHR sin modo síncrono, binarios ni progreso
de upload; clipping transformado incompleto; iteradores sin reajuste completo
del puntero tras mutaciones; `Selection.modify()` no calcula movimientos por
línea visual.

## Rendimiento medido

Medidas locales con el build minificado final. Las cifras varían por corrida;
son una línea de comparación, no una garantía para otros equipos.

| Medida | Desktop 1440×900 | Móvil 375×812 |
| --- | ---: | ---: |
| Cascada completa (`phases.mjs`, mediana de 3) | 27 ms | — |
| Cascada incremental | 0 ms | — |
| Layout (`phases.mjs`, mediana de 3) | 19 ms | — |
| Pintura (`phases.mjs`, mediana de 3) | 42 ms | — |
| Pintura media dinámica (`paint.mjs`, mediana de tres corridas de 4 s; 240 frames) | 12.5 ms | — |
| Tick medio dinámico (4 s) | 11.9 ms | 2.5 ms |
| Peor tick (4 s) | 19 ms | 6 ms |
| FPS observado | 61 | 61 |
| Ticks sobre 50 ms | 0 | 0 |

`paint.mjs` mide frames repetidos y el tiempo de `paintStackingContext` suma
llamadas anidadas; por eso no equivale a la pintura fría de `phases.mjs`. Las
repinturas estáticas con `backdrop-filter` promedian 2.1 ms en `paintprofile.mjs`;
cuando el blob animado se mueve bajo el encabezado, el blur se recompone y sigue
dominando el costo dinámico. La pintura dinámica quedó en 12.5 ms de mediana
frente a 11.7 ms en la línea anterior, dentro de la variación de la VM, pero
requiere seguimiento. Las pruebas corren en una máquina virtual y no
miden arranque, memoria, batería, red ni hardware Android.

## Orden de trabajo pendiente

1. Cerrar la cobertura CSS de extremo a extremo. Las transformaciones 3D ya
   cubren proyección, perspectiva, preserve-3d, caras traseras, geometría JS,
   hit-testing y animación compatible, comparadas con Chromium a DPR 1 y 2.
   Las cajas SVG `fill-box`, `stroke-box` y `view-box` se comparan con Chromium
   para paths curvos, hijos con transforms SVG/CSS, uniones miter y texto con
   `textLength`; `<textPath>` conserva el transform del path referenciado y
   coincide con Chromium aunque la ruta esté bajo ancestros transformados
   distintos, dentro o fuera de `<defs>` (diferencia de píxeles de 0.04%/0.041%
   a DPR 1/2 y límites dentro de 2 px).
   `filter` ya compone funciones y referencias `url(#id)` a filtros SVG locales,
   aplica el efecto al grupo del elemento y se compara con Chromium; el clip SVG
   que mezcla reglas `evenodd` y `nonzero` ya conserva ambas bajo `preserve-3d`
   y se verifica con comparación visual y hit-testing a DPR 1 y 2. Faltan URLs
   externas, estilos CSS sobre primitivas y más paridad entre filtros, máscaras,
   clipping y transforms. Multi-columna ya compara floats directos y líneas
   desplazadas por `widows`/`orphans` con Chromium; siguen incompletos los
   bloques anidados complejos y el balanceo completo. `@container` cubre
   consultas de tamaño, `style()` y `scroll-state()`; quedan integración con
   tamaños intrínsecos y prevención de ciclos. `@scope` cubre raíces, límites,
   anidación y proximidad de cascada; shadow DOM sigue pendiente. La escritura
   vertical ya incluye progresión horizontal de secuencias simples de bloques
   con dimensiones fijas; tamaños automáticos, flujos mixtos, floats, flex/grid
   y más sintaxis/valores siguen pendientes. La matriz
   debe comprobar parseo, cascada, estilo computado, layout, pintura e
   interacción para cada función. La suite actual no demuestra soporte completo
   de CSS.
2. Después habilitar el grafo de módulos ES y WebGL/WebGL2, incluyendo sus
   contextos y recursos, para ejecutar y comparar Instabox de verdad.
3. Al cerrar esos dos frentes, reducir los diffs finos de texto, bordes,
   rasterizado y efectos en la página propia y en las páginas de variedad, sin
   degradar layout, scroll ni interacciones.
4. Repetir las mismas matrices en Android físico, Firefox y WebKit, y añadir
   DPR, memoria y tiempo de arranque a las medidas.

No hay evidencia para afirmar fidelidad del 100% ni funcionamiento bajo
cualquier circunstancia. Las páginas, APIs, navegadores y dispositivos no
medidos siguen fuera del alcance comprobado.
