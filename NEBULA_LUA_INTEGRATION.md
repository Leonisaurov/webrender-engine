# Nebula Labs en Lua

La variante [`public/target/nebula-lua.html`](public/target/nebula-lua.html) reutiliza el HTML y el CSS de Nebula Labs y reemplaza su JavaScript de página por [`public/target/nebula-lua.lua`](public/target/nebula-lua.lua). Aurora carga ese archivo con `type="text/lua"` y la VM oficial Lua 5.4.9 Wasm.

La demostración conecta Lua al DOM compartido para menú desplegable y móvil, tema, modal, pestañas, facturación mensual/anual, acordeón de preguntas, recálculo de una cifra ilustrativa y validación de los formularios de contacto y boletín. Las tablas Lua mantienen el estado de interfaz; los cambios visibles usan nodos y eventos del motor. El tema y el ciclo de facturación se guardan en `localStorage`, se restauran al cargar la demo y, cuando el navegador anfitrión permite persistir, sobreviven a recargas y a recrear `Engine` para el mismo origen virtual.

Ejecuta Aurora y abre `/target/nebula-lua.html`. Las pruebas automatizadas de carga, controles y restauración tras navegar fuera y volver al mismo origen están en los casos “Nebula Lua” de `tests/unit-tests.mjs` y se ejecutan con `npm test`.

Esta página comprueba una aplicación estática de interacción en Lua. El estado usa el backend localStorage del navegador anfitrión cuando está disponible; las cuotas anfitrionas pueden ser más estrictas y no hay sincronización viva entre motores ya abiertos. No migra todas las animaciones, contadores y comportamientos de la demo JavaScript original, ni agrega backend de formularios, audio o módulos Lua. Tampoco demuestra equivalencia completa del DOM con JavaScript.
