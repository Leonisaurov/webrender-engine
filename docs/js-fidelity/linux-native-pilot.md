# Linux JS-1D pilot (not general page JavaScript)

This independent development slice starts at Linux v0.1.16
`0ed9e2a033feb1314a746ff7feaf729071f4d96b`. Donor PR #9 remains draft.
Its native executable donor `d49916a77fc5d5df8939180f0e39a7c55dc14632`
qualified Android paired native execution; the newer PR head
`9ccc77cfdcd7fac6aadb5dfac00aa911a1339aaf` adds production WASM resource
qualification, which is not assumed complete in this Linux experiment.

The Linux native host already imports Android's isolated guest TypeScript
runtime. This slice imports the exact donor transport-neutral token-list
source (Git blob `2b804365e1e4177de922cdca6c7976a48fd82710`) and the donor
shared facade and dispatch hunks, using its canonical wrapper behavior
instead of constructing a Linux-specific DOM API implementation. Host
privileges remain separate. The new QuickJS runtime/context is not the
trusted rendering context; only bounded UTF-8 string RPC crosses the
boundary. The Linux whitelist admits a tiny existing DOM read/token-list,
event and one-shot timer subset. Storage, network requests, DOM construction,
synthetic dispatch, native globals, module loading and navigation through
the guest bridge are excluded. No arbitrary page scripts are enabled.

The pilot requires all of: explicit CMake `AURORA_ENABLE_JS1D_PILOT=ON`
(build script env `AURORA_LINUX_BUILD_JS1D_PILOT=1`), exact source-matched
embedded engine bytecode, explicit runtime env `AURORA_LINUX_JS1D_PILOT=1`,
and one exact named HTTP loopback fixture on `127.0.0.1:4189` without a
redirect or POST. All pilot subresources are refused. Default binaries and
default runtime behavior remain script-disabled. Native gesture/user
navigation outside the fixtures does not acquire guest runtime privileges.
The native worker services one due timer per wake in a pilot page only;
default caret-only scheduling remains unchanged.

Native QuickJS-NG is the existing pinned `6ec23107805f2bec02cd06d70eceee037c6095b9`,
matching the Android donor. The web benchmark historically used WASM SHA-256
`105c3bed22d457e43e3d1c3c1c6959fda62a8fe06f0fc8a985303c3a2be72232`;
we do not establish identical native/WASM source provenance merely from
these pins. Guest heap limit 16 MiB, stack 512 KiB, ordinary execution
250 ms (bounded trusted bootstrap 2 s), at most 10,000 pending jobs per
evaluation, 1,024 evaluations and 32,768 bridge calls per fixture page;
the existing host deadline always applies and is intersected with the
guest budget during reentrant RPC. The worker owns runtime/context per
document; fatal termination does not recreate a runtime in that document.
Destroying the page frees its runtime, context and owner arrays. A guest-map
count is unavailable after context destruction rather than fabricated zero.

The focused CI performs a real GTK/X11 physical click, initial and callback
exception microtask checkpoints, actual style/paint changes, timer delivery,
post-due cancellation, armed replacement callback suppression with a positive
replacement control, two independent same-origin tabs, negative host
capabilities, module refusal, memory and deadline refusal, and compile/runtime
default-off negatives. It retains exact revision, raw native timings,
QuickJS allocation observations, RPC counts and byte totals, PSS snapshots
and actual screenshots. These are not a matched legacy/shared resource
benchmark or proof of unrestricted Linux guest scripting. No JS-1D closure,
new external API conformance, general site support or public release is
claimed. CI is pending until actual gates pass.

## Follow-on: Linux contract adapter (not general page JavaScript)

The exact qualified starting point is the pilot at
`b78550628bcfb84f081fbb40581ab1fadb2a6207` (native CI 53226680410).
At review time PR #9 head was `380b7ff9ad08ba984e556ce41e1839a072714c7b`;
the delta since donor `d49916a77fc5d5df8939180f0e39a7c55dc14632` contains
WASM-side instrumentation, workflow and evidence changes, not a replacement
native token-list dispatcher. No peer merge or native donor change is needed.

Linux now captures a reusable per-engine-context adapter function instead of
binding a policy function at each call. The explicit allowed operation names
are checked against the existing `AURORA_WEB_IDL` declaration (including
inherited members); names missing from the contract fail closed. Internal
document metadata required by the existing guest protocol remains separately
enumerated. The IDL is not an authorization list: the adapter must explicitly
admit each member with the same narrow transport argument limits, and the
shared native dispatcher still owns semantics and node identities.

The new bounded read-only slice is scoped element query/selector matching,
parent/child/sibling traversal, root and has-child queries, existing
child-node/element collections, and class/id attribute existence. The
document's inherited childNodes is supported separately; Document.children
is deliberately not admitted because the current core Document does not
implement that getter. No arbitrary attributes, DOM construction or mutation
beyond the previously qualified DOMTokenList subset are granted.

Qualification extends the same original loopback page fixtures with a
hidden two-leaf DOM, pixel-backed read-only contract checks, actual separate
physical input in both active tabs followed by timer and microtask positive
controls, fresh replacement context and the already existing owner/teardown,
OOM/deadline, no-network/storage/module, and default-off negatives. The
C guard, fixed loopback allowlist, trusted bytecode gate, native QuickJS
revision, memory/stack/evaluation/RPC limits, and host/guest runtime
separation are unchanged. Results remain pending until exact candidate
native CI passes. This is not JS-1D closure or Internet page JS availability.
