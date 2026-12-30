# JS-0A final source census findings

## Corrected source provenance

- `network.xmlhttprequest.open`: web source is the `open(method, url, async)` method at `src/engine/js/runtime.ts:2837`; Android is `android/engine/guest-runtime.ts:935`. Both now carry owner-qualified `XMLHttpRequest` class ranges.
- `network.xmlhttprequest.send`: web source is the `send(body)` method at `src/engine/js/runtime.ts:2872`; Android is `android/engine/guest-runtime.ts:938`. Both now carry owner-qualified `XMLHttpRequest` class ranges.
- The old web locator at line 802 was dialog `show()` logic checking the `open` attribute. The old web line 1872 and Android line 725 are `navigator.sendBeacon` registrations.
- A Canvas table cross-check found `CanvasRenderingContext2D.direction` listed in Android inventory evidence even though the Android `canvasProperties` guest allowlist omits it. Android is now `absent`, with an `absence-proof` reference to the allowlist and a limitation explaining proxy behavior.
- Reconciliation of Android `Request`/`Response` guest classes found the existing `Response.blob()` row incorrectly absent on Android and five omitted source members: `Request.bytes/blob/formData` and `Response.bytes/formData`. These five were added as Android-only methods with owner-qualified class ranges. No production files changed.

## Stable source-surface register

| ID | Surface | Disposition | Evidence / remaining work |
| --- | --- | --- | --- |
| JS0A-SURF-ANDROID-BOOTSTRAP | Android guest classes, prototypes, collections, CSSOM, observers, parser, Blob/File/streams and event constructors | **open: explicitly enumerable members remain unaudited** | `android/engine/guest-runtime.ts` contains embedded bootstrap source, many one-line class declarations and descriptor/factory paths. Existing interface rows do not exhaust these owner/member scopes. Needs a dedicated extraction pass with owner ranges and complete per-interface member tables. |
| JS0A-SURF-WEB-BOOTSTRAP | Web constructors and bootstrap prototypes/accessors/constants | **open: explicit registration reconciliation incomplete** | `src/engine/js/runtime.ts` and injected source modules have separate host registrations, guest code, accessors and constructor assignments. Existing rows do not provide exhaustive owner-qualified routes or inheritance. |
| JS0A-SURF-WEBGPU | WebGPU object fields and factory-returned wrappers | **open: fields/overloads not fully enumerated** | `src/engine/graphics/webgpu.ts` GUEST wrapper and host `GPURegistry`/RPC implementation require member-by-member reconciliation for adapter/device, buffer/texture, queue, encoders, passes, pipelines and factory return objects. |
| JS0A-SURF-MEDIA | Audio, stream, track and media capability bindings | **open: full GUEST surfaces not reconciled** | `src/engine/media/audio-bindings.ts`, `stream-bindings.ts`, `track-bindings.ts` and installers need exhaustive methods/accessors, inherited EventTarget, indexes, event handlers, conditions and host operation mappings. |
| JS0A-SURF-RPC | Scripting and Android host RPC dispatch | **open: guest-to-host operation map incomplete** | `src/engine/scripting/` and `android/engine/entry.ts` require a complete mapping of public registrations to consumers, separate from internal services and Lua-shared contracts. |
| JS0A-SURF-GEN-CSS | CSSStyleDeclaration generated property universe | **partially accounted; not machine-reconciled** | Existing table documents INITIAL_VALUES, SHORTHANDS, explicit additions and gap aliases; exact source-derived manifest is not yet checked by the validator. CSS implementation registry remains owned by the CSS workstream. |
| JS0A-SURF-GEN-CANVAS | CanvasRenderingContext2D METHODS/PROPS and Android equivalents | **closed for the four explicit registries** | Validator parses the source set literals separately for web methods/properties and Android methods/properties, then checks missing and unexpected member names against platform inventory status. Duplicate source names fail. |
| JS0A-SURF-GEN-OTHER | WebGL, WebGPU, Media and Android nodeHas generated/prefix tables | **open: source-to-row reconciliation incomplete** | Existing rows describe registries, but the validator does not yet reproduce each source set and separately reject missing, unexpected and duplicate members. Dynamic on* prefix is source-backed but needs its own rule schema. |
| JS0A-SURF-COLLISION | Common member names and source ownership | **partially corrected; audit remains open** | XHR open/send regressions now reject unrelated dialog and sendBeacon lines. Generic first-match evidence for other recurring names is not globally converted to owner-qualified binding context. |
| JS0A-SURF-COVERAGE | Existing test assertion mapping | **honest coverage disposition present; mapping incomplete** | Every member row says `assertion-referenced` or `no-known-coverage`. Eleven rows have exact test references. The coverage document identifies additional assertion blocks that have not all been projected to individual rows. |

## Generated table reconciliation results

The validator currently performs exact extraction for the four Canvas registries: web `METHODS`, web `PROPS`, Android `canvasMethods`, and Android `canvasProperties`. For each it checks actual source names against implemented/partial/conditional member names on the corresponding platform; it emits separate missing and unexpected lists and rejects duplicate names. The inventory now records these extraction descriptors in `generatedTables[].sourceRegistries`.

The other six generated table entries do not yet have source-derived manifests enforced by the validator. Their current expansion descriptions must not be interpreted as proof of full reconciliation. This is a JS-0A source-census blocker.

## Dynamic probe register for JS-0B/JS-0C

