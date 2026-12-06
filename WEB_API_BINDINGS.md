# Matriz de APIs web y bindings

Las interfaces de la tabla existen en el contrato `AURORA_WEB_IDL`. “JS” indica el adapter QuickJS existente en `src/engine/js/runtime.ts`; “Lua” indica bindings verificados en `src/engine/lua/`. La igualdad de API entre lenguajes no está completa.

| API | Núcleo Aurora | Binding JS | Binding Lua | Prueba Lua | Limitación / seguridad |
|---|---|---|---|---|---|
| `EventTarget` | nodos y dispatch compartido | Sí | `addEventListener`, `removeEventListener` | evento click y `once` | no todos los tipos de target ni fases están cubiertos |
| `Node` | `src/engine/dom/nodes.ts` | Sí | propiedades y mutación básicas | `textContent`, `appendChild`, identidad | snapshots de colecciones se convierten a tablas |
| `Document` | `Document` compartido | Sí | selectores, `createElement`, `body/head`, título | integración HTML | sin `createTextNode`, traversal completo ni `Range` en Lua |
| `Element` | DOM compartido | Sí | atributos, selectores, `innerHTML`, value/flags | HTML, click | subset; sin bindings formales para todas las interfaces |
| `DOMTokenList` | `ClassList` compartido | Sí | `add/remove/toggle/contains` | clase `active` | errores de tokens siguen límites del core |
| `CSSStyleDeclaration` | estilo inline compartido | Sí | propiedades, `cssText`, `setProperty` | estilos inline | no es CSSOM completo |
| `Event` | `EngineEvent` compartido | Sí | campos, cancelar y propagar | preventDefault y callback | faltan constructores y campos avanzados |
| `Window` | fachada por runtime | Sí | documento, tamaño, timers, rAF y listeners | `resize`, timers, tarea | no hay fetch, location, history ni storage en Lua |
| `Console` | logger del motor | Sí | `log/info/warn/error/print` | errores y logs | salida de valores sigue conversión explícita |
| CSSOM, recursos, Storage, File, Crypto, Fetch | varios módulos o ausentes | cobertura parcial | No | No | no anunciados como soportados |

## Conversión de valores

- Nodos, eventos, clase y estilo cruzan la frontera como `LuaUserdata` opaco, con metatabla controlada.
- `WeakMap` conserva identidad de una referencia host durante la vida del runtime.
- Tablas Lua nunca se convierten implícitamente en objetos JS; secuencias de Web IDL se materializan de forma explícita.
- Objetos host no incluidos en `interfaceForHost` se rechazan.
- Un entero Lua no se convierte implícitamente a `double` cuando puede perder precisión.

Las definiciones y dispatchers deben ampliarse juntos. En este estado, el contrato es descriptivo y no hay generación automática de bindings JS ni validación de cada fila contra una fuente oficial completa de IDL.
