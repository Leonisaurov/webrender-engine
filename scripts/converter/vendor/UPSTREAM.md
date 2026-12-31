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

- Exact upstream cumulative `c043b11609b48f4fd35c008146743c5779a75587` (`src/jsToLua.ts`, `src/jsScopes.ts`, `src/jsParser.ts`, `src/hostRegexProfile.ts`, `lua/jsrt.lua`) includes private named-function binding, collision-safe JavaScript identifiers, explicit finite literal regex contract, correct nullish optional chains, guarded `hasOwnProperty` on plain objects and opt-in function-local var hoisting. JSRT source hash `6822b6a9670642b5db7654548243cb463e2304a1`, emitter source hash `f372824a51fcbc3f32d80c7341367fe5cf31e668`. Exact finite regex data profile is matched by the native browser guest bindings. Default upstream translator function-scope option is unchanged unless explicitly enabled. No generic RegExp/eval or unrestricted host API claim.

- Readable repeated round-trip grouping: qualified upstream `98c7ad6c4d9334330e5b472dd4dec8a8dc56ab90` (`src/readable.ts`, blob `dfd73bd3a7c7848364167a0fa2307ebbbceb2505`). Structurally unwraps the cyclic array-length proof and canonicalizes redundant source grouping in the direct single-value emitter. Existing saved Horizontes drafts with nested parentheses remain convertible; repeated native Node/Lua and all three actual Aurora scenes are tested.

- Optional binary JSRT runtime from exact upstream `697479886fc251c65350fbc5edf44f6f1ec826b1` (`lua/jsrt-binary.lua`, blob `9449b89f615565d81a3c5cfb50e974f2ac32b610`): shared bounded byte storage, typed views, raw byte extraction and exact mutable readback. MSE uses this separate runtime asset only for its explicit binary profile. The original pure fixture decoder is recognized structurally in the worker, refuses modified loop/intrinsics/dynamic accesses, and lowers only that proven pure loop to Aurora's bounded native byte operation. The original editable two source files are not changed. Native Lua instruction limits remain unchanged; no generic WebAudio, WebGL, adaptive Fetch or arbitrary JS bundle claim.

- Binary compiler cumulative qualified source `cda8faf5db71e9accb8a1eb6122b3cb00da215b1` preserves c043 JSRT and parser verbatim; `jsToLua.ts` blob `d98e34ee5265f0e35dafb50f49f67cf63f88afca`, `jsScopes.ts` blob `b59609e57d12256c54cabe8bde9a181859e1ce81` add only typed globals, live for-of hook fallback, and proven direct Error class call semantics. Binary runtime remains separate opt-in asset.
