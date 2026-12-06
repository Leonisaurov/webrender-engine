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
- Scripts de página tienen un máximo de 1 MiB UTF-8 por fuente; solo ocho cargas externas están activas y 64 esperan por documento. El loader bloquea scripts externos fuera del origen virtual, omite credenciales, rechaza redirecciones antes de seguirlas y aborta solicitudes al navegar o destruir el motor.
- `localStorage` y `sessionStorage` son áreas distintas por origen, compartidas por JavaScript y Lua, en memoria por instancia `Engine`. Cada área limita 1.024 claves y 5 MiB UTF-8; el total limita 10 MiB y 128 orígenes. Las entradas obviamente grandes se rechazan antes de codificar UTF-8. No hay persistencia en disco ni eventos `storage`.
- El `fetch` Lua mínimo solo acepta `http`, `https` y `data`, fuerza `mode: "cors"` y `credentials: "omit"`, limita el texto de respuesta y el cuerpo de petición a 1 MiB, y limita a 64 las solicitudes vivas por runtime. `http(s)` debe coincidir exactamente con el origen virtual de `engine.currentUrl`; los documentos opacos no pueden hacer esas solicitudes y se rechazan todas las redirecciones antes de que el navegador las siga. La URL final también se valida antes de leer el cuerpo como defensa adicional. `data:` sigue permitido por no hacer solicitudes de red. Antes de copiar una respuesta a Lua, comprueba que queda al menos el tamaño UTF-8 de las cadenas más 64 KiB del presupuesto del allocator. `response:json()` limita la decodificación a 32.768 valores y 64 niveles, y comprueba el espacio Lua disponible antes de crear tablas. Cancelar/terminar la tarea dueña o disponer el runtime aborta la solicitud mediante `AbortController`.
- `tests/lua-security-stress.mjs` genera presión de asignaciones sobre wrappers DOM, repite seis agotamientos de instrucciones con ejecuciones válidas entre ellos y verifica que al disponer el runtime se cancelen timers, callbacks y tareas. La prueba de cola reentrante verifica el límite de 64 callbacks por vaciado.

## Riesgos no resueltos

- El límite de 12 MiB es por `lua_State`; los estados de una instancia comparten la memoria lineal, limitada a 128 MiB. No hay cuota global entre documentos/runtime instances ni límites de tiempo para inicializar muchas instancias.
- El hook no puede interrumpir una llamada C bloqueante ni una operación síncrona del host; el presupuesto por bytecode no pone un límite temporal a una sola operación de plataforma. Las bibliotecas Lua conservadas y las conversiones de bindings requieren revisión específica para coste adversarial.
- El loader de scripts JS/Lua y los loaders que leen texto CSS/SVG aceptan solo recursos de red del mismo origen virtual, omiten credenciales, rechazan redirecciones antes de seguirlas y verifican las URL finales como defensa adicional. `@font-face` acepta solo URL del mismo origen virtual o `data:`; `FontFace.load()` todavía queda bajo la política de red del host y no permite configurar su modo de redirección. Un documento opaco nunca resuelve URL relativas contra el host.
- Las imágenes directas del origen real del host se bloquean si el documento virtual tiene otro origen. Imágenes de otros orígenes siguen siendo pasivas, usan `crossOrigin = "anonymous"` y no reintentan mediante una imagen sin CORS. No se ofrece una política CORS virtual completa.
- El navegador anfitrión puede aplicar CORS adicional; su origen real no se sustituye por el origen virtual. Hay una política restrictiva parcial para los bridges JS/Lua y recursos activos, pero todavía no hay CSP Aurora ni una Same-Origin Policy completa del motor.
- Hay un estado por documento, pero no un broker de capacidades por origen ni pruebas de aislamiento cross-origin.
- `tests/lua-runtime.mjs` fuerza una colección completa desde el host y verifica que se libere el handle de una userdata Lua ya inalcanzable. Aún faltan pruebas adversariales de reutilización/orden de finalizadores, starvation sostenida y acceso cruzado entre orígenes.
- No se ha completado una auditoría del C adapter, de Emscripten ni de la frontera de callbacks; no considerar el runtime sandbox listo para Internet.

WebAssembly y estos límites de recursos reducen el alcance de fallos, pero no demuestran por sí solos aislamiento de seguridad. No afirmar que el runtime está listo para páginas no confiables hasta cerrar los puntos pendientes y completar una auditoría específica.
