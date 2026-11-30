# Pruebas y comparación visual

## Unitarias

`npm test` ejecuta 29 pruebas Node sobre:

- Tokenización HTML, entidades, raw text y cierres implícitos.
- DOM, mutaciones, consultas, clonado, fragmentos y serialización.
- Selectores combinados, atributos y pseudoclases.
- CSS parser, cascada, herencia, variables, media queries y valores.
- Layout de bloques, márgenes, Flexbox, Grid, posicionamiento, texto y rects transformados.
- QuickJS: ECMAScript, DOM, promesas, temporizadores, eventos e interrupción de bucles infinitos.
- Eventos: checkbox/radio, captura/burbujeo, `once` y `removeEventListener`.
- Fixture HTML independiente y filtrado de recursos stylesheet.
- Sincronización de `value`, `checked` y `style` al parsear y clonar.

Último resultado: **29/29**.

## CDP

`npm run test:e2e` no usa Playwright. `tests/cdp.mjs` implementa un cliente mínimo del Chrome DevTools Protocol con WebSocket:

1. Arranca Vite en el puerto 4175.
2. Lanza Chromium con `--remote-debugging-port` y un perfil temporal bajo `~/Develop/.tmp`.
3. Abre el renderizador en modo `bare`.
4. Espera el documento, QuickJS y el fin de carga.
5. Envía eventos `Input.dispatchMouseEvent` y `Input.dispatchKeyEvent` reales.
6. Comprueba menú, pestañas, temporizador, creación/eliminación DOM, diálogo, Escape, validación, teclado, scroll y responsive.
7. Captura el Canvas y el documento de referencia con `Page.captureScreenshot`.
8. Cierra cada navegador antes de abrir el siguiente para limitar memoria.

## Comparación visual

Las capturas se guardan en `tests/artifacts/`:

- `reference-desktop.png` / `engine-desktop.png`
- `reference-mobile.png` / `engine-mobile.png`
- `diff-desktop.png` / `diff-mobile.png`
- `engine-dialog.png`
- `metrics.json` / `visual-metrics.json`

Métricas:

- Píxeles cambiados con `pixelmatch` y threshold 0,12.
- Error absoluto medio por canal RGB.
- Ratios de diferencia en una rejilla 3×3.
- Delta de posición, ancho y alto para `h1`, `.hero-grid`, `.hero-visual` y `.feature-grid`.
- Tamaño de fuente y line-height de referencia frente al motor.

`npm run compare` recalcula las métricas sin abrir un navegador.

La suite E2E exige actualmente:

- Ratio desktop `< 0,17`.
- Ratio mobile `< 0,12`.
- Deltas de `h1`, `.hero-grid`, `.hero-visual` y `.feature-grid` `< 2 px`.
- Ningún error de documento ni recurso HTTP 404.

Última ejecución: desktop **5,82 %**, mobile **9,31 %**.

## Procedimiento manual

1. Abre `target.html` directamente en Chromium.
2. Abre `/` y carga la misma URL.
3. Fija el mismo viewport y desactiva reducción de movimiento si se comparan animaciones.
4. Captura el viewport de referencia y el lienzo del motor.
5. Ejecuta `npm run compare` o inspecciona `metrics.json`.
6. Prioriza regiones con mayor ratio y deltas geométricos.
7. Corrige el motor, añade una prueba y repite.

## Límites de la evidencia

- Una captura del primer viewport no demuestra compatibilidad con páginas arbitrarias.
- Las diferencias de fuente, antialiasing y composición pueden afectar el ratio.
- La reducción de movimiento se activa en las pruebas para hacer deterministas las capturas.
- El objetivo contiene datos sintéticos y no representa un benchmark comercial.
- Las métricas actuales son una línea base, no una certificación de paridad.
