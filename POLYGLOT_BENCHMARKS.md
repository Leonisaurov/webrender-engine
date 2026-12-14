# Aurora Polyglot benchmarks

## Lua/Wasm microbenchmark

Run from the repository root after building the Lua Wasm artifacts:

```sh
node tests/perf/lua.mjs
```

The runner uses the installed `esbuild` already used by the test harnesses; it
does not add a product dependency. It builds the benchmark entry into a temporary
directory, then measures the integrated official Lua 5.4.9 Wasm runtime against
an in-memory Aurora `Document` and a deterministic host scheduler.

It reports:

- First `LuaScriptRuntime.create()` duration, including the first runtime module
  import, Wasm instantiation, state creation, interface registration and Lua
  bootstrap. It excludes Node process launch and the temporary esbuild step.
- Repeated source compilation plus arithmetic execution.
- Lua DOM lookup, userdata property access and DOM mutation through actual
  Aurora bindings.
- Host event dispatch into a retained Lua listener.
- `task.spawn` with ten `task.wait(0)` yields, including host scheduling and Lua
  coroutine resumes.

Each operation group performs one untimed warmup and seven timed samples. The
runner prints median, p95 and raw samples. “Per operation” divides the median
for a whole sample by its group count; it is not a per-bytecode instruction
rate. For DOM and coroutine groups, the group includes both Lua execution and
Aurora host-binding/scheduler work.

## Initial local run (2026-12-06)

One run in this Cloud Linux x64 workspace with Node v24.22.3 produced:

| Measurement | Median | p95 |
| --- | ---: | ---: |
| First runtime initialization | 18.718 ms | — |
| Compile + execute arithmetic | 0.086 ms/call | 0.127 ms |
| DOM lookup + userdata property (250 lookups) | 5.481 ms | 13.148 ms |
| DOM mutation + style hooks (50 mutations) | 0.853 ms | 1.123 ms |
| Host to Lua event callback (200 callbacks) | 0.938 ms | 2.499 ms |
| Spawn + resume (20 tasks × 10 yields) | 1.112 ms | 2.324 ms |

This is a single local baseline, not a target or a cross-machine comparison.
Raw samples can be preserved from the runner's JSON output when collecting later
comparisons.

## Focused Lua implementation comparison

Run from the Aurora repository root with Lua 5.4.9 and the Seis Tonos checkout
available. The default paths match the sibling checkouts in this workspace;
override them when yours differ:

```sh
LUA_BIN=/path/to/lua-5.4.9/src/lua \
SEIS_TONOS_ROOT=/path/to/seis-tonos \
npm run benchmark:lua-polyglot
```

The runner sends the exact same host-independent source in
`tests/perf/lua-corpus.lua` through three paths: the official Lua 5.4.9 CLI,
Aurora's integrated Lua 5.4.9 Wasm runtime, and Seis Tonos's `transpile()` plus
`LuaHost`. It first requires byte-for-byte identical output, then reports nine
timed runs per mode with median, p95 and raw samples. It also reports translator
time, generated-module import time and Wasm initialization separately.

The translator is bundled with the benchmark harness into a temporary directory
only. The benchmark does not copy it into `src/engine/lua/`, `public/` or the
product runtime, and it adds no dependencies. It uses the existing `esbuild`
dev dependency.

CI fetches the Seis Tonos source from `Leonisaurov/seis-tonos` at the pinned
commit `4dc51d7d779b9ac54844e0908e68b271f6602f86` and checks the resolved SHA
before running this benchmark. The checkout is temporary and is not added as a
project or runtime dependency.

The timing phases have different boundaries: CLI runs include a new process and
Lua parsing; Wasm timings reuse an initialized VM but parse/execute each run;
translated timings reuse an imported JS module and exclude translation and JS
module import, which are listed separately. This is a small arithmetic/table/
string corpus, not a DOM or browser benchmark. Treat the figures as local
diagnostics rather than a direct ranking of end-user performance.

### Initial focused run (2026-12-07)

One run in this Cloud Linux x64 workspace, using Node v24.22.3 and official Lua
5.4.9, produced the same output in all three modes
(`59729280\t512\t512\t7777744444444444`):

| Measurement | Median | p95 |
| --- | ---: | ---: |
| Lua 5.4.9 CLI (process + parse + run) | 2.741 ms | 10.801 ms |
| Aurora Lua 5.4.9 Wasm (parse + run, initialized VM) | 0.948 ms | 1.373 ms |
| Seis Tonos translated JS (run, imported module) | 2.437 ms | 3.834 ms |
| Lua-to-JS translation | 0.376 ms | 3.715 ms |
| Generated JS module import | 0.411 ms | — |
| Aurora Wasm initialization | 16.113 ms | — |

This is one local sample set; the translator compilation p95 includes a cold
first sample, and the CLI and translated-JS p95 values include noisy outliers.
The runner prints the full raw data for repeatable follow-up runs.

## Limits of the measurements

These are local microbenchmarks in Node with mocked engine scheduling, not
browser frame benchmarks, physical Android results or performance guarantees.
They do not compare QuickJS or physical-device performance.
They do not measure rendering, network, battery, inter-runtime transfer or
end-user application latency. The current runtime exposes no per-state memory
counter, so the runner deliberately reports no Lua heap measurement; Node heap
size would not be a valid substitute for the Lua allocator quota.

For useful comparisons, run on an otherwise idle machine, preserve the raw
samples and machine/runtime versions, and compare the same commit and command.
Do not compare results collected on different runners as if they were directly
comparable.
