# Seis tonos converter source provenance

MIT-licensed source from [Leonisaurov/seis-tonos](https://github.com/Leonisaurov/seis-tonos/tree/a2727d9de890d38877f2b1ee86c28113d31e75fd), base exact commit `a2727d9de890d38877f2b1ee86c28113d31e75fd`.

The async semantic extension updates `jsParser.ts`, `jsScopes.ts`, `jsToLua.ts`
and adds `jsrt-async.lua`, `jsrt-aurora-host.lua` from exact qualified
[Seis tonos 2ac58a8](https://github.com/Leonisaurov/seis-tonos/tree/2ac58a882467a590aa62ed3114cefe0973f7313c).
The separate JSRT async runtime uses Aurora's real microtask/timer and
policy-constrained buffered fetch bridge, not arbitrary Fetch streaming,
AbortSignal, advanced Promise combinators or network timing equivalence.
The separate synchronous JSRT runtime differs from the original pin only by
the bounded prefix implementation noted below.

Optional readable conversion adds/replaces `readable.ts`, `lexer.ts`,
`jsLexer.ts`, and `parser.ts` verbatim from exact qualified [Seis tonos 1ab96e3](https://github.com/Leonisaurov/seis-tonos/tree/1ab96e33213285fb32196ffd57a92cf3401df0f2).
Optional comment and statement-position metadata do not change the fidelity
AST shape. The readable emitter refuses unproved constructs without sending
partial output or silently changing strategy; its direct source needs no
adapter. It evaluates source expressions exactly once rather than replacing a
proven index value with a literal when the expression may have side effects.

All other source files remain from the original pin. Files from src/ and
lua/jsrt.lua are copied verbatim into this flat directory; no site, audio,
songs, artwork or unrelated content is included. The MIT license is carried
in builds and exported runtime scripts. Aurora-specific adapters and the
restricted AST validators reside one level above. They do not promise
arbitrary source or Web API equivalence. No host eval, automatic converted
project execution, or external script injection. Fidelity output uses its
matching adapter in runs/exports; readable copies retain explicit Run consent
and can be edited/reconverted when supported. Original source projects remain
independent.

- Optional Aurora-specific readable method/profile source: upstream `c19959a5eac8692c7d4197ec5e264944cd516b29` (`src/readable.ts`), preserving existing async/fidelity pins.

- Aurora-readable bounded parameter/cyclic-state/Canvas expression extension: upstream `e388adaa131604d66f178e1d7c06eb991da40d94` (`src/readable.ts`).

- Aurora-readable signed64 capture/positive modulo/scalar text/index proof: upstream `7e258c7f11e9cc9408a958002cefaefcf4e53c18` (`src/readable.ts`).

- Explicit localized game semantics (direct program first, named helpers at end; structured inverse): upstream `389861d2ac097ff397d0882c0311fe3208b4ef30`, `src/readable.ts`, `readableGame.ts`, `readableGameReverse.ts`, `readableGameHelpers.ts`.

- Fidelity Lua-to-JS emitter and math library: upstream `1b762ea011a42ad28e8362fe89da1c10207f430e` (`src/emit.ts` and `src/luaLibs.ts`): mutable parameter/loop-local bindings, native integer/float `math.abs` channels. Other pinned sources are unchanged.

- Fidelity Lua-to-JS mixed integer/float comparison: upstream `5caa77b71ff5cd215d7a0af2e719c850ccd2ed85` (`src/luaOps.ts`) distinguishes fractional floats from the integer equal to their floor.

- Optional explicitly bounded Aurora module/task wait source: upstream exact `9a115294c73f40f12ac05e0598924442337dc51c` (`src/emit.ts`, `src/emitYield.ts`, `src/luaHost.ts`). Requires explicit native host task adapter and ordered source bundle; default compiler unchanged. No arbitrary module network loading.

- Fidelity JS-to-Lua runtime bounded `startsWith` prefix walk: upstream exact `883dc37039603d0437544c2f36bf4e9e06d9da6b` (`lua/jsrt.lua`, byte-identical blob `f23c7054921fde7deb6c74fb71163281cab5020a`). The existing codepoint/malformed-byte contract is preserved; the native instruction and memory limits are unchanged. The actual Canvas 2D comparison PNG prefix query no longer scans the whole image string.

- Candidate optional-chain semantic correction (not public until exact qualification): upstream `13e56379103622bd60e0ce53232122e61930caf6` (`src/jsToLua.ts`, `jsScopes.ts`, `jsParser.ts`, `hostRegexProfile.ts`, `lua/jsrt.lua`). Exact caption expression preserves nullish short circuit, zero-based typed cue access and real cue IDs. Regex host profile is not enabled here merely by vendoring the parser/emitter.
