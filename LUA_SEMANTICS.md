# Semántica Lua implementada

Aurora ejecuta fuente Lua con la VM oficial Lua 5.4.9 compilada a WebAssembly. No transpila el programa a JavaScript, no invoca `eval`/`Function` y el path Lua no llama a QuickJS. La compilación de fuente usa `luaL_loadbufferx` en modo texto; no se acepta bytecode binario.

## Semánticas del VM

El parser, bytecode, valores y recolector son los de PUC Lua 5.4.9: tablas y claves heterogéneas, metatablas/metamétodos, closures/upvalues, retornos múltiples, varargs, corrutinas, `pcall`/`xpcall`, `goto`, `<const>`/`<close>`, enteros con signo de 64 bits y flotantes, cadenas de bytes, operaciones bit a bit y truthiness de Lua. La interoperabilidad Aurora convierte valores solo en la frontera de bindings. Los handles del DOM son userdata; no sustituyen tablas ni metatablas.

El corpus del intérprete AST de Seis Tonos sigue comparándose por separado con el CLI Lua 5.4.9: 224/228 pasan y cuatro permanecen omitidos por discrepancias conocidas de ese intérprete. `npm run test:lua-wasm-differential` compara los 228 casos base más cuatro casos suplementarios de semántica de bytes, enteros frente a flotantes, upvalues compartidos y `__pairs`: en Lua 5.4.9 dio 226/226 aprobados. Se omiten seis casos con motivos concretos: `os.time y os.date` y `os.clock y difftime` dependen de `os`; `load` y `load error de sintaxis` requieren carga dinámica; `bucle de tres millones` supera la cuota de 250.000 instrucciones; y `aplazado: hilo muerto que nadie cierra no cierra nada` depende de `collectgarbage`.

## Diferencias de la integración web

Se abren las bibliotecas base, table, string, math, utf8 y coroutine; se retiran `io`, `os`, `debug`, `package`, `require`, `load`, `loadfile`, `dofile` y `collectgarbage`. La biblioteca base sigue incluyendo `pcall`, `xpcall`, `tostring`, etc.; wrappers controlados propagan el error de presupuesto. El GC es el de la VM oficial, aunque `collectgarbage` no se ofrece a páginas.

La VM oficial conserva semántica de lenguaje, pero la superficie del host es parcial y restringida. El corpus no cubre todavía toda la biblioteca segura. Las pruebas de temporización de finalizadores `__gc` y tablas débiles se omiten deliberadamente: `collectgarbage` no se ofrece a páginas y el momento de la recolección automática no es determinista. Las diferencias de bindings, scheduler o conversiones deben añadirse a pruebas y documentarse aquí.
