# Integración y validación de Seis Tonos

Se vendorizó el intérprete de fuente AST de [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revisión `4dc51d7`, bajo su MIT en `src/engine/lua/vendor/seis-tonos/`. Se adaptó el valor userdata para handles web, los ticks de bucles vacíos y el reinicio del presupuesto por ejecución. El traductor Lua→JavaScript no forma parte del bundle Aurora.

Seis Tonos se conserva como fuente del corpus diferencial, no como backend web. `npm run test:lua-differential` compara su intérprete AST con Lua oficial 5.4.9; el último resultado es 224/228 y cuatro omisiones conocidas. La VM web de Aurora es PUC Lua 5.4.9 compilada a WebAssembly y tiene una prueba directa aparte.

La integración HTML cubre scripts inline y externos, DOM, estilos, eventos y corrutinas temporizadas con la VM oficial. `public/target/seis-tonos-lua/` añade un primer recorte ejecutable de la aplicación: parte de las tres secuencias de `lua/partitura.lua` y adapta cuerdas, selección de piezas y recorrido visual de la partitura a HTML/CSS y Lua directo en Aurora. La prueba de unidad carga el documento HTML y su `app.lua` externo con el scripting JavaScript de página desactivado; comprueba botones, render de notas y una corrutina.

Este recorte conserva únicamente datos/notas seleccionados de la página original y el aviso MIT. No es una migración de la aplicación completa: el audio, los controles de teclado, el juego de ritmo, la persistencia, el sistema de módulos y las demás secciones del guqin siguen pendientes. El demo indica que no produce sonido y no carga el JavaScript interactivo ni `public/lua/page.js`.
