# Seguridad del runtime Lua

## Controles actuales

- Un estado Lua oficial y una instancia Wasm por `LuaScriptRuntime`; al cambiar de documento se dispone el anterior.
- Cada estado usa `lua_newstate` con allocator de 12 MiB. La memoria Wasm del módulo tiene 16 MiB iniciales y 128 MiB máximos por instancia.
- Hook de Lua cada 1.000 instrucciones y presupuesto de 250.000 por chunk, callback protegido o reanudación de tarea. Los wrappers de `pcall`, `xpcall` y `coroutine.resume` propagan el agotamiento para evitar que Lua lo capture y siga ejecutando.
- C stack de Emscripten configurado a 1 MiB.
- El módulo abre solo las bibliotecas base, table, string, math, utf8 y coroutine. `io`, `os`, `debug`, `package`, `require`, `load`, `loadfile`, `dofile` y `collectgarbage` no se exponen. `print` se enlaza a la consola Aurora.
- `loadbufferx` recibe modo `text`, así que los chunks binarios no se aceptan.
- Los objetos host deben corresponder a interfaces registradas; se representan mediante userdata opaco y se validan en cada llamada. El C cuenta las userdata activas por handle, así que un finalizador tardío no libera una userdata nueva que reutiliza el objeto.
- Timers, referencias de funciones y listeners se cancelan/liberan al disponer el runtime. Los callbacks reentrantes se aplazan; cada vaciado procesa como máximo 64 callbacks o 25 ms y descarta la cola restante si agota el presupuesto. La cola tiene un máximo de 1.024 callbacks.
- `task.wait` limita su retardo a 60.000 ms.
- `StorageArea` está limitada a 1.024 claves y 5 MiB UTF-8, compartidos por JavaScript y Lua durante el documento activo. La cuota no persiste ni se aplica por origen.
- El `fetch` Lua mínimo solo acepta `http`, `https` y `data`, fuerza `mode: "cors"` y `credentials: "omit"`, limita el texto de respuesta y el cuerpo de petición a 1 MiB, y limita a 64 las solicitudes vivas por runtime. Antes de copiar una respuesta a Lua, comprueba que queda al menos el tamaño UTF-8 de las cadenas más 64 KiB del presupuesto del allocator. `response:json()` limita la decodificación a 32.768 valores y 64 niveles, y comprueba el espacio Lua disponible antes de crear tablas. Cancelar/terminar la tarea dueña o disponer el runtime aborta la solicitud mediante `AbortController`.
- `tests/lua-security-stress.mjs` genera presión de asignaciones sobre wrappers DOM, repite seis agotamientos de instrucciones con ejecuciones válidas entre ellos y verifica que al disponer el runtime se cancelen timers, callbacks y tareas. La prueba de cola reentrante verifica el límite de 64 callbacks por vaciado.

## Riesgos no resueltos

- El límite de 12 MiB es por `lua_State`; los estados de una instancia comparten la memoria lineal, limitada a 128 MiB. No hay cuota global entre documentos/runtime instances ni límites de tiempo para inicializar muchas instancias.
- El hook no puede interrumpir una llamada C bloqueante ni una operación síncrona del host; el presupuesto por bytecode no pone un límite temporal a una sola operación de plataforma. Las bibliotecas Lua conservadas y las conversiones de bindings requieren revisión específica para coste adversarial.
- CORS se delega al `fetch` del navegador anfitrión para las solicitudes Lua; no equivale a aplicar el origen del documento emulado. CSP y Same-Origin Policy propias de Aurora no filtran scripts ni solicitudes, y el loader de scripts sigue fuera de esas políticas.
- Hay un estado por documento, pero no un broker de capacidades por origen ni pruebas de aislamiento cross-origin.
- `tests/lua-runtime.mjs` fuerza una colección completa desde el host y verifica que se libere el handle de una userdata Lua ya inalcanzable. Aún faltan pruebas adversariales de reutilización/orden de finalizadores, starvation sostenida y acceso cruzado entre orígenes.
- No se ha completado una auditoría del C adapter, de Emscripten ni de la frontera de callbacks; no considerar el runtime sandbox listo para Internet.

WebAssembly y estos límites de recursos reducen el alcance de fallos, pero no demuestran por sí solos aislamiento de seguridad. No afirmar que el runtime está listo para páginas no confiables hasta cerrar los puntos pendientes y completar una auditoría específica.
