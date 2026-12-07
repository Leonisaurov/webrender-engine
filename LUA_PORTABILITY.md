# Portabilidad Lua y Android

La plataforma web ejecuta Lua 5.4.9 oficial compilado a WebAssembly. El adaptador C de Aurora presenta userdata y trampolines de llamadas host; `AURORA_WEB_IDL` y `WEB_API_IMPLEMENTATIONS` describen las operaciones compartidas. El intérprete TypeScript de Seis Tonos permanece como referencia del corpus diferencial, no como backend de páginas.

No se añadió ninguna dependencia de package manager para Lua ni se modificó la app Android. La rama de integración Android queda separada para el agente que ya trabaja allí. Este branch verifica solo el backend web/Wasm; no acredita una integración nativa ni una ABI C/TypeScript compartida con JNI.

## Capas del contrato

La portabilidad se describe en capas separadas; una capa no sustituye ni implica las siguientes:

| Capa | Define | Estado en esta rama |
|---|---|---|
| **IDL** | Nombres, herencia, miembros, tipos, opcionalidad y forma conceptual de una API Aurora. | `AURORA_WEB_IDL` es un subconjunto declarativo inspirado en Web IDL; no es un IDL WHATWG completo ni define una llamada C estable. |
| **Binding** | Cómo un lenguaje convierte sus valores, invoca la API, representa objetos y entrega errores/callbacks. | `WEB_API_IMPLEMENTATIONS` y `LuaScriptRuntime` implementan el binding Lua/Wasm en TypeScript; QuickJS tiene wrappers propios. El harness C implementa un host de prueba separado. |
| **ABI host** | Cómo un runtime y un host intercambian operaciones, valores, handles, errores y finalización asíncrona sin compartir punteros de objetos. | No existe todavía una ABI compartida C/TypeScript/JNI. El puente Emscripten vigente es privado del backend Wasm y los números de interfaz/operación se asignan al crear el runtime. La sección siguiente fija un contrato mínimo propuesto. |
| **Runtime** | Quién interpreta la fuente y gobierna estado, memoria, ejecución y corrutinas. | PUC Lua 5.4.9 oficial en Wasm para páginas; el harness compila la misma versión nativa. JavaScript continúa en QuickJS. |
| **IR** | Una representación común de instrucciones o valores de ejecución entre lenguajes. | No se define ni se necesita para este diseño. IDL y ABI no son una IR; Lua conserva su fuente, valores, GC y semántica oficiales. No se comparte bytecode Lua con JavaScript. |

### ABI portable mínima propuesta

Este es el contrato de diseño para una futura implementación host; **no describe una ABI ya implementada ni una integración Android**. Su versión debe negociarse al crear el contexto antes de registrar interfaces o callbacks.

1. **Contexto y operación.** Cada runtime recibe un `context_id` opaco, aislado de otros runtimes y renovado al destruir/recrear el contexto. Una llamada usa la versión negociada, una clave de operación canónica (por ejemplo `Node.appendChild`), un handle de destino opcional y una secuencia acotada de valores etiquetados. Los `interface_id`/`operation_id` secuenciales que hoy asigna `LuaScriptRuntime` solo valen dentro de esa instancia; no se deben persistir ni usar como IDs de protocolo.
2. **Handles.** Un handle portable es un token de tabla, no una dirección: `slot:uint32 + generation:uint32`, siempre relativo a un `context_id`. Cero/cero es inválido. El host valida contexto vivo, generación, slot y tipo de interfaz esperado en cada uso. Reutilizar un slot incrementa su generación; cerrar el contexto invalida todos sus handles. La igualdad de handles vivos en el mismo contexto representa identidad de objeto. No se entrega al código de página un puntero de objeto C/JS, `lua_State *`, dirección Wasm ni callback nativo.
3. **Valores.** El conjunto mínimo etiquetado es `Undefined`, `Null`, `Boolean`, `Int64`, `Float64`, `Utf8String`, `Handle` y `Sequence<Value>`. La secuencia tiene longitud explícita y cuotas de profundidad, elementos y bytes; la ABI no stringifya tablas Lua ni acepta punteros como valores. Cada binding aplica las conversiones IDL propias de su lenguaje. Si un binding mapea tanto `Undefined` como `Null` a `nil`, esa conversión pierde la distinción y debe documentarse por miembro; para preservarla necesita una representación Lua explícita. La ABI conserva las etiquetas hasta esa conversión.
4. **Strings y bytes.** Los strings son UTF-8 con longitud en bytes, no terminación NUL como parte del valor; el límite se valida antes de reservar/copiar. Un slice o buffer temporal solo vive durante la llamada que lo consume y no puede guardarse en un handle ni volver a la página como dirección. La primera versión no expone buffers binarios; añadirlos requiere tipo, cuota y reglas de ownership explícitos.
5. **Errores.** Una operación responde con `status` (`OK`, `TYPE`, `STALE_HANDLE`, `SECURITY`, `QUOTA`, `CANCELLED`, `HOST_ERROR`) y, si falla, un mensaje UTF-8 acotado. El binding convierte el resultado a la excepción/error propio del runtime. Nunca se hace `longjmp` de Lua a través de TypeScript, JNI u otro frame de FFI; la excepción se traduce en el límite C y regresa a Lua mediante su mecanismo protegido.
6. **Callbacks.** Registrar una función devuelve un `callback_handle` opaco, contexto-local y retenido explícitamente. El host invoca ese token a través del dispatcher del runtime dueño; `retain`/`release` tienen balance verificable, `once` libera tras la primera llamada y cerrar/cancelar elimina las referencias pendientes. El token no contiene ni revela `lua_topointer`, `luaL_ref`, `jobject`, puntero de función ni dirección de página.
7. **Async.** Iniciar una operación produce un `async_id` opaco y one-shot, asociado a contexto y tarea propietarios. Termina una sola vez como `Fulfilled(values)` o `Rejected(error)`, o se cancela. Completar/cancelar verifica generación y propiedad antes de reanudar; las referencias a coroutine/callback se retienen hasta una ruta terminal y se liberan entonces. No se almacena una dirección de stack ni un `lua_State *` para reanudar más tarde. El scheduler entrega la finalización al runtime en su turno; esta versión no equipara promesas JS con corrutinas Lua.

