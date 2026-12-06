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

## Limits of the measurements

These are local microbenchmarks in Node with mocked engine scheduling, not
browser frame benchmarks, physical Android results or performance guarantees.
They do not compare QuickJS, translated Seis Tonos output or native Lua yet.
They do not measure rendering, network, battery, inter-runtime transfer or
end-user application latency. The current runtime exposes no per-state memory
counter, so the runner deliberately reports no Lua heap measurement; Node heap
size would not be a valid substitute for the Lua allocator quota.

For useful comparisons, run on an otherwise idle machine, preserve the raw
samples and machine/runtime versions, and compare the same commit and command.
Do not compare results collected on different runners as if they were directly
comparable.
