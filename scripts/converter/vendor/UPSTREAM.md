# Seis tonos converter source provenance

MIT licensed source from [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos/tree/a2727d9de890d38877f2b1ee86c28113d31e75fd), exact commit `a2727d9de890d38877f2b1ee86c28113d31e75fd`.

The original source files from src/ and lua/jsrt.lua are copied verbatim into this flat directory. No site, audio, songs, artwork or unrelated content is included. The MIT license is carried in builds and exported runtime scripts. The Aurora-specific adapters and deliberately restricted AST validator reside one level above. They do not provide general web API compatibility or promise arbitrary source equivalence. No host eval, automatic converted project execution, or external script injection. The output depends on the matching JS LuaHost or Lua JSRT prelude, included in runs and exports. Only the script editor is translated; fidelity-generated files are editable but cannot be reconverted automatically. Source projects remain independent.

Optional readable conversion now includes verbatim `readable.ts`, `lexer.ts`,
`jsLexer.ts`, and `parser.ts` from [Seis tonos readable candidate](https://github.com/Leonisaurov/seis-tonos/tree/1ab96e33213285fb32196ffd57a92cf3401df0f2)
(`1ab96e33213285fb32196ffd57a92cf3401df0f2`). Optional source-comment and
statement-position metadata do not change the fidelity AST shape. Fidelity
continues to use the existing runtime adapters. Successful readable copies
instead contain direct editable code without a prelude; the separate strategy
metadata prevents automatic execution on creation or reload. Readable mode
refuses unproved constructs instead of silently switching strategies.