| Probe ID | Runtime-dependent category | Required execution evidence |
| --- | --- | --- |
| JS0-DYN-DESCRIPTORS | Property descriptors and constructor/prototype ownership | On each real WASM/Android guest: own names, descriptors, enumerability, writability, configurability, prototype identity and constructor relationships for each inventoried interface. |
| JS0-DYN-COERCION | Coercion, option dictionaries and overload dispatch | Positive and negative argument matrices, omitted/default arguments, primitive/object coercion, supported overload and option cases, with exact outcomes and exception name. |
| JS0-DYN-ERRORS | Exception types, state guards and resource limits | Invalid receiver/state/argument cases, exact error classes/names, and boundary values for source-documented limits. |
| JS0-DYN-ASYNC | Promise, observer, event and fetch completion/order | Bounded host-controlled fixtures recording completion, callback/event order, cancellation and teardown. |
| JS0-DYN-PARITY | Web/Android guest differences and conditional installers | Same fixture and assertions on actual WASM and native Android runtime; record only source-declared platform differences as expected. |
| JS0-DYN-INTRINSICS | Effective ECMAScript intrinsic set | Run selected pinned Test262 cases in Aurora's actual QuickJS WASM guest, with harness includes, strictness, negative phase, async completion and realm prerequisites recorded per case. |

## Completion boundary

Static analysis legitimately leaves descriptor values, runtime prototype identity, coercion/exception behavior and language conformance for later execution. The explicitly enumerable source surfaces listed as open above are different: they still require source audit, so JS-0A remains incomplete. No production semantics, QuickJS artifacts, or resource limits were changed. JS-0B now executes the pinned intrinsic subset and the focused web page-runtime fixture; WPT and native candidate execution have not started. These runtime results do not close any source census finding.


## JS-0C.1 execution evidence boundary

The core Web API execution baseline observes only the linked web members in `web-api-selection.json` and `differential-fixtures.json`. It improves dynamic disposition for some web rows and records runtime absence/failures for others. It does not close any of the nine source-census findings above: the unselected Android, WebGPU, Media, RPC, CSS/generated, collision audit and broad assertion mapping remain open/partial. Constructor/prototype names observed without exact inventory rows remain explicit unrepresented candidates.

## JS-0C.2 census disposition

The differential corpus is extended with source-attributed CSSOM inline-style/property-priority/removal/indexed declaration probes, computed-style invalidation, matchMedia, viewport rectangles/hit testing, controlled Fetch success/status/body probes, URLSearchParams repetitions and isolated storage operations. These observations do not imply full interface conformance and do not close source-census findings. TreeWalker and NodeIterator member locators in the existing inventory were corrected to owner-qualified source keys, and the differential fixture now links their exact member IDs. Event/EventTarget exposure assertions link the member records now present in the inventory. The remaining Node constructor exposure candidate still has no verified guest constructor registration.

The pinned WPT selection now has 34 enumerated sources: 14 from the accepted JS-0C.1 checkpoint plus 20 additional CSSOM, CSSOM View, Geometry, Fetch, XHR, URL and form sources. All are explicitly marked as reduced WPT-derived adaptations; zero are represented as full upstream file passes. The selection is pinned to `542a238f92a317d1c6bb0e4a172f8d75904b3435` and all source byte hashes were checked against that tree. The candidate's exact browser execution evidence remains in the CI artifact rather than inferred from source presence.

The result schema now separates selected/executed/measured cases, execution failures, Aurora conformance failures, Chromium normative discrepancies, selected/executed/passed/failed assertions, timeouts and omissions. The historical `casesWithFailure` key remains only as a deprecated execution-failure alias. Guest exposure sidecar entries explicitly leave exposure unmeasured unless an availability/descriptor assertion exists; selected behavior checks are not promoted to whole-member conformance claims. The gated local HTTP fixture server records observed request method, origin, headers, request bytes/hash and response status/bytes/hash. Runtime resource timing and server observations are retained as environment evidence.

### Remaining source-census findings (still open)

- `JS0A-SURF-WEB-BOOTSTRAP`: remaining web constructors, prototypes, aliases, descriptor registrations and installation routes in runtime bootstrap and injected source modules are not exhaustively reconciled.
- `JS0A-SURF-ANDROID-BOOTSTRAP`: Android DOM collection, CSSOM, observer, parser, Blob/File/stream and Event owner/member ranges are not exhaustive.
- `JS0A-SURF-WEBGPU`: factory-returned object fields, overloads and wrapper registrations in `src/engine/graphics/webgpu.ts` are not fully enumerated.
- `JS0A-SURF-MEDIA`: audio/stream/track conditions, inherited members, indexed access and host mappings remain incompletely reconciled.
- `JS0A-SURF-RPC`: public guest registrations have not all been separated from private helpers and mapped to web/Android host consumers.
- `JS0A-SURF-GEN-CSS`: CSSStyleDeclaration generated property source universe has no validator-enforced reproducible complete member manifest.
- `JS0A-SURF-GEN-OTHER`: WebGL/WebGPU/Media/Android generated and prefix registries other than the four closed Canvas registries remain unreconciled.
- `JS0A-SURF-COLLISION`: generic owner-qualified provenance audit is incomplete beyond the corrected XHR and traversal locators.
- `JS0A-SURF-COVERAGE`: already identified assertion blocks are not all projected to exact member rows.

The smallest remaining JS-0A closure task is a bounded owner/range reconciliation for those nine listed surfaces, with source-derived manifests for each explicit table and the existing validator extended per table. JS-0C.2 adds execution evidence but cannot close the source census by inference. Therefore JS-0A and JS-0 remain open.
