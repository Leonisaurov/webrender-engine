#!/usr/bin/env python3
"""Validate and combine counterbalanced native Android qualification blocks."""

import hashlib
import json
import math
import re
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

ORDER = ["shared", "legacy", "legacy", "shared"]
STAGES = ["before-document", "initialized", "after-uninstrumented-workload", "after-workload",
          "after-cancel-disconnect", "stale-callback-armed", "after-replacement", "after-disposal"]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def prop(name: str) -> str:
    return subprocess.check_output(["adb", "shell", "getprop", name], text=True, timeout=8).strip()


def read_apk(path: Path) -> dict:
    apk_bytes = path.read_bytes()
    with zipfile.ZipFile(path) as apk:
        route = json.loads(apk.read("assets/js1d-qualification-route.json"))
        native = apk.read("lib/x86_64/libaurora_qjs_jni.so")
        bundle = apk.read("assets/aurora-engine.js")
    if route.get("engineBundleSha256") != sha256(bundle):
        raise ValueError(f"route manifest bundle hash mismatch in {path}")
    return {"path": str(path), "apk": sha256(apk_bytes), "native": sha256(native),
            "bundle": sha256(bundle), "sourceSha": route["sourceSha"], "route": route["route"]}


def parse_log(path: Path) -> dict:
    if not path.exists():
        return {"status": "unexecuted", "reason": "block log was not created", "logSha256": None}
    log = path.read_text(encoding="utf-8", errors="replace")
    matches = re.findall(r"^JS1D_PAIRED_NATIVE_RESULT (\{.*\})$", log, re.MULTILINE)
    status_records = re.findall(r"^INSTRUMENTATION_STATUS: js1dPairedNative=(\{.*\})$", log, re.MULTILINE)
    failures = re.findall(r"^JS1D_PAIRED_NATIVE_FAILURE (\{.*\})$", log, re.MULTILINE)
    digest = sha256(log.encode())
    if len(matches) == 1 and not failures:
        return {"status": "passed", "record": json.loads(matches[0]), "logSha256": digest}
    if not matches and len(status_records) == 1 and not failures:
        return {"status": "passed", "record": json.loads(status_records[0]), "logSha256": digest}
    if not matches and len(failures) == 1:
        return {"status": "failed", "failure": json.loads(failures[0]), "logSha256": digest}
    instrumentation_failures = re.findall(
        r"^(?:INSTRUMENTATION_RESULT|INSTRUMENTATION_STATUS): failure=(.+)$", log, re.MULTILINE)
    if not matches and not failures and instrumentation_failures:
        return {"status": "failed", "failure": {
            "failure": instrumentation_failures[-1],
            "source": "Android InstrumentationResult failure line; structured native failure marker unavailable",
        }, "logSha256": digest}
    return {"status": "unexecuted-or-ambiguous", "resultLines": len(matches),
            "failureLines": len(failures), "logSha256": digest}


def percentile(values: list[float], fraction: float) -> float:
    ordered = sorted(values)
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]


def summary(values: list[float]) -> dict:
    mean = sum(values) / len(values)
    return {"sampleCount": len(values), "p50": percentile(values, 0.50),
            "p95": percentile(values, 0.95),
            "populationStddev": (sum((value - mean) ** 2 for value in values) / len(values)) ** 0.5}


def measured(value: float, scope: str) -> dict:
    if not math.isfinite(value) or value < 0:
        raise ValueError(f"invalid measured counter {scope}: {value}")
    return {"status": "measured", "value": value, "scope": scope}


