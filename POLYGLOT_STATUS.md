# Estado de Aurora Polyglot

## Alcance entregado en `feat/lua-runtime`

- Ejecuta fuente Lua con la VM oficial Lua 5.4.9 compilada a WebAssembly, separada de QuickJS; sus userdata enlazan al DOM real compartido de Aurora.
- Expone un subconjunto declarativo de nueve interfaces Lua. JavaScript y Lua conservan runtimes distintos y pueden convivir en el mismo documento. El modo Lua sin JS de página no inicializa QuickJS.
- Incluye allocator Lua de 12 MiB por estado, límite de 250.000 instrucciones por llamada protegida/reanudación, límite Wasm de 128 MiB por instancia y cola reentrante acotada.
- `task.spawn`, `task.wait` y un puente mínimo `fetch`/`task.await` con cancelación permiten suspender/reanudar corrutinas. La respuesta solo ofrece `status`, `ok`, `url` y `text()`; no es la Fetch API completa.
- Los scripts clásicos externos implementan `async` y `defer` para JS y Lua; los diferidos conservan el orden de documento antes de `DOMContentLoaded`, los asíncronos no lo bloquean y sí se esperan antes de `load`.
- Se añadieron corpus diferencial contra Lua oficial, pruebas HTML de independencia/convivencia/scheduling, pruebas de estrés, harness nativo C con host DOM simulado, stubs LuaLS generados, matriz de APIs, microbenchmarks y un recorte visual de partituras Seis Tonos.
- La carga de documentos queda protegida por una generación de navegación: respuestas tardías de una URL y CSS de documentos obsoletos no reemplazan ni modifican el documento actual.
- No se modificaron archivos Android ni se añadieron dependencias a la app o paquetes nuevos al proyecto. La integración Android/JNI permanece en la otra rama.

## Evidencia local registrada

- `npm run typecheck`, `npm run build`, `npm run test:lua-runtime` y `node scripts/generate-lua-ls.mjs --check` pasan.
- `npm test`: 157/157 casos pasan, incluidos la demo Seis Tonos con JavaScript de página apagado y la convivencia JS+Lua en el DOM.
- `npm run test:features`: 186/186; `npm run test:interactions`: 13/13; `npm run verify`: canvas correcto y cero problemas.
- `npm run test:html-script-scheduling` pasa con casos para orden `async`/`defer`, navegación concurrente resuelta fuera de orden y CSS obsoleto. `npm run test:lua-runtime`, `npm run test:lua-security-stress`, `npm run benchmark:lua` y `npm run test:lua-native` pasan localmente.
- `npm run test:lua-wasm-differential`: 222/222 casos comparables pasan en la VM Wasm; seis se omiten por políticas explícitas (`os` ×2, `load` ×2, bucle de 3 millones y `collectgarbage`).
- Corpus AST de Seis Tonos contra Lua 5.4.9: 224/228 pasan; cuatro límites documentados del intérprete auxiliar.
- La rama y PR borrador #2 están publicadas en GitHub. Ambos workflows (`push` y `pull_request`) pasaron para el checkpoint anterior `266d061`; la revisión del checkpoint actual queda pendiente de publicarse y correr.

## Criterios del plan que siguen abiertos

La misión **no está completa** según los criterios de aceptación del plan.

1. **Android/JNI:** solo existe un harness nativo con DOM simulado. No implementa la ABI del host Android ni cambia la app; esa integración corresponde a la rama/agente que ya trabaja allí.
2. **Seguridad:** no hay CSP/Same-Origin Policy propia para scripts/recursos ni aislamiento por origen. CORS depende del navegador anfitrión. Las cuotas son por estado, y una llamada C/anfitrión bloqueante no puede interrumpirse. Faltan auditoría adversarial, colección GC forzada/finalizadores y pruebas de acceso cruzado/starvation sostenida.
3. **Scheduler y carga:** módulos Lua/`require`, módulos ES, scripts dinámicos y scheduler formal con políticas de microtareas siguen pendientes. `task.await` solo acepta el token de `fetch` Lua de esta rama; no hay puente para Promises JS arbitrarias ni respuesta `json()`/streams.
4. **APIs:** el contrato y los bindings cubren nueve interfaces. Faltan una superficie web exhaustiva, generación automática de bindings JS/Lua y APIs Lua de formularios, navegación, storage, observers, Canvas 2D, audio, buffers y otras familias del motor.
5. **Interoperabilidad:** no existe conversión/referencia explícita general de valores entre runtimes JavaScript y Lua.
6. **Seis Tonos y demos:** el nuevo recorte ejecuta tres patrones de partitura visual, pero no migra el instrumento/audio, teclado, ritmo, persistencia ni la app completa. Faltan la variante AST ejecutable completa y la demo Nebula en Lua.
7. **Herramientas y rendimiento:** existen anotaciones LuaLS y microbenchmarks de Node con scheduler simulado; faltan REPL/inspector, depuración paso a paso y comparativas con QuickJS, salida traducida, navegador y Android.

Consultar [LUA_SECURITY.md](LUA_SECURITY.md), [LUA_PORTABILITY.md](LUA_PORTABILITY.md), [WEB_API_BINDINGS.md](WEB_API_BINDINGS.md), [SEIS_TONOS_INTEGRATION.md](SEIS_TONOS_INTEGRATION.md) y [POLYGLOT_BENCHMARKS.md](POLYGLOT_BENCHMARKS.md). La PR permanece en borrador y no se fusionará automáticamente.
