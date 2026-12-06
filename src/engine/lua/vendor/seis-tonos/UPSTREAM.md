# Vendored Lua interpreter source

These interpreter components are adapted from [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos), revision `4dc51d7` (Lua 5.4 AST interpreter). The upstream MIT license and copyright notice are retained in `LICENSE`.

The copied files are `interp.ts`, `lexer.ts`, `parser.ts`, `luaHost.ts`, `luaValues.ts`, `luaOps.ts`, `luaNum.ts`, `stdlib.ts`, `luaTable.ts`, `luaString.ts`, `luaPattern.ts`, `luaLibs.ts`, `luaAux.ts`, and `luaExit.ts`. The upstream differential corpus is retained at `tests/lua-cases.mjs` and run by Aurora's `tests/lua-differential.mjs` against an official Lua 5.4 CLI.

Aurora's changes add opaque `LuaUserdata` values to the interpreter value model so web objects can use controlled metatables, make instruction accounting cover empty loop bodies, and reset execution budgets per run. The browser binding layer is Aurora code in `src/engine/lua/`; it never translates Lua into JavaScript and only exposes registered platform objects.

This is a TypeScript AST interpreter, not the official Lua C VM. Upstream's differential corpus was run against the official Lua 5.4.9 CLI: 215 cases passed and 13 cases marked translator-only were skipped. This evidence does not establish full Lua conformance. The VM-independent API boundary is designed so an official Lua WASM/native runtime can replace this interpreter later without changing Aurora's DOM contract.
