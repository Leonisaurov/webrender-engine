# Seguridad del runtime Lua

## Controles actuales

- Un `LuaScriptRuntime` independiente por documento; la carga siguiente dispone el anterior.
- Rechazo de objetos anfitrión no incluidos en una lista explícita de bindings.
- Código fuente de página limitado a 1.000.000 unidades UTF-16 (`string.length`).
- Hasta 250.000 ticks por evaluación; comprobación de tiempo cada 512 ticks y presupuesto de 1.000 ms.
- Profundidad de llamadas limitada a 180.
- `task.wait` limitado a 60.000 ms.
- Se eliminan `io`, `os`, `debug`, `package`, `require`, `dofile`, `loadfile`, `load` y `collectgarbage`.
- Timers, callbacks y listeners registrados se cancelan/liberan al disponer el runtime.

## Riesgos no resueltos

- No hay límite de heap/asignador de Lua. Una primitiva de biblioteca puede hacer una asignación grande dentro de una sola llamada nativa.
- CSP, CORS y Same-Origin Policy no filtran la carga ni exposición de scripts.
- El modelo actual no separa documentos por origen con un broker explícito de capacidades.
- No hay prueba adversarial de fuga, callback colgante, starvation ni cross-origin.
- Los límites de ticks no interrumpen una llamada nativa bloqueante.
- El intérprete no se ha auditado para código hostil y no debe considerarse sandbox listo para Internet.

El uso de WebAssembly por sí solo tampoco garantizaría aislamiento; el estado actual tiene aún menos garantías porque usa código TypeScript con asignaciones gestionadas por el host. No declare este runtime seguro para páginas no confiables hasta resolver estos puntos y añadir pruebas negativas.
