# DECISIONS — Decisiones técnicas

## D1. Superficie de dibujo: Canvas 2D del navegador anfitrión
El motor calcula DOM, cascada CSS, layout y orden de pintura por su cuenta; Canvas 2D se usa
únicamente como rasterizador (rects, paths, gradientes, texto). Equivalente a cómo un navegador
usa Skia/CoreGraphics como backend gráfico.

## D2. Medición de texto con `measureText` del host
La métrica de glifos (anchos por palabra, ascent/descent) se obtiene con el contexto 2D del host.
Las decisiones de salto de línea, posición de línea y alineación son del motor. Un navegador real
también delega el shaping de glifos a la plataforma. Las fuentes se cargan como woff2 locales con
@font-face y se registran vía `document.fonts` para que ambos motores usen exactamente los mismos
archivos tipográficos (fidelidad en comparación visual).

## D3. JavaScript: QuickJS compilado a WebAssembly
Runtime aislado (`quickjs-emscripten`, variante wasmfile release sync). El JS de la página objetivo
no toca el JS del host: se le inyectan bindings propios de DOM. Límites: memoria, tiempo de
ejecución por tarea (interrupt handler), jobs de promesas acotados. Timers y rAF son funciones del
host-inyector controladas por el scheduler del motor.

## D4. Ejecución de scripts tras el primer layout
Los scripts se recopilan durante el parseo y se ejecutan tras el primer layout/paint, no en medio
del parseo. Difiere del navegador real (parser-blocking) pero simplifica y es suficiente para
documentos modernos; documentado como desviación.

## D5. Restyle global sobre invalidación
Ante cualquier mutación DOM/estado, se recalculan estilos y layout del documento completo. Para
documentos de tamaño de página web es lo bastante rápido (< 20 ms típico) y evita bugs de
invalidación parcial. Optimización futura: invalidación por subárbol.

## D6. Coordenadas absolutas en el layout
Las cajas guardan coordenadas absolutas respecto al documento (los elementos fixed llevan flag).
Simplifica pintura y hit-testing; el scroll se aplica como traslación al pintar.

## D7. Tablas con algoritmo simplificado
`display: table/row/cell` con distribución de anchos por contenido (auto layout aproximado) y
soporte de colspan. `table-layout: fixed` se respeta si se declara.

## D8. Features deliberadamente fuera de alcance v1
Flotantes (float), writing-mode vertical, grid por áreas nombradas, Houdini, WebGL, Web
Components (customElements). Documentados en COMPATIBILITY.md.

## D9. Interfaz sin framework y pruebas por CDP
La Página A pasó de React/Next a DOM nativo + TypeScript, empaquetado con esbuild y servido
por un servidor estático propio. Menos dependencias y arranque más simple. Las pruebas
hablan el protocolo DevTools directamente (`tests/cdp.mjs`) en vez de Playwright: el
navegador del sistema arranca sin las librerías extra que pide el Chromium de Playwright.

## D10. Funciones adoptadas del motor anterior
`WebRender` (motor hermano) sirvió de referencia para completar la paridad: `:has()`,
`FormData`, `URLSearchParams`, `toggleAttribute`, `replaceChildren`,
`insertAdjacentElement`, `getRootNode`/`isConnected`, `document.write`, `createEvent`,
`reset()` de formularios y las pseudoclases `:focus-within`, `:modal`, `:defined`,
`:user-invalid`. La diferencia principal: allí el guest es un bootstrap de JS con un puente
por IDs; aquí los bindings se construyen desde el host con QuickJS. `FormData` se define
como clase dentro del runtime para que `new` e `instanceof` funcionen.
