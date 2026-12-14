# Bindings Lua de Aurora

## Ejemplo

```lua
local button = document:getElementById("action")
button.textContent = "Pulsa"
button.classList:add("ready")
button.style.color = "green"
button:addEventListener("click", function(event)
  button.textContent = "Listo"
  event:preventDefault()
end, { once = true })
```

Las llamadas con dos puntos (`:`) siguen la convención Lua para pasar el receiver. El valor obtenido por el código Lua es userdata, no una copia del DOM.

## Handles

`LuaScriptRuntime.hostToLua` acepta solo tipos primitivos y objetos enumerados por `interfaceForHost`. Los objetos web reciben handles userdata con metatablas por interfaz. La identidad de un objeto host se conserva mediante `WeakMap` durante el runtime; el C cuenta las userdata activas para que los finalizadores tardíos no invaliden una referencia nueva. Las asignaciones a propiedades desconocidas o de solo lectura producen un error Lua.

Las operaciones están declaradas en `AURORA_WEB_IDL` y sus implementaciones en `WEB_API_IMPLEMENTATIONS`. Esta tabla aún no cubre todas las APIs existentes en Aurora.

El puente host→Lua rechaza strings de salida superiores a 5 MiB UTF-8 antes de crear un buffer de codificación. Los getters Lua de `textContent`, `innerHTML` e `innerText` verifican 65.536 nodos y 5 MiB UTF-8 antes de acumular texto, serializar HTML o forzar layout; `innerText` comparte con QuickJS el flujo de texto visible y su setter actualiza `textContent`. Las secuencias de resultados admiten hasta 4.096 valores y cada transferencia limita la suma de sus strings a 5 MiB. Los selectores/listados DOM limitan la producción a 4.096 resultados y 65.536 nodos visitados. Los excesos producen error Lua; los datos nunca se truncan.

## Globals y extensiones

