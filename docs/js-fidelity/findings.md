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
| JS0A-SURF-ANDROID-BOOTSTRAP | Android guest classes, prototypes, collections, CSSOM, observers, parser, Blob/File/streams and event constructors | **partial: global registrations reconciled; member/prototype census remains open** | `core-bootstrap-census.json` enumerates `BOOTSTRAP`, `INTERSECTION_OBSERVER_SOURCE`, and appended traversal/geometry/selection modules. Its source-derived 165 registration entries (164 unique names) match the core `GlobalThis` inventory. Explicit class/prototype method, accessor, indexed/prefix, descriptor and factory-returned wrapper extraction remains. |
| JS0A-SURF-WEB-BOOTSTRAP | Web constructors and bootstrap prototypes/accessors/constants | **partial: core global registrations reconciled; callback/prototype census remains open** | `ScriptRuntime.installGlobals` and the shared traversal, geometry and selection sources have exact owner scopes and 67 extracted global names reconciled to inventory rows. The extractor records 77 AST-derived QuickJS `newFunction` occurrences (54 under `installGlobals`, including one dynamic callback name) and preserves 53 literal-named `installGlobals` registrations. Owner-qualified callback bodies and host-call chains are present; terminal consumer contracts and source-member reconciliation remain incomplete (249 source candidates lack exact inventory rows; 31 broad-range inventory locators do not match extracted members). |
| JS0A-SURF-WEBGPU | WebGPU object fields and factory-returned wrappers | **open: fields/overloads not fully enumerated** | `src/engine/graphics/webgpu.ts` GUEST wrapper and host `GPURegistry`/RPC implementation require member-by-member reconciliation for adapter/device, buffer/texture, queue, encoders, passes, pipelines and factory return objects. |
| JS0A-SURF-MEDIA | Audio, stream, track and media capability bindings | **open: full GUEST surfaces not reconciled** | `src/engine/media/audio-bindings.ts`, `stream-bindings.ts`, `track-bindings.ts` and installers need exhaustive methods/accessors, inherited EventTarget, indexes, event handlers, conditions and host operation mappings. |
| JS0A-SURF-RPC | Scripting and Android host RPC dispatch | **partial: Android guest-to-dispatch set reconciled; cross-host consumer map remains open** | `core-bootstrap-census.json` mechanically extracts 119 guest operations and matches all 119 to `AndroidGuestScriptRuntime.dispatch`, with zero missing, duplicate or ambiguous operations. Five additional dispatch handlers have no literal bootstrap call site. Web callback-to-terminal-consumer contracts remain only partially resolved; Android native entry/bridge consumers remain. |
| JS0A-SURF-GEN-CSS | CSSStyleDeclaration generated property universe | **partially accounted; not machine-reconciled** | Existing table documents INITIAL_VALUES, SHORTHANDS, explicit additions and gap aliases; exact source-derived manifest is not yet checked by the validator. CSS implementation registry remains owned by the CSS workstream. |
| JS0A-SURF-GEN-CANVAS | CanvasRenderingContext2D METHODS/PROPS and Android equivalents | **closed for the four explicit registries** | Validator parses the source set literals separately for web methods/properties and Android methods/properties, then checks missing and unexpected member names against platform inventory status. Duplicate source names fail. |
| JS0A-SURF-GEN-OTHER | WebGL, WebGPU, Media and Android nodeHas generated/prefix tables | **open: source-to-row reconciliation incomplete** | Existing rows describe registries, but the validator does not yet reproduce each source set and separately reject missing, unexpected and duplicate members. Dynamic on* prefix is source-backed but needs its own rule schema. |
| JS0A-SURF-COLLISION | Common member names and source ownership | **partially corrected; core exposure collisions reconciled** | XHR `open`/`send` references remain owner-qualified. Node and EventTarget global registrations are distinct by platform and linked to the exact 0C.2 availability assertions. The general same-name collision audit remains outside these core scopes. |
| JS0A-SURF-COVERAGE | Existing test assertion mapping | **partial; exact core exposure assertions added** | Thirteen inventory rows now have explicit test references, including exact Node/EventTarget availability assertions. The existing coverage document still lists assertion blocks not projected to every applicable member. |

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

## JS-0D.1 core bootstrap reconciliation

`core-bootstrap-census.json` is generated and checked by `scripts/js-core-source-census.mjs`, and the inventory validator independently re-extracts its registrations. The Android scan includes the `BOOTSTRAP` literal array, `INTERSECTION_OBSERVER_SOURCE`, and the shared `NODE_TRAVERSAL_API_SOURCE`, `DOM_MATRIX_API_SOURCE`, and `SELECTION_API_SOURCE` modules. The web scan scopes `ScriptRuntime.installGlobals` plus those same shared modules. It records 67 web-global registration names, 165 Android registration entries representing 164 unique global names, 77 runtime callback occurrences (53 literal-named installGlobals callback registrations), 249 wrapper member-registration occurrences, embedded class/prototype/descriptor/factory observations, and exact owner ranges.

The current inventory adds 58 source-present GlobalThis rows and corrects four earlier platform classifications. The derived census has 153 core global names and no missing inventory rows or source-versus-status contradictions. `global.Node` is Android-implemented and absent from the web global registration scope; `global.EventTarget` has the same platform split. The web absence observations are linked to the exact `webidl-eventtarget.node-global` and `webidl-eventtarget.eventtarget-global` assertions from candidate `0cf386e359b11f0d53fd69fe9eac0c9ac9ad06af`. The fixture IDs, expected values and normative references were preserved.

