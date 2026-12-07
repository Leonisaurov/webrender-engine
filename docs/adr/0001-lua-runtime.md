# ADR-0001: Runtime Lua oficial en WebAssembly

- Estado: Aceptada para la plataforma web; backend nativo pendiente.
- Fecha: 2026-12-06.

## Contexto

Aurora debe ejecutar Lua como lenguaje propio, conservar su semántica y compartir la plataforma web con QuickJS sin traducir fuente Lua a JavaScript. El intérprete AST de Seis Tonos ofrece una base útil como referencia del corpus diferencial, pero no es la VM oficial ni da garantías equivalentes de compatibilidad, GC o recursos.

## Decisión

- Usar Lua oficial PUC 5.4.9 compilado a WebAssembly con Emscripten para páginas web.
- Crear un estado y una instancia Wasm por runtime de documento; cada estado tiene allocator de 12 MiB, hook con presupuesto compartido de 250.000 instrucciones/trabajo por llamada y límites del módulo de 16 MiB iniciales / 128 MiB máximos. `lstrlib.c` carga un parche de build para descontar trabajo de patrones, búsqueda literal y copia de `gsub`.
- Ejecutar fuente con `luaL_loadbufferx` en modo texto. No ejecutar bytecode no confiable.
- Exponer los servicios Aurora mediante C trampolines estáticos, imports host Emscripten, handles opacos, userdata y las implementaciones declaradas en `AURORA_WEB_IDL`. El descriptor cubre un subconjunto de interfaces y verifica implementaciones/disponibilidad; todavía no genera automáticamente los wrappers ni define una ABI nativa reutilizable.
- Mantener el intérprete AST de Seis Tonos vendorizado para el corpus diferencial; no es fallback del runtime de página. El traductor Lua→JavaScript solo se usa desde una revisión externa fijada en el benchmark, no forma parte del bundle. La demo web de Seis Tonos está adaptada para la VM oficial y aún no incluye audio ni la app completa.
- No introducir una IR común ni LLVM: no hace falta para conservar dos semánticas independientes. WebAssembly empaqueta la VM oficial, no unifica los lenguajes.
- Dejar Lua nativo Android a la rama/agente responsable. Esta rama no cambia dependencias, Gradle o manifiestos de Android.

## Consecuencias

- Una página Lua no necesita QuickJS; el VM ejecuta directamente Lua 5.4.9 y conserva userdata, enteros de 64 bits, metatablas, GC y corrutinas oficiales.
- El build de regeneración requiere Emscripten. El sitio distribuye el loader y Wasm en `public/lua-wasm/`, conserva su licencia y los copia a `dist/lua-wasm/`.
- El hook no puede interrumpir llamadas C/host bloqueantes. Los patrones/búsquedas de `string` cobran el presupuesto compartido; las consultas de selectores desde Lua aplican un límite de trabajo por llamada. La recascada CSS, otros bucles C y operaciones host síncronas requieren cuotas propias. La memoria total entre instancias no tiene cuota y CSP/CORS/origen siguen incompletos. El motor aplica un subset CSP desde cabecera y metas a scripts, bloques/atributos de estilo, imágenes, fuentes y fetch/XHR, con límites descritos en `LUA_SECURITY.md`; no cubre todas las directivas o recursos ni handlers inline. El runtime no se declara sandbox listo para páginas no confiables.
- El contrato actual de bindings es portable a nivel de APIs, pero todavía no define una ABI nativa reutilizable por JNI.
- Los scripts clásicos JS/Lua implementan `async`/`defer`, y los scripts dinámicos conservan el orden de inserción cuando `async = false`. Los módulos Lua se limitan a fuentes estáticas declaradas y precargadas del mismo origen, con exports parciales en ciclos y sin red síncrona desde `require`; módulos ES y carga dinámica siguen pendientes. Lua puede esperar su `fetch` mínimo con `task.await`, pero no Promises JS arbitrarias. QuickJS Promise jobs, `queueMicrotask` y `MutationObserver` usan microtareas del anfitrión; la reanudación Lua de `fetch` sigue pasando por el scheduler de tareas y aún no hay una cola formal compartida entre runtimes. No existe un puente general de valores Lua↔JS y la cobertura de APIs continúa siendo parcial; consultar [POLYGLOT_STATUS.md](../../POLYGLOT_STATUS.md) para el estado vigente.

## Evidencia

- `scripts/build-lua-wasm.sh` verifica la fuente oficial por versión y SHA-256, compila el smoke harness y el adaptador de producción.
- `tests/lua-wasm-smoke.mjs` verifica la API C de Lua oficial bajo Wasm, allocator e instrucciones.
- `tests/lua-runtime.mjs` ejecuta el adaptador de producción con el DOM compartido, corrutinas y límites.
- `tests/lua-modules.mjs` cubre el loader estático, la resolución relativa, identidad, ciclos y fallos de inicialización.
- `tests/lua-security-stress.mjs` y el harness nativo cubren los límites de trabajo del matcher/búsqueda de `string` y que `pcall` no pueda ocultar el agotamiento.
- `tests/html-script-scheduling.mjs` cubre orden clásico, `async`/`defer`, navegación y respuestas tardías.
- `npm test` cubre la carga HTML de scripts Lua inline/externos en Chromium con JavaScript de página desactivado.
