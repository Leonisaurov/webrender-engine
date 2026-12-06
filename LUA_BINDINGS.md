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

## Globals y extensiones

- `document`, `window`, `console`, `localStorage` y `sessionStorage` son userdata de fachada. Ambos nombres de almacenamiento comparten el área `StorageArea` de este documento, que también usa JavaScript; el área se borra al cargar el documento siguiente y no persiste en disco.
- `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `requestAnimationFrame` y `cancelAnimationFrame` delegan en el scheduler Aurora.
- `task.spawn(fn, ...)`, `task.wait(ms)`, `task.await(promise)` y `task.cancel(thread)` son extensiones de Aurora. `task.wait` suspende/reanuda una corrutina creada con `task.spawn`; su retardo máximo es 60 s. `task.await` solo acepta el token producido por el `fetch` Lua mínimo y solo funciona dentro de una tarea `task.spawn`. Los callbacks de eventos y timers son síncronos y deben crear una tarea explícitamente si necesitan esperar.
- `fetch(url[, options])` solo se puede iniciar dentro de una función `task.spawn`; realiza la solicitud con el `fetch` del anfitrión, `mode: "cors"` y `credentials: "omit"`. Admite URL absolutas o relativas al documento y esquemas `http`, `https` y `data`. Los campos admitidos de `options` son `method`, `body` (texto de hasta 1 MiB) y `headers` como array de pares `{{"accept", "text/plain"}}`; acepta hasta 64 pares. Las restricciones CORS efectivas son las del navegador anfitrión; esto todavía no aplica una CSP ni una Same-Origin Policy propia del documento emulado.
- `task.await(fetch(...))` reanuda la misma corrutina con una respuesta Lua que ofrece `status`, `ok`, `url`, `bodyUsed`, `text()` y `json()`. El cuerpo se descarga antes de continuar y se limita a 1 MiB; el runtime exige al menos 64 KiB de espacio Lua libre más el tamaño de las cadenas antes de reanudar. `text()` y `json()` comparten el mismo cuerpo de un solo uso: cualquiera de los dos lo marca consumido antes de devolverlo o decodificarlo, incluso si el análisis JSON falla. `json()` convierte objetos a tablas Lua, arreglos a tablas con índices desde 1 y valores JSON `null` al centinela `json.null`; el resultado está limitado a 32.768 valores, 64 niveles de anidamiento y el espacio disponible del allocator Lua. El token solo puede esperarse una vez por la tarea que inició la solicitud. Los estados HTTP no exitosos se devuelven como respuesta (`ok == false`); los errores de red, URL, límite o análisis JSON se propagan como error Lua. `task.cancel(thread)`, la terminación de la tarea dueña y la destrucción del runtime abortan solicitudes no completadas de esa tarea.
- Los argumentos Lua enlazados como `DOMString` usan `tostring`, incluidos los metamétodos `__tostring`; nil se rechaza salvo que la definición sea nullable.
- `print` escribe al logger de Aurora.

La superficie de red anterior no es la Fetch API completa: no expone headers de respuesta, buffers, streams, `Request`, `Response`, `AbortSignal`, ni intercambio de promises arbitrarias con JavaScript. Tampoco existen módulos Lua, puente general Lua/JS o transferencia de buffers. Para scripts clásicos Lua/JS se respetan `async` y `defer`; los scripts clásicos añadidos dinámicamente también se ejecutan, mientras que los módulos ES siguen pendientes.

## Storage transitorio

`localStorage` y `sessionStorage` exponen `length`, `key(index)`, `getItem(key)`, `setItem(key, value)`, `removeItem(key)` y `clear()`. JavaScript y Lua comparten los valores durante el documento activo. Ambos nombres apuntan al mismo `StorageArea` en memoria; el motor la vacía al instalar otro documento. Hay un máximo de 1.024 claves y 5 MiB UTF-8 en total. No hay persistencia, partición por origen, eventos `storage` ni semántica separada de sesión.

## Scripts clásicos dinámicos

Aurora detecta scripts clásicos que se agregan al DOM. El script inline se ejecuta al procesarse el lote del observador; los externos se descargan en paralelo y cada nodo se ejecuta una sola vez. `script.async` es verdadero por defecto. Al establecer `script.async = false` antes de insertar el elemento, Aurora mantiene una cola de ejecución por orden de inserción, aunque una descarga posterior termine antes. El motor descarta la ejecución si el script se desconecta o cambia el documento mientras carga. Módulos dinámicos y `document.write()` durante ejecución no están implementados.
