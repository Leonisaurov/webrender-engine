# D12 runtime/platform handoff — reproduced, not patched

Base engine: a08db2cf246e96a9b46f7dce81d098df64317be2.
D12b source checkpoint: 7d60678613ff22eb094ce754c2abef885bbfafb7.
CI 49240476448; normal apps artifact 16728886857 and guarded apps artifact 16728777309.
Both reports: 21 freshly executed cases, 12 pass, 9 fail, no blocks. The two independent modes agree.
D9b lifecycle: 36 guest navigations have stale realm/DOM; native 36 pass. D12b confirms this through guest location.assign, with no host fallback.

| Case | Native | Aurora | Candidate owner |
|---|---|---|---|
| nav-guest-same-origin | new realm, B, persisted, current origin/path | old global string, A, persisted, old path | runtime/navigation |
| nav-guest-cross-origin | new realm, B, null storage, localhost origin | old global string, A, persisted, 127.0.0.1 origin | runtime/security |
| app2-storage-separation | L, S, false | S, S, true | runtime/storage |
| app2-storage-length-key | length 2, one/two, null | TypeError | runtime/storage |
| app2-history-state | state/URL updated, one new entry | null values, empty search | runtime/navigation |
| app2-form-successful-controls | q=tea, yes=1, size=l, note=hello | selected size/note empty | DOM/forms |
| app2-form-required | input and form invalid before value | form reports valid | DOM/forms |
| app2-indexeddb-transaction | 7 after readwrite and readonly transactions | IndexedDB missing | platform storage |
| app2-microtask-order | sync,promise,microtask,nested,timer | sync,promise,nested,microtask,timer | runtime scheduler |

Relevant existing source in base: src/engine/engine.ts loadDocument creates ScriptRuntime only if absent; src/engine/js/runtime.ts installs location snapshot and document wrappers, duplicates one storage object to both globals, installs no-op History methods. This is a code inspection, not a complete root-cause proof. Preserve localStorage same-origin persistence while resetting realm; enforce per-origin storage and new document references. Recheck guest-driven navigation and D9 lifecycle after fix. Never count known guest assertion failures as infra blocks to hide them. Cross-origin case uses only synthetic loopback data, not user data. No external sites until isolation verified; CDP launcher disables Chrome native sandbox. Existing Landlock guard does not eliminate all host read surface.

Run from the lab branch with CI: node conformance-lab/run.mjs --category=local-app (requires built dist, static server at 3000, fixture server at 3001, verified loopback-only namespace); workflow apps and apps-guarded.
Do not alter engine in this branch; share this handoff with the appropriate engine owners.