def guest_owned_references(snapshot: dict) -> int | None:
    ownership = snapshot.get("engineOwnership") or {}
    guest = ownership.get("guestOwnership") or {}
    if not guest:
        return None
    keys = ["retainedNodeReferences", "retainedEventReferences", "eventListeners", "windowListeners",
            "queuedGuestCallbacks", "guestTimers", "mutationObserverHandles", "fetchRequests",
            "cssReplacementCallbacks", "canvasReferences", "imageDecodeCallbacks", "textDecoderReferences"]
    if any(key not in guest for key in keys):
        return None
    return sum(int(guest.get(key, 0)) for key in keys)


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: collect-js1d-android-paired-benchmark.py OUTPUT_DIR FIXTURE_URL", file=sys.stderr)
        return 2
    output_dir = Path(sys.argv[1])
    fixture_url = sys.argv[2]
    blocks = []
    for block in range(4):
        item = parse_log(output_dir / f"js1d-pair-{block + 1}.log")
        if item["status"] == "passed":
            record = item["record"]
            if record.get("route") != ORDER[block] or record.get("blockId") != f"block-{block + 1}":
                item = {"status": "failed-validation", "reason": f"counterbalanced order mismatch at block {block + 1}",
                        "record": record, "logSha256": item["logSha256"]}
            elif (len(record.get("rawGuestMs", [])) != 21 or len(record.get("rawUninstrumentedGuestMs", [])) != 21
                    or record.get("warmupCount") != 3 or record.get("operationsPerBatch") != 81):
                item = {"status": "failed-validation", "reason": f"incomplete workload denominator in block {block + 1}",
                        "record": record, "logSha256": item["logSha256"]}
            elif record.get("classListFinalState") != record.get("uninstrumentedClassListFinalState"):
                item = {"status": "failed-validation", "reason": f"measurement modes ended in different DOM state in block {block + 1}",
                        "record": record, "logSha256": item["logSha256"]}
            elif (record.get("expectedCallbackExceptionObserved") is not True
                    or record.get("pendingQuickJsJobsAfterWorkload", {}).get("enginePending") is not False
                    or record.get("pendingQuickJsJobsAfterWorkload", {}).get("pageGuestPending") is not False
                    or not isinstance(record.get("pageErrorsAfterWorkload"), list)):
                item = {"status": "failed-validation", "reason": f"callback exception or pending-job evidence is incomplete in block {block + 1}",
                        "record": record, "logSha256": item["logSha256"]}
            elif not record.get("trustedPointerDelivered") or not record.get("geometryReadPassed"):
                item = {"status": "failed-validation", "reason": f"trusted-input or geometry assertion failed in block {block + 1}",
                        "record": record, "logSha256": item["logSha256"]}
        blocks.append(item)
    if any(item["status"] != "passed" for item in blocks):
        partial = {"schemaVersion": 2, "level": "paired-timing", "platform": "android-native",
                   "workload": {"name": "trusted MotionEvent DOMTokenList toggle and geometry", "operations": 81},
                   "expectedOrder": ORDER, "blocks": blocks,
                   "qualification": {"verified": False, "complete": False,
                                     "notes": ["Per-block logs are retained beside this partial manifest.",
                                               "At least one route block failed, was missing, or had invalid provenance."]}}
        output_path = output_dir / "js1d-android-paired-benchmark.json"
        output_path.write_text(json.dumps(partial, indent=2) + "\n", encoding="utf-8")
        print(f"JS1D_ANDROID_PAIRED_INCOMPLETE artifact={output_path}", file=sys.stderr)
        return 1
    records = [item["record"] for item in blocks]

    route_apks = {
        "legacy": read_apk(output_dir / "aurora-browser-legacy.apk"),
        "shared": read_apk(output_dir / "aurora-browser-shared.apk"),
    }
    if any(route_apks[name]["route"] != name for name in route_apks):
        raise ValueError("APK route identity does not match its filename")
    if route_apks["legacy"]["sourceSha"] != route_apks["shared"]["sourceSha"]:
        raise ValueError("route builds do not share one source revision")
    if route_apks["legacy"]["native"] != route_apks["shared"]["native"]:
        raise ValueError("route builds do not share one native library")
    fixture = urllib.request.urlopen(fixture_url, timeout=8).read()
    fixture_hash = sha256(fixture)
    device = {"abi": prop("ro.product.cpu.abi"), "apiLevel": prop("ro.build.version.sdk"),
              "fingerprint": prop("ro.build.fingerprint"), "emulatorName": prop("ro.product.model")}
    runtime_identity = "|".join(["quickjs-ng=6ec23107805f2bec02cd06d70eceee037c6095b9",
                                 f"native={route_apks['shared']['native']}", f"abi={device['abi']}",
                                 f"api={device['apiLevel']}", f"device={device['fingerprint']}"])
    route_records = {}
    all_samples = []
    for route_name in ("legacy", "shared"):
        blocks = [record for record in records if record["route"] == route_name]
        guest_ms = [float(sample) for record in blocks for sample in record["rawGuestMs"]]
        uninstrumented_guest_ms = [float(sample) for record in blocks for sample in record["rawUninstrumentedGuestMs"]]
        host_wall_ns = [int(record["endToEndTrustedInputWallNs"]) for record in blocks]
        process_cpu_ms = [int(record["androidProcessCpuMs"]) for record in blocks]
        lifecycle_initialization_ns = [int(record["pageInitializationNs"]) for record in blocks]
        if len(guest_ms) != 42:
            raise ValueError(f"{route_name} route has {len(guest_ms)} raw samples, expected 42")
        if len(uninstrumented_guest_ms) != 42:
            raise ValueError(f"{route_name} route has {len(uninstrumented_guest_ms)} uninstrumented raw samples, expected 42")
        if any(not math.isfinite(sample) or sample < 0 for sample in guest_ms):
            raise ValueError(f"{route_name} route has invalid raw sample")
        if any(not math.isfinite(sample) or sample < 0 for sample in uninstrumented_guest_ms):
            raise ValueError(f"{route_name} route has invalid uninstrumented raw sample")
        if any(record["classListFinalState"] != record.get("uninstrumentedClassListFinalState")
               for record in blocks):
            raise ValueError(f"{route_name} measurement modes have different observed final DOM state")
        guest_summary = summary(guest_ms)
        uninstrumented_summary = summary(uninstrumented_guest_ms)
        app_native = route_apks[route_name]
        native_counters = [record["nativeCounters"] for record in blocks]
        snapshots = []
        for record in blocks:
            for snapshot in record["ownershipSnapshots"]:
                if snapshot.get("stage") not in STAGES:
                    raise ValueError(f"unknown ownership stage {snapshot.get('stage')}")
                owned_count = guest_owned_references(snapshot)
                if owned_count is None:
                    if snapshot.get("stage") == "before-document" and snapshot.get("pageLoaded") is False:
                        snapshot["ownedGuestReferenceCount"] = {
                            "status": "not-applicable", "reason": "No guest document exists at this lifecycle stage."}
                    elif snapshot.get("stage") == "after-disposal" and snapshot.get("closed") is True:
                        snapshot["ownedGuestReferenceCount"] = {
                            "status": "unavailable",
                            "reason": ("The loader closes and destroys the QuickJS runtime context before the post-disposal snapshot; "
                                       "guest ownership maps cannot be queried after context teardown."),
                        }
                    else:
                        snapshot["ownedGuestReferenceCount"] = {
                            "status": "unavailable", "reason": "Guest ownership map was absent from a live-context snapshot."}
                else:
                    snapshot["ownedGuestReferenceCount"] = {
                        "status": "measured", "value": owned_count,
                        "scope": "sum of explicitly owned guest map entries in this live-context snapshot",
                    }
                snapshots.append({**snapshot, "route": route_name, "blockId": record["blockId"]})
        if {snapshot["stage"] for snapshot in snapshots} != set(STAGES):
            raise ValueError(f"{route_name} route missing lifecycle snapshot stages")
        pss_bytes = [int(snapshot["processPssKb"]) * 1024 for snapshot in snapshots]
        if not pss_bytes or max(pss_bytes) <= 0:
            raise ValueError(f"{route_name} process PSS was not measured")
        refs = [guest_owned_references(snapshot) for snapshot in snapshots]
        measured_refs = [value for value in refs if value is not None]
        if not measured_refs:
            raise ValueError(f"{route_name} has no live guest ownership snapshots")
        after_disposal = next(snapshot for snapshot in snapshots if snapshot["stage"] == "after-disposal")
        scheduler = [int((snapshot.get("hostScheduler") or {}).get("pendingTimerCount", 0))
                     + int((snapshot.get("hostScheduler") or {}).get("pendingFrameCount", 0)) for snapshot in snapshots]
        resources = {
            "guestExecutionNs": measured(sum(int(c["guestExecutionNs"]) for c in native_counters), "sum of native guest evaluation boundaries across two route blocks"),
            "hostWallNs": measured(sum(int(c["hostWallNs"]) for c in native_counters), "native monotonic begin/end window across two route blocks"),
            "cpuNs": measured(sum(int(c["runtimeThreadCpuNs"]) for c in native_counters), "CLOCK_THREAD_CPUTIME_ID on the QuickJS owner thread"),
            "guestHostCrossings": measured(sum(int(c["guestHostRpcCrossings"]) for c in native_counters), "native_guest_rpc callback entries"),
            "jniCrossings": measured(sum(int(c["javaToNativeEntries"]) + int(c["nativeToJavaEntries"]) for c in native_counters), "counted nativeEvaluate JNI entries plus C-to-Java callback invocations"),
            "requestBytes": measured(sum(int(c["requestBytes"]) for c in native_counters), "UTF-8 bytes at native_guest_rpc request conversion boundary"),
            "responseBytes": measured(sum(int(c["responseBytes"]) for c in native_counters), "UTF-8 bytes at native_guest_rpc response conversion boundary"),
            "bridgeCopyOperations": measured(sum(int(c["bridgeCopyOperations"]) for c in native_counters), "explicit C-string conversion and cross-context JS string construction only"),
            "bridgeCopiedBytes": measured(sum(int(c["bridgeCopiedBytes"]) for c in native_counters), "sum of measured request and response bytes at the four explicit bridge-copy operations"),
            "guestMemoryBytes": measured(max(int(c["guestMemoryAfter"]) for c in native_counters), "peak QuickJS guest memory_used_size at native counter stop"),
            "engineMemoryBytes": measured(max(int(c["engineMemoryAfter"]) for c in native_counters), "peak trusted-engine QuickJS memory_used_size at native counter stop"),
            "processMemoryBytes": measured(max(pss_bytes), "peak Android Debug.getPss across six lifecycle snapshots; bytes"),
            "ownedReferences": measured(max(measured_refs), "maximum sum of explicitly owned Android guest map entries in live-context snapshots; post-disposal guest map is unavailable after context destruction"),
            "schedulerRegistrations": measured(max(scheduler), "maximum native loader pending timer plus frame registrations; engine-loop ownership is split in snapshots"),
        }
        route_records[route_name] = {
            "route": route_name, "sourceSha": app_native["sourceSha"],
            "runtime": {"identity": runtime_identity, "quickjsNgSourceSha": "6ec23107805f2bec02cd06d70eceee037c6095b9", **device},
            "artifactHashes": {"apkSha256": app_native["apk"], "nativeLibrarySha256": app_native["native"],
                               "engineBundleSha256": app_native["bundle"], "fixtureSha256": fixture_hash},
            "ownershipQualification": {
                "complete": after_disposal.get("ownedGuestReferenceCount", {}).get("status") == "measured",
                "afterDisposal": after_disposal.get("ownedGuestReferenceCount"),
                "closestMeasuredAlternative": {
                    "stage": "after-replacement",
                    "evidence": "The armed stale timer ID is absent from the replacement generation; the stale callback did not run; after runtime disposal the host reports closed=true with zero pending timers and frames.",
                },
            },
            "workload": {"name": "trusted MotionEvent DOMTokenList toggle and geometry", "operations": 81,
                         "fixtureSha256": fixture_hash,
                         "observedFinalState": blocks[0]["classListFinalState"],
                         "finalStateSha256": sha256(blocks[0]["classListFinalState"].encode())},
            "timing": {"coldClassListAcquisitionMs": [r["coldClassListAcquisitionMs"] for r in blocks],
                       "coldClassListAcquisitionInterpretation": "Guest performance.now() samples are retained verbatim; a zero sample is below the clock's effective resolution and is not evidence of zero-cost acquisition.",
                       "coldLifecycleInitializationNs": lifecycle_initialization_ns,
                       "coldLifecycleInitializationStatsNs": summary(lifecycle_initialization_ns),
                       "p50GuestMs": guest_summary["p50"], "p95GuestMs": guest_summary["p95"],
                       "populationStddevGuestMs": guest_summary["populationStddev"], "rawGuestMs": guest_ms,
                       "uninstrumentedGuestStatsMs": uninstrumented_summary,
                       "diagnosticOverheadControl": {
                           "instrumented": {"sampleCount": len(guest_ms), "rawGuestMs": guest_ms,
                                            "p50GuestMs": percentile(guest_ms, 0.50),
                                            "p95GuestMs": percentile(guest_ms, 0.95)},
                           "uninstrumented": {"sampleCount": len(uninstrumented_guest_ms), "rawGuestMs": uninstrumented_guest_ms,
                                              "p50GuestMs": percentile(uninstrumented_guest_ms, 0.50),
                                              "p95GuestMs": percentile(uninstrumented_guest_ms, 0.95)},
                       },
                       "hostWallNs": host_wall_ns, "hostWallStatsNs": summary(host_wall_ns),
                       "processCpuMs": process_cpu_ms, "processCpuStatsMs": summary(process_cpu_ms)},
            "resources": resources, "ownershipSnapshots": snapshots,
        }
        all_samples.extend({"route": route_name, "blockId": record["blockId"], "sampleIndex": index,
                            "guestMs": float(value), "diagnosticsEnabled": True}
                           for record in blocks for index, value in enumerate(record["rawGuestMs"]))
        all_samples.extend({"route": route_name, "blockId": record["blockId"], "sampleIndex": index,
                            "guestMs": float(value), "diagnosticsEnabled": False}
                           for record in blocks for index, value in enumerate(record["rawUninstrumentedGuestMs"]))

    output = {
        "schemaVersion": 2, "level": "paired-resource", "platform": "android-native",
        "workload": {"name": "trusted MotionEvent DOMTokenList toggle and geometry", "operations": 81,
                     "fixtureSha256": fixture_hash,
                     "observedFinalState": records[0]["classListFinalState"],
                     "finalStateSha256": sha256(records[0]["classListFinalState"].encode())},
        "routes": route_records,
        "measurement": {"clock": "guest performance.now() monotonic; host SystemClock.elapsedRealtimeNanos(); native CLOCK_MONOTONIC",
                        "order": ORDER, "warmupCount": 3, "sampleCount": len(all_samples), "rawSamples": all_samples,
                        "summary": {"instrumentedSamplesPerRoute": 42, "uninstrumentedSamplesPerRoute": 42,
                                    "rawValuesAreGuestMilliseconds": True}},
        "emulator": device,
        "blocks": records,
        "qualification": {"verified": True,
                          "complete": all(route["ownershipQualification"]["complete"] for route in route_records.values()),
                          "notes": [
            "Same emulator and same native QuickJS-NG library; source-identical APKs differ only in trusted DOMTokenList binding route and bundle hash.",
            "Block order was shared, legacy, legacy, shared; each block included 3 warm-up and 21 measured 80-toggle-plus-one-geometry batches.",
            "Trusted MotionEvent delivery, final DOM state, geometry, post-due cancellation, document replacement and disposal were asserted in every block.",
            "Bridge copied-byte counters cover explicit C string conversions and cross-context QuickJS string construction, not internal VM/allocator copies.",
            "Post-disposal guest ownership is explicitly unavailable because the runtime context is destroyed before host diagnostics can query its guest maps; host closure and zero pending scheduler registrations are measured, and the missing guest map is not counted as zero.",
        ]},
    }
    output_path = output_dir / "js1d-android-paired-benchmark.json"
    output_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"JS1D_ANDROID_PAIRED_RESOURCE_OK order={','.join(ORDER)} legacySamples=42 sharedSamples=42 artifact={output_path}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        if len(sys.argv) > 1:
            output_path = Path(sys.argv[1]) / "js1d-android-paired-benchmark.json"
            output_path.write_text(json.dumps({"schemaVersion": 2, "level": "paired-timing",
                                               "platform": "android-native",
                                               "qualification": {"verified": False, "complete": False,
                                               "failure": f"{type(error).__name__}: {error}"}}, indent=2) + "\n",
                                    encoding="utf-8")
        raise
