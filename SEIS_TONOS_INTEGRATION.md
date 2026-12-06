# Integración y validación de Seis Tonos

Se vendorizó el intérprete de fuente AST de [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revisión `4dc51d7`, bajo su MIT en `src/engine/lua/vendor/seis-tonos/`. Se adaptó el valor userdata para handles web, los ticks de bucles vacíos y el reinicio del presupuesto por ejecución. El traductor Lua→JavaScript no forma parte del bundle Aurora.

Seis Tonos se conserva como fuente del corpus diferencial, no como backend web. `npm run test:lua-differential` compara su intérprete AST con Lua oficial 5.4.9; el último resultado es 224/228 y cuatro omisiones conocidas. La VM web de Aurora es PUC Lua 5.4.9 compilada a WebAssembly y tiene una prueba directa aparte.

La integración HTML cubre scripts inline y externos, DOM, estilos, eventos y una corrutina temporizada con la VM oficial. Aún no se ha adaptado la aplicación interactiva completa de Seis Tonos ni su sistema de módulos. La prueba no debe describirse como una importación completa de esa app.
