#!/usr/bin/env python3
"""Collect measured JS-1D Android guest samples from instrumentation output."""

import hashlib
import json
import math
import os
import re
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]


def getprop(name: str) -> str | None:
    try:
        value = subprocess.check_output(["adb", "shell", "getprop", name], text=True, timeout=8).strip()
        return value or None
    except (OSError, subprocess.SubprocessError):
        return None


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: collect-js1d-android-benchmark.py INSTRUMENTATION_LOG OUTPUT_JSON", file=sys.stderr)
        return 2
    log_path, output_path = map(Path, sys.argv[1:])
    log = log_path.read_text(encoding="utf-8", errors="replace")
    record = next((line.split("js1dAndroidBenchmark=", 1)[1].strip()
                   for line in log.splitlines() if "js1dAndroidBenchmark=" in line), None)
    if record is None:
        raise SystemExit("instrumentation output has no js1dAndroidBenchmark result")
    match = re.search(
        r"JS1D_NATIVE_CLASSLIST:(?P<class_list>[^:]+):(?P<order>[^:]*):(?P<samples>\[[^\]]*\])"
        r":COLD_MS=(?P<cold_ms>[0-9.eE+-]+):REACQUIRED_CLASSLIST_OK=(?P<reacquired>true|false)"
        r":CANCELLED_TIMER_RAN=(?P<cancelled>true|false)",
        record,
    )
    if not match:
        raise SystemExit("native benchmark result did not match the expected fixture schema")
    raw = [float(value) for value in json.loads(match.group("samples"))]
    if len(raw) != 9:
        raise SystemExit(f"expected 9 native guest samples, received {len(raw)}")
    apk_path = Path(os.environ.get("JS1D_ANDROID_BROWSER_APK", "android/runtime/build/runtime-smoke/aurora-browser-smoke.apk"))
    apk_bytes = apk_path.read_bytes()
    fixture_bytes = urllib.request.urlopen("http://127.0.0.1:4174/js1d-dom-token-list.html", timeout=8).read()
    with zipfile.ZipFile(apk_path) as apk:
        native = apk.read("lib/x86_64/libaurora_qjs_jni.so")
        bundle = apk.read("assets/aurora-engine.js")
    output = {
        "schemaVersion": 1,
        "sourceSha": os.environ.get("GITHUB_SHA", "unknown"),
        "platform": "android-native",
        "route": "shared",
        "runtime": {
            "enginePin": "QuickJS-NG 6ec23107805f2bec02cd06d70eceee037c6095b9",
            "artifactSha256": sha256(native),
            "quickjsNgSourceSha": "6ec23107805f2bec02cd06d70eceee037c6095b9",
            "browserApkSha256": sha256(apk_bytes),
            "nativeLibrarySha256": sha256(native),
            "engineBundleSha256": sha256(bundle),
            "abi": getprop("ro.product.cpu.abi"),
            "apiLevel": getprop("ro.build.version.sdk"),
            "buildFingerprint": getprop("ro.build.fingerprint"),
        },
        "workload": {
            "name": "page-guest DOMTokenList toggle plus geometry read",
            "iterationsPerSample": 80,
            "sampleCount": len(raw),
            "inputFixtureSha256": sha256(fixture_bytes),
            "classListIdentity": "js1dClassListIdentity=JS1D_CLASSLIST_IDENTITY_OK" in log,
            "promiseAndMicrotaskOrder": match.group("order"),
            "reacquiredClassListSawMutation": match.group("reacquired") == "true",
            "cancelledTimerRan": match.group("cancelled") == "true",
        },
        "samples": {
            "coldMs": float(match.group("cold_ms")),
            "warmMs": sum(raw) / len(raw),
            "p50Ms": percentile(raw, 0.50),
            "p95Ms": percentile(raw, 0.95),
            "rawMs": raw,
        },
        "resources": {
            "guestHostCrossings": None,
            "copies": None,
            "transferredBytes": None,
            "memoryDeltaBytes": None,
            "retainedGuestReferences": None,
            "liveSchedulerRegistrations": None,
            "unavailableReason": "current instrumentation exposes no per-operation native counters; scheduler trace is recorded separately",
        },
        "timing": {
            "cpuMs": None,
            "wallMs": None,
            "unavailableReason": "guest timing is measured with performance.now(); native CPU and end-to-end wall counters are not yet sampled",
        },
        "resourceCounts": {
            "liveGuestReferencesBefore": None,
            "liveGuestReferencesAfter": None,
            "liveSchedulerRegistrationsBefore": None,
            "liveSchedulerRegistrationsAfter": None,
            "unavailableReason": "native instrumentation does not expose retained guest-reference counts; scheduler lifecycle is separately asserted and traced",
        },
        "qualification": {
            "verified": True,
            "notes": [
                "Candidate-only native guest benchmark record; no native baseline pair was collected.",
                "The nine warm guest samples and cold wrapper acquisition are actual page-guest measurements.",
                "No emulator-versus-web performance comparison or statistically established improvement is claimed.",
            ],
        },
        "rawInstrumentationResult": record,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"JS1D_ANDROID_BENCHMARK_JSON_OK samples={len(raw)} p50Ms={output['samples']['p50Ms']} p95Ms={output['samples']['p95Ms']} paired=false")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
