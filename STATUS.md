# STATUS — Estado real del proyecto

Última actualización: migración a HTML estático (sin Next/React), paridad con
el motor anterior `WebRender` (que ya se eliminó) y suite de pruebas sobre CDP.

## Stack actual
- **Sin framework**: `index.html` + TypeScript puro (`src/ui/app.ts`,
  `src/ui/app.css`). Build con esbuild (`scripts/build.mjs`), servidor estático
  propio (`scripts/serve.mjs`). Sin Next.js, React, Tailwind ni Prisma.
- **Pruebas**: cliente CDP propio (`tests/cdp.mjs`) sobre Chromium del sistema
  (`/usr/bin/chromium-headless-shell`), sin Playwright.

## Métricas actuales (verificadas)
- **Funciones portadas: 20/20** (`node tests/features.mjs`).
- **Unitarias: 41/41** (`node tests/unit-tests.mjs`).
- **Interacciones: 13/13** (`node tests/interactions.mjs`) — se recuperaron
  modal-abrir, Esc-cierra-modal y precios-anual (antes 11/13 con 2 fallos reales).
- **Comparación visual** (`node tests/visual-compare.mjs`):
  - desktop-1440: **10.05 %** de píxeles diferentes, MAE 18.0.
  - móvil-375: **13.45 %**, MAE 24.4.
- **FPS con animaciones infinitas activas**: 40-41 (antes 4-7) gracias a las
  cachés de capas blur/sombras + tick sin recascada completa.

## Qué funciona (VERIFICADO)
- Pipeline completo: HTML → DOM → CSS (cascada, variables, calc/clamp/min/max)
  → layout (bloque/inline/flex/grid/tablas/positioning) → texto → paint
  (gradientes, blur de capa, sombras, SVG con gradientes) → eventos → JS (QuickJS WASM).
- Animaciones: fadeUp de entrada reproduce UNA vez y se queda (fill both);
  animaciones infinite siguen en bucle; transiciones CSS conectadas y
  funcionales (hover de botones/nav); pausas por play-state.