Las llamadas C internas pueden usar temporales del ABI nativo, pero su layout, ownership y vida útil deben permanecer privados del adaptador. La prohibición es exponer esas direcciones como identidad o valor de página, conservarlas tras el frame de llamada, o depender de que Wasm, JNI y C++ compartan la misma dirección.

### Diferencia con el código actual

- `src/engine/lua/wasm/aurora_lua.c` recibe de Emscripten el `lua_State *` como entero para los trampolines host. La capa JS de confianza lo usa para inspeccionar la pila; el código de página solo recibe userdata/metatablas y no ese entero. Es un detalle del bridge Wasm, no un contrato portable.
- Cada userdata C guarda un `uint32_t` `handle_id` y el tipo queda en su metatable. El registry Lua usa valores débiles para conservar identidad; el GC llama a los callbacks host de retain/release. El mapa TypeScript limita esos tokens al runtime. El harness nativo usa otro payload (`context *`, generación e índice) dentro de su propio userdata: tampoco lo expone a Lua como puntero dereferenciable, pero no comparte layout con Wasm.
- `LuaFunctionToken` conserva un `lua_topointer` para comparar funciones dentro del backend y un `luaL_ref` para retenerlas en el registry. Los jobs de fetch y tareas usan IDs/registros locales; `task.await` solo acepta un token interno de `fetch`. Esos detalles actuales no forman la ABI portable propuesta.
- Strings se leen del stack con longitud (`lua_tolstring`) y se copian a JS; al empujar, se usa `lua_pushlstring`. `withCString` se reserva para nombres/argumentos de funciones C. Los errores host se convierten en strings Lua y el trampoline transforma su retorno negativo en `lua_error`. Esto es una traducción local, sin códigos de error estructurados comunes.
- El harness nativo verifica VM, allocator, budget, userdata host, propiedad `textContent`, registry de listener, identidad y callback. No implementa `context_id`, mensajes de valores etiquetados, negociación/versionado, error codes portables ni async host; tampoco acredita JNI o un binding TypeScript reutilizable.

## Requisitos pendientes para Android

1. Elegir y enlazar Lua 5.4 nativo sin incorporar QuickJS al path Lua ni añadir dependencias a Android.
2. Implementar userdata/handles estables sobre las APIs nativas del DOM de esa app.
3. Implementar y negociar el contrato mínimo propuesto en [ADR-0002](docs/adr/0002-portable-lua-host-abi.md), reutilizando las definiciones IDL sin compartir punteros ni asumir un layout común de memoria.
4. Integrar el binding del host nativo real de la app y extender el harness para cubrir sus handles, conversiones, errores, eventos y operaciones async. El harness actual usa un DOM simulado y solo valida una comunicación C/Lua local, distinta de la ABI propuesta.
5. Integrar mediante el agente de Android cuando su rama y harness estén listos; este branch no los modifica.

La política indicada por el usuario es evitar dependencias nuevas en Android; este branch no altera su Gradle ni manifiestos.

## Harness nativo de Lua sin QuickJS

`scripts/build-lua-native-harness.sh` compila la VM oficial Lua 5.4.9 con un compilador C del sistema y ejecuta `scripts/lua-native-harness.c`. La compilación usa el directorio indicado por `LUA_SRC`; si no existe, descarga el tarball oficial y verifica su SHA-256 antes de compilar. El harness no enlaza QuickJS, Emscripten, Chromium ni paquetes npm.

Para ejecutarlo desde la raíz del repositorio:

```sh
LUA_SRC=/ruta/a/lua-5.4.9/src scripts/build-lua-native-harness.sh
```

El host mínimo de prueba modela un `document:getElementById()` que devuelve userdata con handles opacos, una propiedad `textContent`, identidad de handle y un listener `click` retenido con referencias del registro Lua. La prueba también verifica cancelación/liberación del listener, corrutinas, valores y metatablas Lua, una cuota compartida de instrucciones/trabajo heredada por corrutinas y consumida por el matcher de `string.find`/`match`/`gsub` y las búsquedas literales, rechazo no absorbible por `pcall`, un asignador con límite por estado y que `lua_close` libera sus asignaciones.

Este harness demuestra que la VM Lua y un adaptador C pequeño pueden comunicarse sin QuickJS. Su DOM es un host de prueba local: no prueba integración con el DOM de la app Android, JNI, una ABI entre C y TypeScript, ni sustitución del runtime JavaScript en Android. El agente de Android debe integrar su host nativo en su rama sin añadir dependencias a la app.