The Android RPC register contains 119 unique guest operations and 119 matching dispatch cases. There are zero missing, duplicate or ambiguously routed operation records. Five dispatch handlers (`event.dispatch`, `font.load`, `font.loadMatching`, `intersection.request`, `text.decoder.release`) have no literal guest-bootstrap call in the scanned scope; they remain explicit handler-only entries rather than public API rows. These are internal transport operations, not Web API inventory members.

At the 0D.1b checkpoint all three requested surfaces were partial. The subsequent 0D.1c reconciliation closes the defined web bootstrap scope. Android bootstrap remains partial for class/prototype methods and accessors in `BOOTSTRAP`/`INTERSECTION_OBSERVER_SOURCE`, especially Proxy-backed dynamic member rules and wrapper factories. Web RPC remains partial until terminal engine/service consumer contracts are linked; Android RPC remains partial until `android/engine/entry.ts` native bridge consumers are mapped. Generic collision and full assertion-to-member mapping, plus specialized Graphics, Media and generated registries, remain separately tracked.

### JS-0D.1b web bootstrap and web callback extraction checkpoint

The extractor now parses the TypeScript owner methods and embedded guest JavaScript with the repository TypeScript AST dependency. The checked source scopes are `ScriptRuntime.wrapNodeList`, `wrapNode`, `defineNodeProperties`, `rectToJs`, `defineEventMethods`, `engineEventToJs`, `installGlobals`, `fireMediaQueryChanges`, and `wrapComputedStyle` in `src/engine/js/runtime.ts`, plus `NODE_TRAVERSAL_API_SOURCE`, `DOM_MATRIX_API_SOURCE`, and `SELECTION_API_SOURCE` in their owning modules. The census manifest records those owner ranges.

The AST-derived callback set has 77 `ctx.newFunction` occurrences across the runtime. `installGlobals` has 54 callback sites, of which 53 have literal callback names; the prior 53 count is preserved as a literal-name registration count. Callback route records include owner method, callback body and range, registration mechanism, target/property, branch conditions, conversion calls, error/catch behavior, and host-side call chains. Dynamic callback helper bodies are classified as internal adapters and are not promoted to public member rows. The manifest also records 249 member-registration occurrences, constructor/prototype/descriptor/factory observations from embedded sources, and all 67 web global registration names.

At that 0D.1b checkpoint, source-to-inventory mismatches blocked web closure. The 0D.1c entry below supersedes that status and records the completed member reconciliation. Callback terminal consumer contracts and Android member/native bridge findings remain open.

### JS-0D.1c web binding reconciliation update

The web bootstrap discrepancy queue is reconciled: 641 raw source occurrences, 550 unique interface/member candidates, 527 public candidates matched to inventory rows, 23 internal-only details, and 0 missing, unexpected, owner-ambiguous, or source-present/web-absent records. The corrected helper target assigns classList methods to `DOMTokenList`; `!isDocument` exposure is positive evidence for the non-Document `Node` wrapper and no longer classifies it as Document-only. Existing mismatched shared DOM rows retain their historical IDs with corrected interface owners. Exact occurrence ranges and the guest-template-to-repository line mapping are in `core-bootstrap-census.json`.

`JS0A-SURF-WEB-BOOTSTRAP` is closed for the extracted source universe. `JS0A-SURF-RPC` remains partial: all 77 callback occurrences have registration owners, but each is explicitly `unresolved` for terminal engine/service contract, conversion, error and lifecycle closure; host-call text chains do not establish those contracts. `JS0A-SURF-ANDROID-BOOTSTRAP` remains partial for Android prototype/accessor/indexed/prefix/factory scopes and native consumer mapping. Graphics, Media, generated CSS/other registries, generic collision coverage and full assertion-to-member mapping remain separately tracked. No production behavior changed.

JS-1A narrows the callback-consumer backlog for the touched runtime path: the guest `GlobalThis.queueMicrotask` operation is source-linked to QuickJS Promise jobs and the result-aware `ScriptRuntime.pumpJobs` consumer; its internal error reporter is resolved to `ScriptRuntime.onError`. The remaining callback route register has 76 unresolved terminal consumer contracts. This does not close web RPC or any Android RPC scope.

### JS-1C runtime scope and census update

The core callback census now resolves the six timer/rAF contracts touched by JS-1B to their exact guest registrations, `ScriptRuntime` delivery/cancellation/handle-release methods, `RenderEngine` scheduler methods, and passing stable assertion IDs from run `52882472340` / artifact `18295886191`. The derived totals are 77 callback occurrences, 7 resolved and 70 unresolved; web RPC remains partial. See `core-bootstrap-census.json` and `js1b-timer-lifecycle-evidence.json`.

JS-1C adds bounded document-generation checks for external script continuations, URL load supersession, Lua initialization, and image completion, plus partial QuickJS initialization cleanup and disposal diagnostics. These candidate fixes still require exact-SHA execution. The focused 14-variant Test262 rerun reproduced 14/14 historical failures on the pinned WASM. Ten target a Stage 1 Error.stack proposal at reviewed head `94c19a433fd9690b2d9c1da4105e01f817dbff5e`; four are staging tests with `esid: pending`, no feature metadata and no cited normative clause. Their raw failures remain unchanged. Scope decisions are recorded in `js1c-defect-register.json`.
