# Existing test coverage evidence

This is a source review of test assertions, not a new test run. It distinguishes assertions of guest behavior from host setup and from historical CI references. Eleven capability rows have concrete assertion/test references in the machine-readable inventory. The examples below describe broader nearby coverage without assigning every test in a file to every member in that family.

JS-0C.1 adds a separate execution-backed mapping in `web-api-differential-report.md` and the uploaded `guest-exposure-reconciliation.json`: 15 selected fixtures, 57 exact assertions, each linked only to inventory members actually exercised. The WPT-derived results are not retroactively attributed to historical test files or Android members.

| Surface | Evidence in source | What it asserts | Coverage class |
| --- | --- | --- | --- |
| Android guest global exposure | `tests/android-guest-runtime.mjs:1164-1166` | Enumerated globals exist in the QuickJS guest context | Direct availability assertion |
| Android DOM APIs | `tests/android-guest-runtime.mjs:1009-1011,1052-1055,1060` | Proxy/collection members, document factory methods, and appendChild result | Direct member behavior; subset only |
| Android EventTarget and Event | `tests/android-guest-runtime.mjs:401-416,1078-1097,2465-2495` | EventTarget presence, abort events, cancelable dispatch, preventDefault, listener identity/once behavior | Direct assertions; selected cases |
| Android storage and URL APIs | `tests/android-guest-runtime.mjs:1167-1185` | local/session storage get/set and URL/URLSearchParams behavior | Direct assertions; selected members |
| Android DOM selection | `tests/android-guest-runtime.mjs:1605-1610` | Range creation and Selection range addition | Direct assertion; small subset |
| Android MutationObserver | `tests/android-guest-runtime.mjs:2176` onward | Observer delivery and mutation records | Direct assertions; selected record types/options |
| Web MutationObserver | `tests/features.mjs:4202-4267` | Available constructor, batching, oldValue, child/attribute/text records, filters, disconnect/control behavior | Direct assertions; selected semantics |
| Web Range/Selection | `tests/features.mjs:3738-3790,4427-4502` | Range boundaries, selection strings, identity, deletion and collapse behavior | Direct assertions; selected semantics |
| Binary Fetch/Response | `tests/fetch-binary.mjs:17-41,58-79` | arrayBuffer bytes, body reuse errors, size-limit behavior, fixture transport | Direct assertions for those cases; not all Response methods |
| Script loading/lifecycle | `tests/script-runtime-lazy.mjs` | Lazy runtime creation, classic script ordering, module handling, disposal of stale runtime | Direct assertions for lifecycle contracts |
| Network backend | `tests/network-backend.mjs` | Request fixture routing and backend behavior | Backend contract coverage; not full guest Fetch semantics |
| Input dispatch | `tests/interactions.mjs:55-67,156,237` | Synthetic mouse/keyboard dispatch driving interactions | Integration coverage; not the full Event interface contract |

Historical exact-base evidence supplied by the coordinator remains separate: Core/Lua run `52662465748`, npm job `162974101961`, Graphics run `52662465735`, Media run `52662465792`, and Android run `52662465718` attempt 2. Those results qualify the original base only. They do not become member-level execution evidence for this candidate, and the Android native instrumentation line was `QUICKJS_INSTRUMENTATION_OK` in that historical run.

Coverage gaps include systematic descriptors/prototype inheritance, option dictionaries, coercion, exception names, negative cases, web-versus-Android parity, storage boundary behavior, Request/Headers methods, every generated CSS property, and the entire Graphics/Media RPC registries.
