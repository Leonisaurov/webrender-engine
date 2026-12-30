# JS-0A source findings and open inventory work

## Corrected facts

- Android guest stack is 512 KiB (`NativeQuickJsRuntime.DEFAULT_GUEST_STACK_LIMIT_BYTES`), not 256 KiB.
- Generic Java defaults are 32 MiB/512 KiB/250 ms. `AuroraNativePageLoader` creates the browser engine runtime with 64 MiB and the generic 512 KiB stack, then uses a 40,000 ms evaluation budget. The JNI page guest is configured from 16 MiB/512 KiB/250 ms defaults, subject to native caps. These values reach different consumers.
- `tests/js-idl-bindings.mjs` does not exist and is no longer referenced as a test.
- Network implementation is `src/engine/network.ts`, with binary/resource transport in `src/engine/media/transport.ts`; no `src/engine/network/` directory exists.
- The package lock resolves QuickJS wrapper/core/distribution packages to 0.32.0. This does not identify the embedded upstream QuickJS revision.

## Artifact provenance

`public/engine-wasm/quickjs.wasm` rehashes to SHA-256 `105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`, 503,134 bytes, Git blob `1815757b9a01a3e9a2eac80fc6e6ef3a6db566b9`. `scripts/build.mjs` copies it to `dist/engine-wasm/quickjs.wasm`. Separately, the installed package's `dist/emscripten-module.wasm` is copied to `dist/assets/emscripten-module.wasm` if present. Dependencies are absent here, so the package/artifact byte comparison is pending JS-0B. No provenance match is claimed.

## Audited and enumerated surfaces

- Web's explicit `defineNodeProperties()` method, accessor and structural-reference registrations.
- Android's explicit `nodeMethods` guest RPC allowlist and `nodeHas` property-name table, including its `on*` dynamic prefix rule.
- Public guest globals and constructors found in the web and Android bootstrap paths.
- CSSStyleDeclaration property accessors generated from the full `cssPropsForBindings()` source universe: `INITIAL_VALUES`, `SHORTHANDS`, explicit additions and gap aliases, in kebab and camel forms.
- Canvas 2D source `METHODS`/`PROPS`, reconciled with Android `canvasMethods`/`canvasProperties`.
- WebGL method and constant tables, including generated texture units, and WebGPU wrapper methods/usage constants.
- Selected EventTarget/Event, MutationObserver, Range/Selection, tree traversal, fetch/storage/URL, media stream/track/audio/capability interfaces. Conditional subsystem install is represented separately from member existence.

## Remaining source-census gaps blocking JS-0A

1. The entire Android guest bootstrap class/prototype surface is not yet enumerated member-by-member. This includes detailed members/descriptors/options for DOM collections, CSSOM rule/stylesheet facades, ResizeObserver/IntersectionObserver, DOMParser, Blob/File/streams, and all event constructor prototypes. The direct globals and DOM proxy tables are inventoried, but that is not a complete class-member census.
2. WebGPU object fields and all device/pass/encoder wrapper properties need a final source-by-source reconciliation against the bundled `GUEST` source; the current method/constant rows do not represent every object field or overload.
3. Media member rows identify key registries, but the full `GUEST_AUDIO_SOURCE`, stream and track surfaces need exhaustive member extraction, including inherited EventTarget members, indexed accessors and event handler attributes.
4. The Web runtime's constructor/class bootstrap members and direct descriptors need the same exhaustive enumeration as Android. Source method/accessor rows do not imply descriptor parity.
5. `src/engine/scripting/` host contracts and `android/engine/entry.ts` native RPC services are linked for Fetch and summarized in shared contracts, but the full RPC operation/member-to-guest mapping has not been inventoried.
6. Exact member-to-assertion coverage is sparse: 11 rows currently have existing-test references. The coverage document records other real assertion blocks by file/line but those have not all been projected onto member rows.

These are source-audit gaps, not reasons to wait for Test262/WPT execution. They mean JS-0A is still incomplete. The validator currently proves schema, IDs, parent families, source/test paths and line references, allowed statuses, evidence rules, generated count consistency, and required family presence. It does not prove semantic completeness of the source census.

No production behavior was changed. No Test262 or WPT execution was attempted. Native Android verification remains pending for later qualification.
