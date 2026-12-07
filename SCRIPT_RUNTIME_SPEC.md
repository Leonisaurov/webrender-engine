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
| `<script type="text/lua-module" src="…">` y `require` | Lua 5.4.9 oficial en Wasm | Implementado para fuentes estáticas declaradas, precargadas y del mismo origen; síncrono sin red; cacheado por URL; ciclos con tabla de exports parciales |
| script clásico añadido dinámicamente | QuickJS o Lua, según el MIME | Se detecta una vez por nodo; inline corre al procesar la mutación. Externos descargan en paralelo; `script.async = false` los ejecuta por orden de inserción. Se descartan fuentes obsoletas |
| módulo añadido dinámicamente | — | No implementado; el loader dinámico solo acepta scripts clásicos |

## Orden y eventos

Aurora recorre scripts del documento en orden del árbol. Los scripts clásicos externos sin atributos conservan el orden bloqueante: Aurora espera la descarga y ejecución antes de seguir. La descarga de scripts externos `defer` empieza al encontrarlos, pero su ejecución espera hasta después de los scripts bloqueantes y respeta el orden del documento antes de `DOMContentLoaded`. Los scripts externos `async` también descargan en paralelo y se ejecutan cuando su fuente está lista; no retrasan `DOMContentLoaded`, aunque Aurora espera a que terminen antes de emitir `load`. En scripts inline, `async` y `defer` no cambian el orden.

La implementación de `async`, `defer` y scripts dinámicos se limita a scripts clásicos. Los scripts añadidos mediante el DOM se detectan a través del observador interno de Aurora; se procesan una sola vez por nodo cuando el callback de mutación procesa el lote. Los clásicos externos se descargan en paralelo y solo se ejecutan si el documento de origen sigue vigente. `script.async = false` agrega la ejecución a una cola en orden de inserción. No se implementan módulos dinámicos ni `document.write()` durante ejecución.

Aunque el clasificador reconoce `type="module"`, la carga/resolución estándar de módulos ES no existe. Los módulos Lua se autorizan mediante declaraciones estáticas `text/lua-module` con `src`; se precargan antes de ejecutar scripts clásicos, pero solo se evalúan al llamar `require`. `require` resuelve fuentes ya cargadas y declaradas, relativas al módulo llamador, sin red síncrona. Admite hasta 64 declaraciones y 4 MiB agregados por documento, con un máximo de 1 MiB por fuente. Las URL externas al origen virtual y las fuentes no declaradas producen error. Los ciclos reciben una tabla parcial de exports; cada chunk puede usar `...` para recibir esa tabla y `module`, y `module.exports` puede reemplazar sus miembros al completar la carga. Los ciclos que terminan en un export no-table fallan y limpian sus descendientes recién cargados. La inicialización de un módulo es síncrona y rechaza task.wait, task.await o coroutine.yield; las funciones exportadas sí pueden ceder luego. Las declaraciones dinámicas no están implementadas.

El módulo Emscripten se importa e instancia de manera diferida al ejecutar el primer script Lua habilitado. Cada runtime de documento tiene un estado Lua y una memoria Wasm propios. En modo `pageScripting.javascript = false`, un documento Lua no inicializa QuickJS.

Los eventos DOM se despachan mediante `src/engine/events/events.ts`. Eventos de ventana soportados para Lua incluyen `DOMContentLoaded`, `load` y `resize`; eventos de nodos usan los listeners del DOM compartido.

### Scheduler observado

El orden de `loadDocument` es: parsear HTML, cargar estilos y fuentes, calcular estilos y layout, hacer un paint inicial y después recorrer los scripts por orden del árbol. Cada script inline se evalúa durante ese recorrido. Un clásico externo sin `async` ni `defer` detiene el recorrido hasta cargarlo y ejecutarlo. Los clásicos externos `defer` se descargan al encontrarlos y se evalúan en orden del documento después del recorrido. Los externos `async` se evalúan cuando su fuente queda lista. Tras los scripts bloqueantes y `defer`, el motor pone `readyState` en `interactive` y despacha `DOMContentLoaded`: primero al documento y luego a los listeners de ventana de QuickJS y Lua, en ese orden.

`DOMContentLoaded` no espera a que terminen las corrutinas Lua iniciadas con `task.spawn` ni los `task.await` que estas hagan. `task.spawn` agenda el primer avance de la corrutina con un timeout del host de demora cero. `task.wait` la reanuda con otro timeout del host; `task.await` solo consume una solicitud `fetch` de Aurora, lee el cuerpo completo antes de reanudar y agenda el avance con demora cero cuando se resuelve. Un fallo de fetch se entrega a esa corrutina. Ninguna de esas suspensiones pausa el recorrido síncrono de scripts.

QuickJS evalúa cada script y callback de forma síncrona y drena sus jobs de promesas pendientes al volver de `evalScript` o `callFunction`, con límites de trabajo y tiempo. `queueMicrotask` está conectado a `Promise.resolve().then` del host; su callback vuelve a entrar en QuickJS y el drenado de jobs ocurre después de ese callback. `setTimeout` y `setInterval` de QuickJS también se programan con los timers del host; al invocar sus callbacks se vuelve a QuickJS, y un callback de `setTimeout` solicita paint. Lua no tiene una cola de microtareas: sus timers, corrutinas y reanudaciones de fetch pasan por los timeouts del host. Estos puentes no forman una única cola compartida entre QuickJS, Lua y el host.

