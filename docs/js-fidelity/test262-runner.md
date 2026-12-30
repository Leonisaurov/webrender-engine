# Test262 runner

`scripts/js-fidelity-test262-runner.mjs` runs guest test bodies in the `RELEASE_SYNC` module created by `quickjs-emscripten@0.32.0`, with the built `dist/engine-wasm/quickjs.wasm` supplied as `wasmBinary`. That is the byte identity selected by Aurora's `getQuickJSModule()` `locateFile` route. Node.js only orchestrates fixtures, reads corpus and harness files, applies deadlines, and serializes outcomes.

Each test variant receives a fresh QuickJS context. The runner loads pinned `harness/assert.js` and `harness/sta.js` plus metadata includes. It separates strict and sloppy variants, compiles parse-negative tests before evaluation, checks runtime-negative exception types, and pumps QuickJS pending jobs until `$DONE`, completion, error, or a bounded timeout. Each runtime keeps Aurora's 256 MiB memory, 1 MiB stack and 2,000 ms interrupt budget. Async completion is separately bounded. Test262 modules and host-dependent harness facilities are not silently emulated; they are excluded by manifest rules or recorded as unsupported.

Commands (from repository root, after the frozen install and build):

```sh
node scripts/js-fidelity-runtime-provenance.mjs artifacts/js-fidelity/runtime-provenance-comparison.json
node scripts/js-fidelity-select-test262.mjs --corpus /path/to/test262 --output /tmp/test262-selection.json
cmp /tmp/test262-selection.json docs/js-fidelity/test262-selection.json
node scripts/js-fidelity-test262-runner.mjs --corpus /path/to/test262 --wasm dist/engine-wasm/quickjs.wasm --self-test --output artifacts/js-fidelity/harness-integrity.json
node scripts/js-fidelity-test262-runner.mjs --corpus /path/to/test262 --wasm dist/engine-wasm/quickjs.wasm --require-no-failures --output artifacts/js-fidelity/test262-results.json
```

The final command exits nonzero when the conformance baseline has failures, timeouts, interruptions, unsupported selected harness prerequisites or omissions. Results are still written before that exit and uploaded by CI. Harness integrity is reported separately. The outcome document follows `test262-execution-results.schema.json`.

## Page-runtime integration

`tests/js0b-page-integration.mjs` launches the built Aurora page using the existing CDP test harness, then creates independent `RenderEngine` page contexts. It checks classic script execution, propagated script errors, Promise jobs, async/await, context isolation, disposal, and the production interrupt budget. The browser is only the host for Aurora; each page script runs through Aurora `ScriptRuntime` and its configured QuickJS WASM guest. This integration run is reported separately from intrinsic Test262 results.

The intrinsic runner directly applies equivalent production memory, stack and interrupt limits but does not run Aurora's page scheduler. Its pending-job loop is a controlled Test262 harness loop; page scheduling and teardown behavior are covered by the focused integration fixture.
