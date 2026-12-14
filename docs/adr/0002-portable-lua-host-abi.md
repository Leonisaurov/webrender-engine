# ADR-0002: Contrato portable para el ABI host de Lua

- Estado: Propuesta; contrato de diseño pendiente de implementación y validación entre backends.
- Fecha: 2026-12-07.

## Contexto

La integración web ejecuta Lua 5.4.9 oficial en WebAssembly. `AURORA_WEB_IDL` describe una parte de las APIs Aurora y `WEB_API_IMPLEMENTATIONS` junto con `LuaScriptRuntime` las adapta a Lua. El adaptador actual usa imports/trampolines de Emscripten. El harness nativo registra funciones C directamente en Lua y representa sus userdata con un payload distinto. Ninguno de los dos establece un ABI reutilizable por C, TypeScript y JNI.

Conviene separar cinco capas que cumplen funciones diferentes:

| Capa | Responsabilidad | Ejemplo/estado |
|---|---|---|
| IDL | Declarar interfaces, miembros, tipos y conversiones conceptuales. | `AURORA_WEB_IDL` es un subset inspirado en Web IDL, no un estándar completo ni un ABI. |
| Binding | Mapear valores y llamadas del lenguaje a las APIs IDL y representar callbacks/errores. | `LuaScriptRuntime` y `WEB_API_IMPLEMENTATIONS` implementan el binding Lua/Wasm; el harness C tiene uno propio y limitado. |
| ABI host | Transportar llamadas, valores, handles, errores y finalizaciones entre runtime y host. | No hay contrato común implementado entre C, TypeScript y JNI. |
| Runtime | Interpretar y ejecutar el lenguaje, poseer memoria, GC y corrutinas. | Lua oficial 5.4.9 en Wasm; QuickJS sigue ejecutando JavaScript. |
| IR | Representar instrucciones o estado para una máquina virtual común. | No se define: compartir una ABI de host no requiere traducir ni unificar Lua y JavaScript. |

El puente Wasm actual pasa un `lua_State *` como entero a las funciones importadas de Emscripten para que el código JS de confianza opere sobre la pila. Los objetos Lua usan un `uint32_t` de tabla como userdata y metatable para el tipo. TypeScript también conserva tokens internos de función y registros de tarea locales. El código de página no recibe esas direcciones, pero esos detalles son propios del backend. El harness nativo guarda contexto, generación e índice en su userdata; tampoco es el mismo layout ni una ABI compartida.

## Decisión propuesta

Definir una ABI host lógica, versionada y aislada por contexto. El contrato describe campos y ownership, no una estructura C empaquetada ni offsets de memoria; cada backend puede serializar los mensajes de forma distinta. Los nombres canónicos de operación (por ejemplo, `Node.appendChild`) son claves de protocolo; los IDs numéricos solo podrán usarse si una tabla estable y versionada los define. La negociación de versión y capacidades ocurre antes de registrar APIs.

La versión mínima del contrato debe incluir:

