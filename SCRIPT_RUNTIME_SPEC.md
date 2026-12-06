# Especificación de scripts de página

## Tipos y selección

`classifyScriptType` reconoce JavaScript vacío, `text/javascript`, `application/javascript` y `module`; reconoce Lua `text/lua` y `application/lua`. Otros tipos se ignoran. JavaScript y Lua tienen interruptores independientes en `EngineOptions.pageScripting`.

| HTML | Runtime | Estado |
|---|---|---|
| `<script>` / MIME JavaScript reconocido | QuickJS | Implementado |
| `<script type="text/lua">` inline | Lua 5.4.9 oficial en Wasm | Implementado y probado |
| `<script type="application/lua">` inline | Lua 5.4.9 oficial en Wasm | Implementado y probado |
| Lua externo con `src` | Lua 5.4.9 oficial en Wasm | Implementado; demo en `public/target/lua-polyglot.html` |
| atributos `async` y `defer` | — | Se ignoran; scripts se ejecutan secuencialmente |
| módulo ES | QuickJS | No se implementa la carga/resolución estándar de módulos |
| módulo Lua / `require` | — | No implementado |
| script añadido dinámicamente | — | Sin observador/loader de scripts dinámicos |

## Orden y eventos

Aurora recorre scripts del documento en orden del árbol, carga cada `src` de forma secuencial y ejecuta scripts inline en ese mismo orden. Al terminar todos los scripts reconocidos, dispara `DOMContentLoaded`; las imágenes continúan en paralelo y después se dispara `load`. `async`/`defer` aún no modifican este orden.

El módulo Emscripten se importa e instancia de manera diferida al ejecutar el primer script Lua habilitado. Cada runtime de documento tiene un estado Lua y una memoria Wasm propios. En modo `pageScripting.javascript = false`, un documento Lua no inicializa QuickJS.

Los eventos DOM se despachan mediante `src/engine/events/events.ts`. Eventos de ventana soportados para Lua incluyen `DOMContentLoaded`, `load` y `resize`; eventos de nodos usan los listeners del DOM compartido.

## Errores y destrucción

Los errores de carga y ejecución se envían al sistema de errores del motor. Una nueva navegación elimina callbacks de timers y listeners asociados al contexto anterior. `Engine.destroy()` dispone ambos runtimes y timers.

La política de ejecución JavaScript (`script-src` CSP), CORS y Same-Origin Policy no se aplica actualmente al loader de scripts de página. No se debe interpretar `pageScripting` como sustituto de CSP.

## Verificación

`tests/unit-tests.mjs` comprueba carga HTML de `text/lua` y `application/lua`, ejecución Lua oficial, listener DOM, corrutina, y que la página JavaScript está deshabilitada sin crear `scriptRuntime`. `tests/lua-runtime.mjs` ejecuta la VM oficial directamente con el DOM de Aurora. `scripts/build-lua-wasm.sh` compila y smoke-testea Lua 5.4.9 oficial antes de generar el artefacto servido por Aurora.
