# Estado de Aurora Polyglot

## Alcance entregado en `feat/lua-runtime`

- Ejecuta fuente Lua con la VM oficial Lua 5.4.9 compilada a WebAssembly, separada de QuickJS; sus userdata enlazan al DOM real compartido de Aurora.
- Expone un subconjunto declarativo de diez interfaces Lua. JavaScript y Lua conservan runtimes distintos y pueden convivir en el mismo documento. El modo Lua sin JS de página no inicializa QuickJS.
- Incluye allocator Lua de 12 MiB por estado, límite de 250.000 instrucciones por llamada protegida/reanudación, límite Wasm de 128 MiB por instancia y cola reentrante acotada.
- `task.spawn`, `task.wait` y un puente mínimo `fetch`/`task.await` con cancelación permiten suspender/reanudar corrutinas. La respuesta ofrece `status`, `ok`, `url`, `text()` y `json()` de un solo uso; no es la Fetch API completa.
- `localStorage` y `sessionStorage` ofrecen áreas distintas, separadas por origen para URL con origen normal, compartidas por JS y Lua, y conservadas en memoria durante la vida de la instancia `Engine` al navegar entre documentos. Cada área admite hasta 1.024 claves y 5 MiB UTF-8; todas las áreas juntas tienen un presupuesto de 10 MiB y 128 orígenes por `Engine`. Se eliminan buckets vacíos primero; un origen nuevo se rechaza si todos los buckets existentes contienen datos. Las URL con origen opaco reciben áreas nuevas por documento. No hay persistencia en disco ni almacenamiento compartido entre instancias de `Engine`.
- Los scripts clásicos externos implementan `async` y `defer` para JS y Lua; el loader también detecta scripts clásicos dinámicos. Cada fuente tiene límite de 1 MiB UTF-8, hay un máximo de ocho descargas externas activas y 64 en cola por documento, y navegar aborta las cargas pendientes. Los externos dinámicos descargan en paralelo, y `script.async = false` conserva su orden de inserción. Los externos diferidos mantienen el orden de documento antes de `DOMContentLoaded`; async no lo bloquea y se espera antes de `load`.
- Hay una política de origen restrictiva parcial: `fetch`/XHR, scripts externos, CSS y SVG se limitan al origen virtual; las fuentes que el motor lee también se limitan a ese origen o `data:`; las imágenes directas al origen anfitrión se bloquean si el origen virtual difiere. Los bridges rechazan redirecciones antes de seguirlas, se omiten credenciales y se valida la URL final antes de consumir respuestas. `FontFace.load()` no expone control del modo de redirección.
- Se añadieron corpus diferencial contra Lua oficial, pruebas HTML de independencia/convivencia/scheduling, pruebas de estrés, harness nativo C con host DOM simulado, stubs LuaLS generados, matriz de APIs, microbenchmarks y demos parciales Seis Tonos y Nebula en Lua.
- La carga de documentos queda protegida por una generación de navegación: respuestas tardías de una URL y CSS de documentos obsoletos no reemplazan ni modifican el documento actual.
- No se modificaron archivos Android ni se añadieron dependencias a la app o paquetes nuevos al proyecto. La integración Android/JNI permanece en la otra rama.

## Evidencia local registrada

- `npm run typecheck`, `npm run build`, `npm run test:lua-runtime`, `npm run test:lua-bindings`, `npm run test:storage`, `npm run test:resources-origin` y `node scripts/generate-lua-ls.mjs --check` pasan.
- `npm test`: 161/161; incluye Nebula Lua, persistencia de tema/ciclo al volver al mismo origen, convivencia de DOM JS/Lua y Storage por tipo/origen/navegación.
- `npm run test:features`: 188/188; `npm run test:interactions`: 13/13; `npm run verify`: canvas correcto y cero problemas.
- `npm run test:html-script-scheduling` pasa con orden `async`/`defer`, cargas acotadas, credenciales omitidas, rechazo previo de redirecciones, bloqueo de scripts del host para un origen virtual distinto y navegación concurrente. `npm run test:lua-runtime`, `npm run test:lua-security-stress`, `npm run benchmark:lua` y `npm run test:lua-native` pasan localmente.
- `npm run test:lua-wasm-differential`: 222/222 casos comparables pasan en la VM Wasm; seis se omiten por políticas explícitas (`os` ×2, `load` ×2, bucle de 3 millones y `collectgarbage`).
- Corpus AST de Seis Tonos contra Lua 5.4.9: 224/224 casos comparables pasan; cuatro se omiten por límites documentados del intérprete auxiliar.
- La rama y PR borrador #2 están publicadas en GitHub. Los workflows remotos (`push` y `pull_request`) pasaron para `f567bd0`; la PR continúa abierta en borrador y no está fusionada.

## Criterios del plan que siguen abiertos

La misión **no está completa** según los criterios de aceptación del plan.

1. **Android/JNI:** solo existe un harness nativo con DOM simulado. No implementa la ABI del host Android ni cambia la app; esa integración corresponde a la rama/agente que ya trabaja allí.
2. **Seguridad:** las comprobaciones de origen son parciales y restrictivas; no hay CSP ni una Same-Origin Policy completa. CORS sigue dependiendo del navegador anfitrión y sus solicitudes usan el origen real de la app, no el virtual, por lo que algunos recursos remotos válidos pueden fallar. Las cuotas de memoria son por estado, y una llamada C/anfitrión bloqueante no puede interrumpirse. El harness fuerza GC y verifica liberación de handles, pero faltan pruebas adversariales de finalizadores, acceso cruzado/starvation sostenida y auditoría del C adapter.
3. **Scheduler y carga:** módulos Lua/`require`, módulos ES y scheduler formal con políticas de microtareas siguen pendientes. Los scripts clásicos dinámicos ya se cargan una vez; externos descargan en paralelo y los que usan `async=false` se ejecutan en orden de inserción, con guardas de generación. No hay módulos dinámicos. `task.await` solo acepta el token de `fetch` Lua de esta rama; no hay puente para Promises JS arbitrarias ni respuesta con streams.
4. **APIs:** el contrato y los bindings cubren diez interfaces. Faltan una superficie web exhaustiva, generación automática de wrappers, formularios, navegación, observers, Canvas 2D, audio, buffers y otras familias. Storage vive solo en memoria de cada instancia `Engine`; no se guarda en disco.
5. **Interoperabilidad:** no existe conversión/referencia explícita general de valores entre runtimes JavaScript y Lua.
6. **Seis Tonos y demos:** el recorte de Seis Tonos ejecuta tres patrones de partitura visual, pero no migra el instrumento/audio, teclado, ritmo, persistencia ni la app completa. Nebula tiene una variante Lua estática con navegación, tema, modal, tabs, FAQ y validación básica de formularios; guarda y restaura tema/ciclo durante la vida en memoria de la instancia `Engine`, pero no migra animaciones/contadores completos ni backend.
7. **Herramientas y rendimiento:** existen anotaciones LuaLS y microbenchmarks de Node con scheduler simulado; faltan REPL/inspector, depuración paso a paso y comparativas con QuickJS, salida traducida, navegador y Android.

Consultar [LUA_SECURITY.md](LUA_SECURITY.md), [LUA_PORTABILITY.md](LUA_PORTABILITY.md), [WEB_API_BINDINGS.md](WEB_API_BINDINGS.md), [SEIS_TONOS_INTEGRATION.md](SEIS_TONOS_INTEGRATION.md) y [POLYGLOT_BENCHMARKS.md](POLYGLOT_BENCHMARKS.md). La PR permanece en borrador y no se fusionará automáticamente.
