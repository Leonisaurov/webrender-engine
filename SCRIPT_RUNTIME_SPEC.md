# Especificación de scripts de página

## Tipos y selección

`classifyScriptType` reconoce JavaScript vacío, `text/javascript`, `application/javascript` y `module`; reconoce Lua `text/lua` y `application/lua`. Otros tipos se ignoran. JavaScript y Lua tienen interruptores independientes en `EngineOptions.pageScripting`.

| HTML | Runtime | Estado |
|---|---|---|
| `<script>` / MIME JavaScript reconocido | QuickJS | Implementado |
| `<script type="text/lua">` inline | Lua 5.4.9 oficial en Wasm | Implementado y probado |
| `<script type="application/lua">` inline | Lua 5.4.9 oficial en Wasm | Implementado y probado |
| Lua externo con `src` | Lua 5.4.9 oficial en Wasm | Implementado; demo en `public/target/lua-polyglot.html` |
| script externo clásico con `async` | QuickJS o Lua, según el MIME | Descarga en paralelo; se ejecuta al resolverse; no bloquea `DOMContentLoaded`; sí retrasa `load` |
| script externo clásico con `defer` | QuickJS o Lua, según el MIME | Descarga en paralelo; se ejecuta en orden del documento después de los scripts bloqueantes y antes de `DOMContentLoaded` |
| `async` y `defer` en script inline | QuickJS o Lua, según el MIME | Los atributos se ignoran para inline; mantiene el orden del documento |
| módulo ES | QuickJS | No se implementa la carga/resolución estándar de módulos |
| módulo Lua / `require` | — | No implementado |
| script clásico añadido dinámicamente | QuickJS o Lua, según el MIME | Se detecta una vez por nodo; inline corre al procesar la mutación. Externos descargan en paralelo; `script.async = false` los ejecuta por orden de inserción. Se descartan fuentes obsoletas |
| módulo añadido dinámicamente | — | No implementado; el loader dinámico solo acepta scripts clásicos |

## Orden y eventos

Aurora recorre scripts del documento en orden del árbol. Los scripts clásicos externos sin atributos conservan el orden bloqueante: Aurora espera la descarga y ejecución antes de seguir. La descarga de scripts externos `defer` empieza al encontrarlos, pero su ejecución espera hasta después de los scripts bloqueantes y respeta el orden del documento antes de `DOMContentLoaded`. Los scripts externos `async` también descargan en paralelo y se ejecutan cuando su fuente está lista; no retrasan `DOMContentLoaded`, aunque Aurora espera a que terminen antes de emitir `load`. En scripts inline, `async` y `defer` no cambian el orden.

La implementación de `async`, `defer` y scripts dinámicos se limita a scripts clásicos. Los scripts añadidos mediante el DOM se detectan a través del observador interno de Aurora; se procesan una sola vez por nodo cuando el callback de mutación procesa el lote. Los clásicos externos se descargan en paralelo y solo se ejecutan si el documento de origen sigue vigente. `script.async = false` agrega la ejecución a una cola en orden de inserción. No se implementan módulos dinámicos ni `document.write()` durante ejecución.

Aunque el clasificador reconoce `type="module"`, la carga/resolución estándar de módulos ES no existe. Los módulos Lua/`require` tampoco están disponibles.

El módulo Emscripten se importa e instancia de manera diferida al ejecutar el primer script Lua habilitado. Cada runtime de documento tiene un estado Lua y una memoria Wasm propios. En modo `pageScripting.javascript = false`, un documento Lua no inicializa QuickJS.

Los eventos DOM se despachan mediante `src/engine/events/events.ts`. Eventos de ventana soportados para Lua incluyen `DOMContentLoaded`, `load` y `resize`; eventos de nodos usan los listeners del DOM compartido.

## Errores y destrucción

Los errores de carga y ejecución se envían al sistema de errores del motor. Una nueva navegación elimina callbacks de timers y listeners asociados al contexto anterior. `Engine.destroy()` dispone ambos runtimes y timers.

La política de ejecución JavaScript (`script-src` CSP), CORS y Same-Origin Policy no se aplica actualmente al loader de scripts de página. No se debe interpretar `pageScripting` como sustituto de CSP.

## Verificación

`tests/html-script-scheduling.mjs` comprueba el orden bloqueante, la ejecución inline, el orden `defer`, la separación entre `DOMContentLoaded` y `load`, una carga `async` Lua, Lua inline dinámico, orden de scripts externos dinámicos con `async=false`, descarte de una carga externa al navegar y carreras de navegación/CSS. `tests/unit-tests.mjs` comprueba carga HTML de `text/lua` y `application/lua`, ejecución Lua oficial, listener DOM, corrutina, Storage compartido y que la página Lua sin JS no crea `scriptRuntime`. `tests/lua-runtime.mjs` ejecuta la VM oficial directamente con el DOM de Aurora. `scripts/build-lua-wasm.sh` compila y smoke-testea Lua 5.4.9 oficial antes de generar el artefacto servido por Aurora.
