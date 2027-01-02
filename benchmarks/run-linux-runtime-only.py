#!/usr/bin/env python3
import json
import os
import platform
import subprocess
from pathlib import Path

OUT = Path(os.environ.get("BENCH_OUT", "artifacts/runtime-only"))
OUT.mkdir(parents=True, exist_ok=True)
bins = {
    "QuickJS-NG native": Path(os.environ["QUICKJS_BENCH"]),
    "Lua 5.4.9 C": Path(os.environ["LUA_BENCH"]),
}
records = []
for pair in range(10):
    order = list(bins.items())
    if pair % 2:
        order.reverse()
    for label, binary in order:
        raw = subprocess.check_output([str(binary)], text=True)
        sample = json.loads(raw)
        if sample["language"] != label or sample["verified_workloads"] != 5:
            raise RuntimeError(f"benchmark result validation failed: {raw}")
        records.append({"pair": pair + 1, **sample})

def summary(label, key):
    values = sorted(r[key] for r in records if r["language"] == label)
    return {"median": values[(len(values) - 1) // 2], "p95": values[(len(values) * 95 + 99) // 100 - 1]}

result = {
    "schema": "aurora-runtime-only-v1",
    "platform": "Linux hosted runner; native C runtimes; runtime-only, no browser or DOM adapter",
    "hardware": platform.platform(),
    "architecture": platform.machine(),
    "cpu_model": next((line.split(":", 1)[1].strip() for line in Path("/proc/cpuinfo").read_text().splitlines() if line.startswith("model name")), "unknown"),
    "pairing": "10 alternating process pairs; each process has 20 internal warm samples and 3 warm-ups",
    "workloads": ["scalar integer loop", "string concatenation", "object/table allocation and sum", "modulo loop", "string allocation and concatenation", "repeated function calls"],
    "correctness": "Every workload result is checked against a fixed integer or byte-count expectation before samples are accepted.",
    "results": {label: {
        "process_cold_median_ms": summary(label, "cold_create_bootstrap_ms_median"),
        "process_warm_five_workloads_ms": summary(label, "warm_five_workloads_ms_median"),
        "process_explicit_collection_ms": summary(label, "explicit_collection_ms_median"),
        "process_peak_runtime_bytes": summary(label, "peak_runtime_bytes"),
    } for label in bins},
    "raw": records,
}
(OUT / "raw-samples.json").write_text(json.dumps(result, indent=2) + "\n")
print(json.dumps({k: v for k, v in result.items() if k != "raw"}, indent=2))
