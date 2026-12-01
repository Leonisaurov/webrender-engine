# Aurora — Motor de renderizado web propio

Aurora es un motor de renderizado de páginas web construido desde cero en
TypeScript, que corre dentro del navegador e interpreta y dibuja documentos HTML
modernos **sin delegar el render en el navegador anfitrión** (sin iframe, sin
WebView, sin capturas): el árbol de documento, la cascada CSS, el cálculo de
layout y las decisiones de pintado son suyos. Solo se usan el Canvas 2D como
superficie de dibujo y QuickJS (WebAssembly) como runtime ECMAScript aislado.

El proyecto contiene dos piezas que comparten el **mismo documento**:

- **Página A — el renderizador** (`/`): aplicación de escritorio con área de
  dibujo sobre canvas, carga de documentos por URL/archivo/portapapeles,
  controles de viewport responsivo, consola de mensajes, inspector de DOM y
  estilos computados, modo de inspección con resaltado y métricas de rendimiento.
- **Página B — el documento objetivo** (`/target/index.html`): un sitio web
  moderno ("Nebula Labs") diseñado para estresar el motor: header sticky con
  menú desplegable, hero con gradientes y animaciones, tarjetas, columnas,
  formularios con validación, tablas, SVG (inline y externo), pestañas, modal,
  acordeón, tema claro/oscuro y diseño responsivo con media queries.

## Ejecución

```bash
# el servidor de desarrollo arranca solo (puerto 3000)
# abrir la aplicación:
#   http://localhost:3000/            → Página A (renderizador)
#   http://localhost:3000/target/index.html  → Página B en el navegador anfitrión
```

Al abrir la Página A, el motor carga `/target/index.html` automáticamente.
El botón **Referencia ↗** abre el mismo documento en el navegador anfitrión para
comparación manual.

### Modo determinista para pruebas

`/target/index.html?static=1` congela animaciones y temporizadores del documento
(la página colabora: `body.static` desactiva animation/transition y el script no
arranca el reloj). El renderizador acepta `/?doc=<ruta>` para cargar otro documento.

## Pruebas

```bash
node tests/unit-tests.mjs      # 41 aserciones del motor en Chromium real
node tests/interactions.mjs    # 13 flujos interactivos end-to-end
node tests/visual-compare.mjs  # comparación visual referencia vs motor (pixelmatch)
node tests/features.mjs        # paridad de funciones portadas (:has(), FormData…)
```

Requisitos: servidor en el puerto 3000 y un Chromium local (por defecto
`/usr/bin/chromium-headless-shell`; se puede fijar con `CHROMIUM_PATH`). Las
pruebas hablan CDP directamente (`tests/cdp.mjs`), sin Playwright. Los informes
quedan en `tests/unit-results.json`, `tests/interaction-results.json`,
`tests/feature-results.json` y `tests/comparisons/` (capturas + diff + report.json).

## Estructura

```
src/engine/            el motor (sin dependencias de React)
  html/                tokenizer con máquina de estados + tree builder + entidades
  dom/                 Document/Element/Text/ClassList + querySelector
  css/                 tokenizer, parser (at-rules), selectores+matcher, valores
                       (calc/colores/gradientes/transforms), cascada, UA sheet
  text/                métricas tipográficas y composición de líneas
  layout/              bloques, inline, flexbox, grid, tablas, posicionamiento,
                       elementos reemplazados
  paint/               orden de pintura, stacking, fondos multicapa, sombras,
                       radios, texto, imágenes, SVG, scrollbars
  svg/                 renderizador SVG (paths con arcos, gradientes, texto)
  events/              Event con captura/bubbling, hit-testing, controlador de input
  js/                  QuickJS WASM + bindings DOM completos
  animation/           transiciones CSS y @keyframes
  resources/           hojas, imágenes, fuentes (@font-face)
  engine.ts            orquestador (scheduler, scroll, foco, media queries)
public/target/         el documento objetivo (index.html, styles.css, app.js, img, fonts)
public/engine-wasm/    quickjs.wasm
index.html + src/ui/   la interfaz del renderizador (Página A, sin framework)
tests/                 pruebas + comparación visual
```

## Documentación

- `ARCHITECTURE.md` — módulos y responsabilidades.
- `COMPATIBILITY.md` — qué está implementado, parcial y pendiente.
- `TESTING.md` — procedimiento de pruebas y comparación visual con resultados.
- `DECISIONS.md` — decisiones técnicas y su justificación.
- `STATUS.md` — estado real, bugs corregidos y siguiente paso.
- `ROADMAP.md` — etapas y trabajo pendiente.