- SVG: gradientes (linearGradient/radialGradient), viewBox, strokes con url(#),
  opacidades — el dashboard del hero se pinta fiel a la referencia.
- Fondos: shorthand `background` multicapa con gradientes anidados (rgba/calc
  dentro del gradiente), radial con posición/size explícitos, blur de capa
  completa (blobs del hero).

## Bugs corregidos en esta ronda (lecciones)
1. **Animaciones que se reiniciaban en bucle** (queja principal del usuario):
   las animaciones terminadas se eliminaban de la lista y `syncAnimations`
   las re-registraba en cada frame (porque las animaciones infinite
   mantenían el tick activo). Ahora las terminadas permanecen con
   `state: 'finished'`, se re-aplica su frame de fill y nunca se reinician
   mientras el elemento conserve la animation-name.
2. **Tick optimizado**: antes `animActive → dirtyStyle` provocaba recascada +
   layout + paint completos cada frame. Ahora los overrides de animación se
   aplican directamente sobre los estilos computados; solo se re-layouta si
   la propiedad animada afecta a la geometría (transform/opacity/colores son
   paint-only). `detectTransitions` quedó conectado (estaba muerto).
3. **`white-space: pre` en botones** (heredado de una hoja UA WebKit antigua):
   inflaba la medición de botones con nodos de texto formateados
   ("\n Soluciones\n " medía 207px en vez de 82) → líneas flex desbordadas →
   encogimiento → texto envuelto → botones MÁS ALTOS que su contenedor.
   Quitarlo arregló dropdown/theme-toggle/botones del header y hero.
4. **Espacios colapsables a través de límites inline**: "Datos que
   `<span>piensan</span>`" perdía el espacio ("quepiensan"). El modelo
   Word ahora tiene `spaceAfter` (espacio pendiente) que se fusiona con el
   `spaceBefore` de la siguiente palabra aunque cambie de nodo/elemento
   (CSS Text §3). Min-content concatena palabras sin espacio entre elementos
   ("NebulaLabs" no se parte).
5. **Bases flex inconsistente**: mezcla content-box/border-box — el cursor de
   colocación avanzaba por mainSize content-box mientras el probe recibía
   border-box → solapes de items con padding. Todo el algoritmo flex ahora
   usa bases border-box consistentes (espec §9.2/9.7): basis %, intrínsecos
   (max-content contribution = Σ border-box + gaps reales), fracción de
   encogimiento exacta (sin la doble división por totalShrink), márgenes
   auto que absorben espacio libre, blockificación de hijos inline,
   fill-available para flex column a nivel de bloque, column-auto usa la suma
   de contenidos (flex:1 con basis 0 contribuye su contenido, §9.9.1),
   min/max-height del eje cruzado, `'nowrap'.includes('wrap')` era true
   (bug de substring que rompía el stretch de línea).
6. **Grid**: `grid-column: span N` / `grid-row: span N` soportados; estirado
   vertical de items (align stretch) con re-probe a la altura de fila;
   blockificación de hijos.
7. **calc() solo evaluaba el primer término**: un `-` seguido de espacio se
   tokenizaba como identificador (la clase de chars de ident incluye '-').
   `calc(92vh - 64px)` → 828 en vez de 764. Fix en el tokenizer (CSS Syntax
   §4.3.10). Esto arregló el min-height del hero (drift +64 global).
8. **Shorthand `background` con paréntesis anidados**: el regex
   `gradient\([^)]*\)` cortaba en el primer `)` (rgba dentro del gradiente) →
   `backgroundImages: []` → hero y blobs SIN fondo. Reescrito multicapa con
   extracción de paréntesis balanceados (9.94 % diff, antes 29 %).
9. **SVG: nombres ajustados** (HTML §13.2.6.2): el parser minúsculizaba
   `linearGradient`/`viewBox`/`gradientUnits` → gradientes no encontrados →
   barras negras del dashboard, donut gris, iconos sin color. Ahora hay tabla
   de ajuste de tags y atributos y `setAttribute/getAttribute` preservan caso
   en elementos SVG.
10. **filter: blur como capa completa** (como el navegador): el fondo se pinta
    en offscreen (recortado por border-radius), la capa COMPLETA se difumina y
    se compone — sin anillo interior en los blobs. Capa pre-difuminada y
    cacheada (junto con las sombras) por `uid|size|blur|styleVersion`.
11. **hit-test ignora `visibility: hidden`** — el panel dropdown oculto
    (position absolute dentro del header sticky) capturaba los clicks del
    hero → el botón del modal no recibía el click.
12. **Element.click() sin hit-test** (DOM §2.4): despacha el click al propio
    elemento; el hit-test de por medio redirigía el click a otro elemento
    (precios 49→49).
13. **keydown/keyup con `bubbles: true`** — el handler global del documento
    (Esc cierra modal, "/" enfoca búsqueda) no recibía los eventos.
14. **computeSticky síncrono en setRootScroll** — los boxes sticky quedaban
    viejos entre el scroll y el siguiente paint (hit-tests incoherentes).
15. **Radios en %**: se resolvían con contenedor indefinido → 0 → puntos
    cuadrados. `applyRadiiTo(box)` recalcula con el border-box final.
16. **Altura de inputs/selects** = una línea de texto + padding (antes solo
    padding → 16px).
17. **Items anónimos de texto heredan solo propiedades heredadas** — antes
    copiaban padding/border del contenedor (nav 56px de alto, botones inflados).
18. **Nombres SVG en parser**: tabla de ajuste + atributos case-preserving.

## Problemas abiertos
1. Diferencia de texto residual (~mayoría del 9.9 % restante): métricas de
   canvas (fontBoundingBox) vs layout del navegador y antialiasing — fidelidad,
   no funcionalidad.
2. Pintado de página completa por frame (~24 ms): falta capas compositor /
   dirty-rect para llegar a 60 fps constantes con animaciones.
3. Drift vertical pequeño en secciones profundas (±10-30 px acumulado por
   métricas de línea en eyebrow/títulos): verificar half-leading por item.
4. El toggle de precios depende del orden de la secuencia en el arnés
   (verificado en aislado y en la secuencia completa: 13/13 estable).

## Próximos pasos
- Dirty-rect/capas de composición para el bucle de paint (60 fps).
- Half-leading por item (line-height heredado por fragmento).
- Probar con más documentos reales; tablas con bordes colapsados.
- Cobertura de formularios: `FormData` desde `<fieldset disabled>`, `srcset`.
