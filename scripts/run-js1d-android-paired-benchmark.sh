#!/usr/bin/env bash
set -euo pipefail

output_dir="${1:-android/runtime/build/runtime-smoke}"
shared_apk="$output_dir/aurora-browser-shared.apk"
legacy_apk="$output_dir/aurora-browser-legacy.apk"
test_apk="$output_dir/aurora-runtime-smoke-test.apk"
for file in "$shared_apk" "$legacy_apk" "$test_apk"; do
  [[ -s "$file" ]] || { echo "Missing paired qualification APK: $file" >&2; exit 1; }
done

routes=(shared legacy legacy shared)
block_failures=0
for index in "${!routes[@]}"; do
  block=$((index + 1))
  route="${routes[$index]}"
  apk="$shared_apk"
  if [[ "$route" == legacy ]]; then apk="$legacy_apk"; fi
  timeout 90s adb install -r "$apk" > "$output_dir/js1d-install-$block.log"
  timeout 30s adb shell pm clear dev.aurora.browser >> "$output_dir/js1d-install-$block.log"
  timeout 30s adb shell am force-stop dev.aurora.browser
  log="$output_dir/js1d-pair-$block.log"
  set +e
  timeout --foreground 90s adb shell am instrument -w -r \
    -e js1dBenchmarkOnly true -e js1dRoute "$route" -e js1dBlock "block-$block" \
    com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.QuickJsInstrumentation \
    2>&1 | tee "$log"
  run_status=${PIPESTATUS[0]}
  set -e
  if [[ "$run_status" -ne 0 ]] || ! grep -Fq 'INSTRUMENTATION_STATUS: js1dPairedNative=' "$log"; then
    echo "Native paired block $block ($route) failed with status $run_status" >&2
    block_failures=$((block_failures + 1))
  fi
done

set +e
python3 scripts/collect-js1d-android-paired-benchmark.py "$output_dir" \
  http://127.0.0.1:4174/js1d-dom-token-list.html
collector_status=$?
if [[ "$collector_status" -eq 0 ]]; then
  node scripts/validate-js1d-benchmark.mjs "$output_dir/js1d-android-paired-benchmark.json"
  validator_status=$?
else
  validator_status=1
fi
set -e
if [[ "$block_failures" -ne 0 || "$collector_status" -ne 0 || "$validator_status" -ne 0 ]]; then
  echo "Native paired qualification incomplete: failedBlocks=$block_failures collector=$collector_status validator=$validator_status" >&2
  exit 1
fi
