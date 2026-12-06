# Integración y validación de Seis Tonos

Se vendorizó el intérprete de fuente AST de [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revisión `4dc51d7`, bajo su MIT en `src/engine/lua/vendor/seis-tonos/`. Se adaptó el valor userdata para handles web, los ticks de bucles vacíos y el reinicio del presupuesto por ejecución. El traductor Lua→JavaScript no forma parte del bundle Aurora.

La batería oficial Lua 5.4.9 se mantiene con atribución y se ejecuta con `npm run test:lua-differential`; último resultado medido: 215 aprobados y 13 omitidos por etiqueta upstream `translator-only`.

La integración HTML mínima cubre scripts inline, externo (demo), DOM, estilos, eventos y una corrutina temporizada. Aún no se ha adaptado la aplicación interactiva completa de Seis Tonos ni su sistema de módulos. La prueba no debe describirse como una importación completa de la app ni como ejecución mediante una VM oficial.
