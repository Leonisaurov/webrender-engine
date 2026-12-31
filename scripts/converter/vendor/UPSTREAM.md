# Seis tonos converter source provenance

MIT licensed source from [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos/tree/a2727d9de890d38877f2b1ee86c28113d31e75fd), exact commit `a2727d9de890d38877f2b1ee86c28113d31e75fd`.

The async semantic extension updates `jsParser.ts`, `jsScopes.ts`, `jsToLua.ts`
and adds `jsrt-async.lua`, `jsrt-aurora-host.lua` from exact qualified
[Seis tonos 2ac58a8](https://github.com/Leonisaurov/seis-tonos/tree/2ac58a882467a590aa62ed3114cefe0973f7313c).
All other files remain from the original pin. The separate JSRT async runtime
uses Aurora's real microtask/timer and policy-constrained buffered fetch bridge,
not arbitrary Fetch streaming, AbortSignal, advanced Promise combinators or
network timing equivalence. The separate synchronous JSRT runtime is unchanged.

The original source files from src/ and lua/jsrt.lua are copied verbatim into this flat directory. No site, audio, songs, artwork or unrelated content is included. The MIT license is carried in builds and exported runtime scripts. The Aurora-specific adapters and deliberately restricted AST validator reside one level above. They do not provide general web API compatibility or promise arbitrary source equivalence. No host eval, automatic converted project execution, or external script injection. The output depends on the matching JS LuaHost or Lua JSRT prelude, included in runs and exports. Only the script editor is translated; generated files are editable but cannot be reconverted automatically. Source projects remain independent.