1. **Contexto.** Un `context_id` opaco identifica una instancia de runtime. Todos los handles, callbacks y tareas asíncronas pertenecen a un contexto y dejan de ser válidos al cerrarlo.
2. **Handles de objetos.** Cada handle es el par `slot:uint32, generation:uint32`, relativo al contexto, nunca una dirección. `0/0` es inválido. El host valida contexto, slot, generación y tipo de interfaz en cada llamada; al reutilizar un slot incrementa la generación. La igualdad dentro del contexto representa identidad mientras ambos handles sigan vivos.
3. **Valores y secuencias.** Valores etiquetados: `Undefined`, `Null`, `Boolean`, `Int64`, `Float64`, `Utf8String`, `Handle` y `Sequence<Value>`. Las secuencias llevan longitud y tienen límites acordados de bytes, elementos y profundidad, comprobados antes de asignar memoria. El binding aplica las conversiones declaradas por IDL; no se stringifyan tablas ni se reinterpretan valores como punteros. Si un binding mapea `Undefined` y `Null` a `nil`, pierde la distinción y debe documentarlo por miembro; preservarla requiere una representación Lua explícita.
4. **Strings.** Un string ABI es UTF-8 válido con longitud explícita en bytes; NUL es contenido posible y nunca terminador implícito. Se valida el tamaño antes de copiar o reservar. Un slice temporal solo se presta durante la llamada actual y no se conserva. Si Lua aporta bytes que no son UTF-8 a un miembro IDL `string`, el binding los rechaza; datos binarios requieren un tipo separado, cuotas y ownership explícitos. La primera versión no define buffers binarios.
5. **Errores.** Cada operación devuelve estado `OK`, `TYPE`, `STALE_HANDLE`, `SECURITY`, `QUOTA`, `CANCELLED` o `HOST_ERROR`, más un mensaje UTF-8 acotado al fallar. El binding lo convierte al error del lenguaje. Ningún `longjmp` ni excepción cruza un límite FFI: el adaptador traduce el fallo y usa el mecanismo protegido del runtime para entregarlo.
6. **Callbacks.** Registrar una función entrega un `callback_handle` opaco, local al contexto y retenido explícitamente. El dispatcher del runtime propietario lo invoca; `retain`/`release` deben balancearse, `once` se libera tras la primera invocación y cerrar/cancelar elimina registros pendientes. El token nunca contiene ni revela `lua_topointer`, `luaL_ref`, `jobject`, puntero de función o dirección de página.
7. **Async.** Cada operación asíncrona produce un `async_id` opaco, local a contexto/tarea y de un solo uso. El resultado terminal es `Fulfilled(values)`, `Rejected(error)` o cancelación; el host verifica propiedad y vigencia antes de reanudar. Se retienen referencias a coroutine/callback hasta una única ruta terminal y se liberan después. El scheduler entrega la continuación al runtime en su turno; no guarda direcciones de stack, `lua_State *` ni asume que una Promise JS equivale a una coroutine Lua. La versión inicial no asimila Promises arbitrarias.

Las implementaciones pueden usar direcciones temporales privadas dentro de un adaptador nativo. No pueden exponerlas como identidad o valor de página, conservarlas fuera del frame que las presta, ni asumir que Wasm, C, TypeScript y JNI comparten direcciones o layout.

## Consecuencias y límites

- IDL puede reutilizarse como descripción de APIs, pero por sí sola no genera bindings ni garantiza ABI. El contrato tampoco unifica runtimes, GC, bytecode ni semántica de valores.
- La implementación futura necesitará una tabla de operaciones estable/versionada, registros de handles con generación, límites explícitos, traducción estructurada de errores y gestión de vida útil de callbacks/tareas en cada host.
- El bridge de Emscripten vigente no se vuelve portable por cumplir parcialmente estas reglas: sus IDs se asignan al construir `LuaScriptRuntime`, su userdata Wasm contiene un ID de tabla de 32 bits y sus callbacks/tareas son locales al runtime.
- El harness `scripts/lua-native-harness.c` valida Lua nativo con un DOM simulado, allocator, budget, userdata y listener. Su userdata usa contexto, generación e índice C, y sus callbacks son referencias del registry Lua. No valida versionado, el conjunto de valores, límites ABI, la traducción de errores ni la finalización async del contrato propuesto.
- La propuesta no define el transporte binario, negociación de capacidades detallada, formato wire, reglas completas de coerción Web IDL, buffers, streaming, reentrada entre hilos ni un puente general de valores Lua↔JS. Se deben fijar antes de declarar una implementación compatible.
- Android/JNI queda fuera de este ADR de implementación: no se cambian Gradle, manifiestos, C ni la rama del agente Android. El host nativo deberá adoptar el contrato en su propia integración sin añadir dependencias a la app.

La especificación de capas y el resumen del estado actual viven en [LUA_PORTABILITY.md](../../LUA_PORTABILITY.md). La decisión aceptada sobre el runtime web está en [ADR-0001](0001-lua-runtime.md).
