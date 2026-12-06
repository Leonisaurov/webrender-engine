# Nebula Labs en Lua

La variante [`public/target/nebula-lua.html`](public/target/nebula-lua.html) reutiliza el HTML y el CSS de Nebula Labs y reemplaza su JavaScript de página por [`public/target/nebula-lua.lua`](public/target/nebula-lua.lua). Aurora carga ese archivo con `type="text/lua"` y la VM oficial Lua 5.4.9 Wasm.

La demostración conecta Lua al DOM compartido para menú desplegable y móvil, tema, modal, pestañas, facturación mensual/anual, acordeón de preguntas, recálculo de una cifra ilustrativa y validación de los formularios de contacto y boletín. Las tablas Lua mantienen el estado de interfaz; los cambios visibles usan nodos y eventos del motor.

Ejecuta Aurora y abre `/target/nebula-lua.html`. La prueba automatizada de carga y controles está en el caso “Nebula Lua” de `tests/unit-tests.mjs` y se ejecuta con `npm test`.

Esta página comprueba una aplicación estática de interacción en Lua. No migra todas las animaciones, contadores y comportamientos de la demo JavaScript original, ni agrega backend de formularios, persistencia, audio o módulos Lua. Tampoco demuestra equivalencia completa del DOM con JavaScript.
