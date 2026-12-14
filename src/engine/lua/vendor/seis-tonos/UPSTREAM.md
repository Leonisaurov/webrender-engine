# Vendored Lua interpreter source

These interpreter components are adapted from [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revision `4dc51d7` (Lua 5.4 AST interpreter). The upstream MIT license and copyright notice are retained in `LICENSE`.

The copied files are `interp.ts`, `lexer.ts`, `parser.ts`, `luaHost.ts`, `luaValues.ts`, `luaOps.ts`, `luaNum.ts`, `stdlib.ts`, `luaTable.ts`, `luaString.ts`, `luaPattern.ts`, `luaLibs.ts`, `luaAux.ts`, and `luaExit.ts`. The upstream differential corpus is retained at `tests/lua-cases.mjs` and run by Aurora's `tests/lua-differential.mjs` against an official Lua 5.4 CLI.

Aurora's changes add opaque `LuaUserdata` values to the interpreter value model so web objects can use controlled metatables, make instruction accounting cover empty loop bodies, and reset execution budgets per run. The browser binding layer is Aurora code in `src/engine/lua/`; it never translates Lua into JavaScript and only exposes registered platform objects.

This is a TypeScript AST interpreter, not the runtime used by Aurora page scripts; page Lua runs in the official Lua 5.4.9 C VM compiled to WebAssembly. The differential corpus was run against the official Lua 5.4.9 CLI: 224 of 228 cases passed and 4 remain skipped. Nine cases that upstream marked translator-only were re-enabled after they passed against Lua 5.4.9. The remaining omissions are the invalid `goto` that the interpreter currently accepts, a `<const>` write rejected at compile time by Lua 5.4, and two deep-recursion cases that exceed the JavaScript call stack. This evidence measures Seis Tonos only; it does not establish complete conformance for Aurora's bindings or the entire Lua library surface.
