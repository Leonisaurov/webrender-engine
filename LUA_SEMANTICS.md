# Semántica Lua implementada

Aurora ejecuta la fuente Lua mediante el intérprete AST TypeScript adaptado de Seis Tonos. No transpila el programa a JavaScript, no invoca `eval`/`Function` y el path Lua no llama a QuickJS. Esto es un intérprete Lua, pero no una VM oficial de bytecode.

## Semánticas cubiertas por el intérprete

El modelo importado implementa tablas Lua, metatablas y metamétodos, closures/upvalues, retornos múltiples, varargs, corrutinas (`yield`/`resume`), `pcall`/`xpcall`, `goto`, `<const>`/`<close>`, enteros con signo de 64 bits y flotantes, strings como bytes, operaciones bit a bit y truthiness propia de Lua. La batería oficial diferencial mide 215 casos aprobados y 13 omitidos por upstream; ver [LUA_COMPATIBILITY.md](LUA_COMPATIBILITY.md).

## Diferencias de la integración web

`collectgarbage`, `io`, `os`, `debug`, `package`, `require`, `dofile`, `loadfile` y `load` se quitan de los globals de páginas. `collectgarbage` del upstream es una emulación, no un GC de la VM. La disponibilidad del lenguaje estándar no equivale a acceso al host.

La fidelidad no es completa: hay 13 casos translator-only omitidos, no hay pruebas diferenciales de toda la biblioteca estándar ni una VM oficial, y las tablas Lua de páginas no tienen límite de memoria real. Las diferencias nuevas deben añadirse a pruebas y documentarse aquí.
