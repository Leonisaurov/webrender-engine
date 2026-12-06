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

- `document`, `window` y `console` son userdata de fachada.
- `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, `requestAnimationFrame` y `cancelAnimationFrame` delegan en el scheduler Aurora.
- `task.spawn(fn, ...)`, `task.wait(ms)` y `task.cancel(thread)` son extensiones de Aurora. `task.wait` suspende/reanuda una corrutina creada con `task.spawn`; su retardo máximo es 60 s. Los callbacks de eventos y timers son síncronos y deben crear una tarea explícitamente si necesitan esperar.
- Los argumentos Lua enlazados como `DOMString` usan `tostring`, incluidos los metamétodos `__tostring`; nil se rechaza salvo que la definición sea nullable.
- `print` escribe al logger de Aurora.

No están implementados `fetch`, `task.await`, módulos Lua, puente general Lua/JS, promises, AbortSignal o transferencia de buffers. La sintaxis de `defer` sobre `<script>` no cambia el orden actual de carga.