Después de `DOMContentLoaded`, `load` se agenda cuando terminan las cargas de imágenes y los scripts externos `async`; antes de emitirlo, el motor también espera los scripts dinámicos que sigan pendientes en ese momento. El motor cambia entonces `readyState` a `complete` y despacha `load` al documento, a QuickJS y a Lua. Al terminar el despacho de `DOMContentLoaded`, el motor asegura que el loop de render esté activo; una invalidación DOM durante la ejecución de scripts también puede activarlo antes. En cada frame, el motor toma una instantánea de sus callbacks `requestAnimationFrame`, los ejecuta y después procesa estilos, layout y paint; un callback rAF que agenda otro rAF queda para otro frame. Las mutaciones DOM marcan trabajo de render para un frame posterior. El primer paint del documento ocurre antes de ejecutar sus scripts.

Al reemplazar el documento, Aurora dispone ambos runtimes, cancela timers y tareas Lua y aborta solicitudes Lua pendientes. Una respuesta de fetch que llegue después de la disposición se descarta. Esta sección describe el comportamiento comprobable de la implementación actual; no afirma equivalencia con el event loop ni el orden completo definido por HTML.

## Errores y destrucción

Los errores de carga y ejecución se envían al sistema de errores del motor. Una nueva navegación elimina callbacks de timers y listeners asociados al contexto anterior. `Engine.destroy()` dispone ambos runtimes y timers.

Cada fuente inline y externa se limita a 1 MiB UTF-8. El loader admite como máximo ocho descargas externas simultáneas y 64 en cola por documento; navegar o destruir el motor aborta las cargas pendientes. El loader de scripts externos clásicos solo permite `http(s)` del mismo origen virtual que el documento, omite credenciales y rechaza redirecciones antes de seguirlas; valida la URL final antes de leer y ejecutar. Un subset CSP desde cabeceras y metas aplica `script-src-elem`/`script-src`, `style-src-elem`/`style-src`, `style-src-attr`, `img-src`, `font-src` y `connect-src`, con fallback `default-src`; las políticas múltiples serializadas con comas se intersectan. Cubre scripts JS/Lua, hojas externas, bloques `<style>`, atributos `style`, imágenes, fuentes y fetch/XHR JS y fetch Lua antes de pedir recursos. Falla cerrado en nonce/hash/`strict-dynamic` no implementados y en listas de políticas mal formadas o por encima de sus cuotas. No implementa handlers inline, frames, media, object ni toda la gramática. `pageScripting` solo habilita/deshabilita lenguajes; no sustituye CSP.

## Storage

`localStorage` y `sessionStorage` son áreas distintas para cada origen normal de URL. `URL.origin` determina la clave, así que cambios de ruta o query conservan el área y cambios de esquema, host o puerto la aíslan. JavaScript y Lua comparten cada área. En navegador, Aurora guarda las claves bajo un namespace propio en `localStorage`/`sessionStorage` anfitriones: localStorage sobrevive a recargas y recrear `Engine`, mientras sessionStorage dura la sesión del navegador. Las URL con origen opaco reciben áreas nuevas por documento porque Aurora no tiene contexto creador del que heredar un origen. Si el contexto niega acceso al host, Aurora usa memoria. Cada área tiene un límite de 1.024 claves y 5 MiB UTF-8; una instancia limita lo restaurado a 10 MiB y 128 orígenes. Las cuotas del host pueden ser más estrictas y no hay sincronización viva entre instancias ni eventos `storage`.

## Verificación

`tests/html-script-scheduling.mjs` comprueba el orden bloqueante, la ejecución inline, el orden `defer`, la separación entre `DOMContentLoaded` y `load`, una carga `async` Lua, Lua inline dinámico, orden de scripts externos dinámicos con `async=false`, descarte de una carga externa al navegar y carreras de navegación/CSS. `tests/lua-modules.mjs` comprueba la precarga same-origin, resolución relativa, identidad/cache, ejecución única, exports parciales en ciclos, sustitución de `module.exports`, rollback de grafos cíclicos fallidos, rechazo de módulos no declarados y suspensión durante inicialización. `tests/unit-tests.mjs` comprueba carga HTML de `text/lua` y `application/lua`, ejecución Lua oficial, listener DOM, corrutina, Storage separado por tipo y origen a través de varias navegaciones, y que la página Lua sin JS no crea `scriptRuntime`. `tests/storage.mjs` comprueba el presupuesto agregado del `Engine` y el rechazo de entradas sobredimensionadas antes de codificarlas en UTF-8. `tests/lua-runtime.mjs` ejecuta la VM oficial directamente con el DOM de Aurora. `scripts/build-lua-wasm.sh` compila y smoke-testea Lua 5.4.9 oficial antes de generar el artefacto servido por Aurora.
