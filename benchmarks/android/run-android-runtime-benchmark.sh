#!/usr/bin/env bash
set -euxo pipefail
workspace="$(pwd)"
output_dir="$workspace/android-source/android/runtime/build/runtime-smoke/benchmark"
mkdir -p "$output_dir"
adb install -r "$workspace/android-source/android/runtime/build/runtime-smoke/aurora-browser-smoke.apk"
adb install -r "$workspace/android-source/android/runtime/build/runtime-smoke/aurora-runtime-smoke-test.apk"
adb shell getprop ro.build.version.sdk > "$output_dir/android-api.txt"
adb shell getprop ro.product.model > "$output_dir/device-model.txt"
adb shell am start -W -n dev.aurora.browser/.MainActivity | tee "$output_dir/activity-start.log"
timeout --foreground 600s adb shell am instrument -w -r \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.RuntimeBenchmarkInstrumentation \
  2>&1 | tee "$output_dir/instrumentation.log"
grep -Eq 'AURORA_ANDROID_RUNTIME_BENCHMARK_JSON=|INSTRUMENTATION_RESULT: benchmark=' "$output_dir/instrumentation.log"
printf '%s\n' 'd1d0a2264bb9fedf81c98b17ad44050c89ba2a18' > "$output_dir/android-source.txt"
git -C "$workspace/benchmark" rev-parse HEAD > "$output_dir/benchmark-source.txt"
sha256sum "$workspace/android-source/android/runtime/build/runtime-smoke/aurora-browser-smoke.apk" \
  "$workspace/android-source/android/runtime/build/runtime-smoke/aurora-runtime-smoke-test.apk" > "$output_dir/apk-sha256.txt"
