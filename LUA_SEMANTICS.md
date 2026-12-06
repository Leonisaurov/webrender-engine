# Semántica Lua implementada

Aurora ejecuta fuente Lua con la VM oficial Lua 5.4.9 compilada a WebAssembly. No transpila el programa a JavaScript, no invoca `eval`/`Function` y el path Lua no llama a QuickJS. La compilación de fuente usa `luaL_loadbufferx` en modo texto; no se acepta bytecode binario.

## Semánticas del VM

El parser, bytecode, valores y recolector son los de PUC Lua 5.4.9: tablas y claves heterogéneas, metatablas/metamétodos, closures/upvalues, retornos múltiples, varargs, corrutinas, `pcall`/`xpcall`, `goto`, `<const>`/`<close>`, enteros con signo de 64 bits y flotantes, cadenas de bytes, operaciones bit a bit y truthiness de Lua. La interoperabilidad Aurora convierte valores solo en la frontera de bindings. Los handles del DOM son userdata; no sustituyen tablas ni metatablas.

El corpus diferencial de Seis Tonos sigue midiendo ese intérprete auxiliar contra CLI Lua 5.4.9: 224/228 casos pasan y cuatro permanecen omitidos por discrepancias conocidas. Las pruebas del runtime oficial en [tests/lua-runtime-entry.ts](tests/lua-runtime-entry.ts) ejercitan la VM WASM directamente; todavía no comparan el corpus completo contra el runtime web.

## Diferencias de la integración web

Se abren las bibliotecas base, table, string, math, utf8 y coroutine; se retiran `io`, `os`, `debug`, `package`, `require`, `load`, `loadfile`, `dofile` y `collectgarbage`. La biblioteca base sigue incluyendo `pcall`, `xpcall`, `tostring`, etc.; wrappers controlados propagan el error de presupuesto. El GC es el de la VM oficial, aunque `collectgarbage` no se ofrece a páginas.

La VM oficial conserva semántica de lenguaje, pero la superficie del host es parcial y restringida. El corpus auxiliar no cubre todavía toda la biblioteca segura ni se ejecuta completo contra el runtime Wasm en CI. Las diferencias de bindings, scheduler o conversiones deben añadirse a pruebas y documentarse aquí.
