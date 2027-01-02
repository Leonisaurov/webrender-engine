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
    if len(raw) != 21:
        raise SystemExit(f"expected 21 native guest samples, received {len(raw)}")
    apk_path = Path(os.environ.get("JS1D_ANDROID_BROWSER_APK", "android/runtime/build/runtime-smoke/aurora-browser-smoke.apk"))
    apk_bytes = apk_path.read_bytes()
    fixture_bytes = urllib.request.urlopen("http://127.0.0.1:4174/js1d-dom-token-list.html", timeout=8).read()
    with zipfile.ZipFile(apk_path) as apk:
        native = apk.read("lib/x86_64/libaurora_qjs_jni.so")
        bundle = apk.read("assets/aurora-engine.js")
        try:
            route_identity = json.loads(apk.read("assets/js1d-qualification-route.json"))
        except KeyError:
            route_identity = {"route": "shared", "trustedBuildIdentity": False}
    route = route_identity.get("route", "shared")
    source_sha = os.environ.get("GITHUB_SHA")
    if not source_sha or not re.fullmatch(r"[0-9a-f]{40}", source_sha):
        source_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    stddev = (sum((value - (sum(raw) / len(raw))) ** 2 for value in raw) / len(raw)) ** 0.5
    runtime_identity = "|".join([
        "quickjs-ng=6ec23107805f2bec02cd06d70eceee037c6095b9",
        f"native={sha256(native)}", f"abi={getprop('ro.product.cpu.abi')}",
        f"api={getprop('ro.build.version.sdk')}", f"device={getprop('ro.build.fingerprint')}",
    ])
    output = {
        "schemaVersion": 2,
        "level": "candidate-only-diagnostic",
        "platform": "android-native",
        "workload": {
            "name": "page-guest DOMTokenList toggle plus geometry read",
            "operations": 81,
            "fixtureSha256": sha256(fixture_bytes),
            "finalStateSha256": sha256((match.group("class_list") + ":geometry-read-passed").encode()),
            "classListIdentity": "js1dClassListIdentity=JS1D_CLASSLIST_IDENTITY_OK" in log,
            "promiseAndMicrotaskOrder": match.group("order"),
            "reacquiredClassListSawMutation": match.group("reacquired") == "true",
            "cancelledTimerRan": match.group("cancelled") == "true",
        },
        "routes": {
            route: {
                "route": route,
                "sourceSha": source_sha,
                "runtime": {"identity": runtime_identity, "enginePin": "6ec23107805f2bec02cd06d70eceee037c6095b9"},
                "artifactHashes": {"apkSha256": sha256(apk_bytes), "nativeLibrarySha256": sha256(native),
                                   "engineBundleSha256": sha256(bundle), "fixtureSha256": sha256(fixture_bytes)},
                "timing": {"coldClassListAcquisitionMs": float(match.group("cold_ms")),
                           "p50GuestMs": percentile(raw, 0.50), "p95GuestMs": percentile(raw, 0.95),
                           "populationStddevGuestMs": stddev, "rawGuestMs": raw},
                "resources": {},
                "ownershipSnapshots": [],
            }
        },
        "measurement": {"clock": "guest performance.now() monotonic clock", "order": [route],
                        "warmupCount": 0, "sampleCount": len(raw),
                        "rawSamples": [{"route": route, "guestMs": value} for value in raw],
                        "summary": {"p50GuestMs": percentile(raw, 0.50), "p95GuestMs": percentile(raw, 0.95),
                                    "populationStddevGuestMs": stddev}},
        "qualification": {
            "verified": False,
            "notes": [
                "Candidate-only native guest benchmark record; no native baseline pair was collected.",
                "The 21 guest samples and cold wrapper acquisition are actual page-guest measurements.",
                f"Route manifest verified={route_identity.get('trustedBuildIdentity', False)}; paired/resource qualification is not claimed.",
            ],
        },
        "provenance": {"routeIdentity": route_identity, "rawInstrumentationResult": record},
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"JS1D_ANDROID_BENCHMARK_JSON_OK samples={len(raw)} p50Ms={percentile(raw, 0.50)} p95Ms={percentile(raw, 0.95)} paired=false")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