- `document`, `window`, `console`, `localStorage` y `sessionStorage` son userdata de fachada. JavaScript y Lua comparten cada área, separada por tipo y origen virtual. En navegador, localStorage y sessionStorage anfitriones sirven de backend con claves bajo un namespace Aurora; el primero sobrevive a recargas y el segundo a la sesión del navegador. Orígenes opacos o contextos sin acceso anfitrión usan memoria.
- `URL(input[, base])` construye una URL con el parser nativo del anfitrión; `base` es opcional para resolver rutas relativas. `href`, `protocol`, `username`, `password`, `host`, `hostname`, `port`, `pathname`, `search` y `hash` se pueden leer y asignar; `origin` es de solo lectura. `searchParams` devuelve el mismo objeto vivo de cada URL. `URLSearchParams(init)` acepta una query como cadena y ofrece `append`, `delete`, `get`, `getAll`, `has`, `set`, `sort` y `toString`; las mutaciones de `url.searchParams` actualizan `url.search`, y asignar una query nueva a `url.search` se refleja en el mismo objeto. Los argumentos de URL y la cadena de inicialización se limitan a un millón de caracteres. No hay init con pares/records ni iteradores de URLSearchParams.
- `FormData([form])` crea un área de pares texto; si recibe un `<form>` Aurora, recoge sus controles `input`, `select` y `textarea` con nombre que estén habilitados, omite controles submit/button/reset/image y casillas no marcadas, y ofrece `append`, `delete`, `get`, `getAll`, `has` y `set`. La recolección Lua es incremental, visita como máximo 65.536 nodos y comprueba antes de acumular más de 4.096 entradas o 4 MiB UTF-8 combinados. Cada instancia conserva esos mismos límites. No admite archivos, iteradores ni envío de formularios.
- `keydown` y `keyup` del canvas pasan por el nodo enfocado y luego por los listeners de `window` en ambos runtimes. `Event.key` conserva la tecla y `preventDefault()` afecta las acciones de teclado por defecto.
- `KeyboardEvent(type, init)` construye un `Event` compartido con `bubbles`, `cancelable`, `key`, `code`, `repeat` y modificadores `altKey`/`ctrlKey`/`shiftKey`/`metaKey`. Como `repeat` es palabra reservada de Lua, léelo con `event["repeat"]` y pásalo como `["repeat"] = true`; `location`, `keyCode` y `which` no están implementados.
- `MouseEvent(type, init)` comparte `clientX`/`clientY`/`pageX`/`pageY`, `button`, `buttons`, `detail`, `relatedTarget` y modificadores con Engine y QuickJS. `screenX`/`screenY` y `movementX`/`movementY` aún no forman parte del subset.
- `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `requestAnimationFrame` y `cancelAnimationFrame` delegan en el scheduler Aurora.
- `task.spawn(fn, ...)`, `task.wait(ms)`, `task.await(promise)` y `task.cancel(thread)` son extensiones de Aurora. `task.wait` suspende/reanuda una corrutina creada con `task.spawn`; su retardo máximo es 60 s. `task.await` solo acepta el token producido por el `fetch` Lua mínimo y solo funciona dentro de una tarea `task.spawn`. Los callbacks de eventos y timers son síncronos y deben crear una tarea explícitamente si necesitan esperar.
- `fetch(url[, options])` solo se puede iniciar dentro de una función `task.spawn`; realiza la solicitud con el `fetch` del anfitrión, `mode: "cors"` y `credentials: "omit"`. Admite URL absolutas o relativas al documento y esquemas `http`, `https` y `data`. Las solicitudes `http(s)` deben tener el mismo origen que `engine.currentUrl`; el runtime rechaza redirecciones antes de que el navegador anfitrión las siga y vuelve a validar la URL final antes de leer el cuerpo. Los documentos de origen opaco (`about:blank`, `data:`) no pueden iniciar solicitudes `http(s)`, aunque sí pueden leer URL `data:`. Los campos admitidos de `options` son `method`, `body` (texto de hasta 1 MiB) y `headers` como array de pares `{{"accept", "text/plain"}}`; acepta hasta 64 pares. El CORS efectivo del navegador anfitrión puede aplicar restricciones adicionales.
- `task.await(fetch(...))` reanuda la misma corrutina con una respuesta Lua que ofrece `status`, `ok`, `url`, `bodyUsed`, `text()` y `json()`. El cuerpo se descarga antes de continuar y se limita a 1 MiB; el runtime exige al menos 64 KiB de espacio Lua libre más el tamaño de las cadenas antes de reanudar. `text()` y `json()` comparten el mismo cuerpo de un solo uso: cualquiera de los dos lo marca consumido antes de devolverlo o decodificarlo, incluso si el análisis JSON falla. `json()` convierte objetos a tablas Lua, arreglos a tablas con índices desde 1 y valores JSON `null` al centinela `json.null`; el resultado está limitado a 32.768 valores, 64 niveles de anidamiento y el espacio disponible del allocator Lua. El token solo puede esperarse una vez por la tarea que inició la solicitud. Los estados HTTP no exitosos se devuelven como respuesta (`ok == false`); los errores de red, URL, límite o análisis JSON se propagan como error Lua. `task.cancel(thread)`, la terminación de la tarea dueña y la destrucción del runtime abortan solicitudes no completadas de esa tarea.
- Los argumentos Lua enlazados como `DOMString` usan `tostring`, incluidos los metamétodos `__tostring`; nil se rechaza salvo que la definición sea nullable.
- `print` escribe al logger de Aurora.

## `Element.dataset`

`dataset` devuelve una fachada `DOMStringMap` viva. Como el metatable de userdata no puede representar claves arbitrarias como `dataset.foo`, usa los métodos Lua `get(key)`, `set(key, value)`, `has(key)`, `delete(key)` y `keys()`. Las claves siguen la conversión camelCase de los atributos `data-*`; `get()` devuelve `nil` si falta, `delete()` devuelve si existía y `keys()` produce un snapshot en orden de atributos. Las mutaciones usan `setAttribute`/`removeAttribute`, por lo que QuickJS y `MutationObserver` las observan. `keys()` limita la lectura a 4.096 claves, 65.536 atributos y 5 MiB UTF-8 combinados. Estos métodos son extensiones Lua; QuickJS conserva el Proxy dinámico estándar.

## Módulos Lua

Las páginas pueden declarar fuentes con `<script type="text/lua-module" src="./lib.lua"></script>`. Estas declaraciones estáticas solo precargan: el chunk se ejecuta la primera vez que `require("./lib")` lo solicita. `require` solo busca fuentes declaradas y precargadas del mismo origen virtual; no hace solicitudes síncronas. Resuelve nombres relativos al módulo llamador, acepta la extensión `.lua` omitida y `init.lua`, y devuelve el mismo valor cacheado para alias que resuelven a la misma URL. Cada chunk recibe dos varargs opcionales: una tabla mutable de exports y una tabla `module` cuyo `module.exports` comienza apuntando a ella. Si no hay `return`, una tabla `exports` con campos devuelve esa tabla; una tabla vacía produce `true`. En ciclos, `require` devuelve la tabla parcial y conserva su identidad; al finalizar, los exports de tabla devueltos o asignados a `module.exports` se copian a la tabla parcial. Si un chunk cíclico devuelve un valor que no es tabla, se rechaza y se invalidan los descendientes recién cargados de ese intento. La inicialización de un módulo es síncrona: `task.wait`, `task.await` y `coroutine.yield` producen error durante ese tramo. Las funciones que exporta pueden ceder después de terminar `require`. `package`, `io`, `load`, `loadfile` y `dofile` siguen sin exponerse.

Por documento se admiten hasta 64 declaraciones y 4 MiB de fuentes agregadas; cada fuente se limita a 1 MiB. Solo funcionan declaraciones estáticas procesadas al cargar el documento; las inserciones dinámicas no precargan módulos.

La superficie de red anterior no es la Fetch API completa: no expone headers de respuesta, buffers, streams, `Request`, `Response`, `AbortSignal`, ni intercambio de promises arbitrarias con JavaScript. Tampoco hay un puente general Lua/JS ni transferencia de buffers. Para scripts clásicos Lua/JS se respetan `async` y `defer`; los scripts clásicos añadidos dinámicamente también se ejecutan, mientras que los módulos ES siguen pendientes.

## Storage

`localStorage` y `sessionStorage` exponen `length`, `key(index)`, `getItem(key)`, `setItem(key, value)`, `removeItem(key)` y `clear()`. JavaScript y Lua comparten los valores de cada área. Los orígenes HTTP(S) se particionan con `URL.origin`, y las áreas local/session son distintas. En navegador, las áreas usan el almacenamiento anfitrión con claves bajo un namespace Aurora y sobreviven a recrear `Engine`; sessionStorage dura la sesión anfitriona. Cada área admite hasta 1.024 claves y 5 MiB UTF-8; el estado restaurado de una instancia está limitado a 10 MiB y 128 orígenes. El host puede aplicar cuotas menores; un fallo de escritura se propaga antes de modificar el área. Si se alcanza el límite de orígenes, el motor descarta primero un bucket vacío; si todos contienen datos, una nueva área falla con `QuotaExceededError`. Los orígenes opacos reciben áreas nuevas por documento y los contextos sin acceso anfitrión usan memoria. No hay sincronización viva entre instancias ni eventos `storage`.

## Scripts clásicos dinámicos

Aurora detecta scripts clásicos que se agregan al DOM. El script inline se ejecuta al procesarse el lote del observador; los externos se descargan en paralelo y cada nodo se ejecuta una sola vez. `script.async` es verdadero por defecto. Al establecer `script.async = false` antes de insertar el elemento, Aurora mantiene una cola de ejecución por orden de inserción, aunque una descarga posterior termine antes. Fuentes inline y externas tienen un límite de 1 MiB UTF-8; por documento se permiten ocho descargas externas simultáneas y 64 en cola. Scripts externos solo pueden venir del mismo origen virtual, omiten credenciales y rechazan redirecciones antes de seguirlas; la URL final se comprueba también como defensa adicional. Navegar o destruir el motor cancela cargas pendientes. El motor descarta la ejecución si el script se desconecta o cambia el documento mientras carga. Módulos dinámicos y `document.write()` durante ejecución no están implementados.
