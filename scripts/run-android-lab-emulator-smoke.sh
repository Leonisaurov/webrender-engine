#!/usr/bin/env bash
set -euo pipefail

output_dir="android/runtime/build/runtime-smoke"
suite="${1:-regular}"
case "$suite" in
  regular) prefix="lab" ;;
  comparison) prefix="comparison" ;;
  page-theme|devtools-chrome|context-menu|dom-inspector|page-source|favicon-root|nested-scroll-culling|ordinary-form-ownership|ordinary-preference-hit|paint-recovery-ui|finish-choice|finish-choice-scroll|focused-search-live|focused-search|focused-search-baseline|magnifier-origin|magnifier-origin-baseline|svg-image|svg-image-baseline|navigation|navigation-baseline|clip-boundary|clip-boundary-baseline|svg-arcs|hidden-input|hidden-input-baseline) prefix="$suite" ;;
  sunny) prefix="sunny" ;;
  sunny-software) prefix="sunny-software" ;;
  sunny-alt-hardware) prefix="sunny-alt-hardware" ;;
  *) echo "Unknown native lab suite: $suite" >&2; exit 2 ;;
esac
artifact_prefix="$output_dir/$prefix"
mkdir -p "$output_dir"
logcat_pid=""
watchdog_pid=""
screenshot_pid=""

cleanup() {
  status=$?
  trap - EXIT
  if [[ -n "$watchdog_pid" ]]; then kill "$watchdog_pid" 2>/dev/null || true; fi
  if [[ -n "$screenshot_pid" ]]; then kill "$screenshot_pid" 2>/dev/null || true; fi
  if [[ -n "$logcat_pid" ]]; then kill "$logcat_pid" 2>/dev/null || true; fi
  # Preserve diagnostics when a timeout/disconnect happens. A disconnected
  # emulator must never turn this test into a success.
  timeout 10s adb get-state > "${artifact_prefix}-adb-final-state.txt" 2>&1 || true
  timeout 10s adb logcat -d -t 5000 > "${artifact_prefix}-logcat-final.txt" 2>&1 || true
  timeout 10s adb shell dumpsys meminfo dev.aurora.browser > "${artifact_prefix}-meminfo-final.txt" 2>&1 || true
  timeout 10s adb exec-out screencap -p > "${artifact_prefix}-final-window.png" 2>/dev/null || true
  # Preserve valid captures from successful phases even if a later gate fails.
  if [[ "$suite" == regular || "$suite" == comparison ]]; then
    for name in main main-navigation main-tabs main-tab-favicons playground comparison comparison-pixel-diff MainActivity-docked ComparisonActivity-docked LabActivity-docked main-floating BubbleLab-floating BubbleComparison-floating console-edit console-restore; do
      target="${artifact_prefix}-dark-${name}.png"
      [[ -s "$target" ]] && continue
      if timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1; then
        python3 scripts/verify-android-theme-png.py "$target" || rm -f "$target"
      else rm -f "$target"; fi
    done
  fi
  if [[ "$suite" == focused-search-live || "$suite" == focused-search || "$suite" == focused-search-baseline ]]; then
    for name in search-unfocused search-focused-empty search-focused-typed search-focused-middle search-blurred live-search-unfocused live-search-focused; do
      target="${artifact_prefix}-${name}.png"
      [[ -s "$target" ]] && continue
      timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1 || rm -f "$target"
    done
  fi
  if [[ "$suite" == page-theme ]]; then
    for name in theme-native-override theme-comparison-override theme-lab-override; do
      target="${artifact_prefix}-${name}.png"
      [[ -s "$target" ]] && continue
      if timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1; then python3 scripts/verify-android-theme-png.py "$target" || rm -f "$target"; fi
    done
  fi
  if [[ "$suite" == devtools-chrome ]]; then
    for name in chrome-docked-pick-active chrome-docked-js chrome-docked-lua chrome-floating-pick-active chrome-floating-js chrome-floating-lua; do
      target="${artifact_prefix}-${name}.png"
      [[ -s "$target" ]] && continue
      if timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1; then python3 scripts/verify-android-theme-png.py "$target" || rm -f "$target"; fi
    done
  fi
  if [[ "$suite" == context-menu ]]; then
    for name in context-link context-selection context-password; do
      target="${artifact_prefix}-${name}.png"
      [[ -s "$target" ]] && continue
      if timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1; then
        python3 scripts/verify-android-theme-png.py "$target" || rm -f "$target"
      else rm -f "$target"; fi
    done
  fi
  if [[ "$suite" == paint-recovery-ui ]]; then
    for label in before keyboard reload after; do
      target="${artifact_prefix}-probe-$label.png"
      timeout 10s adb pull "/data/local/tmp/aurora-paint-probe-$label.png" "$target" >/dev/null 2>&1 || rm -f "$target"
    done
  fi
  if [[ "$suite" == page-source ]]; then
    for name in source-original source-find; do
      timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png" >/dev/null 2>&1 || true
    done
  fi
  if [[ "$suite" == dom-inspector ]]; then
    for name in devtools-dom-before devtools-dom-edited devtools-dom-pixel-edited devtools-dom-pixel-restored devtools-dom-stale-refused devtools-dom-close-failure devtools-dom-menu-failure devtools-dom-inline-style-edited devtools-dom-inline-style-restored devtools-dom-long-markup devtools-dom-node-context devtools-dom-long-markup-failure; do
      target="${artifact_prefix}-${name}.png"
      [[ -s "$target" ]] && continue
      timeout 10s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target" >/dev/null 2>&1 || rm -f "$target"
    done
  fi
  [[ -s "${artifact_prefix}-final-window.png" ]] || rm -f "${artifact_prefix}-final-window.png"
  find "$output_dir" -maxdepth 1 -name "${prefix}-popup-*.png" -size 0 -delete
  { date -u; free -m; ps -eo pid,pcpu,stat,rss,comm | grep -E 'qemu-system|emulator|adb' || true; } \
    > "${artifact_prefix}-host-final.txt"
  printf 'Native lab script exit status=%d\n' "$status"
  exit "$status"
}
trap cleanup EXIT

echo "Aurora native lab ($suite): verifying stable cold emulator"
deadline=$((SECONDS+90))
stable=0
while (( SECONDS < deadline )); do
  if timeout 5s adb get-state | grep -Fxq device &&
     timeout 5s adb shell getprop sys.boot_completed | tr -d '\r' | grep -Fxq 1 &&
     timeout 5s adb shell service check activity | grep -Fq found &&
     timeout 5s adb shell cmd package path android | grep -Fq package:; then
    stable=$((stable+1))
    if (( stable >= 3 )); then break; fi
  else
    stable=0
  fi
  sleep 2
done
if (( stable < 3 )); then echo "Emulator did not reach stable Activity/Package readiness" >&2; exit 1; fi
timeout 5s adb shell input keyevent KEYCODE_WAKEUP || true
timeout 5s adb shell wm dismiss-keyguard || true
{ date -u; timeout 5s adb shell getprop sys.boot_completed; timeout 5s adb shell wm size; timeout 5s adb shell wm density; } \
  > "${artifact_prefix}-boot-ready.txt"
sleep 2
# Stream logs concurrently, rather than assuming adb will still be connected
# after an emulator crash. Restrict tags and cap file size to 64 MiB.
(
  ulimit -f 65536
  exec timeout --foreground 360s adb logcat -v threadtime -b main -b system -b crash \
    AuroraComparison:V AuroraLabSmoke:V AuroraLab:V AuroraPreview:V AuroraBrowser:V AndroidRuntime:V ActivityManager:I ActivityTaskManager:I \
    lowmemorykiller:V SurfaceFlinger:W HWUI:W OpenGLRenderer:W EGL_emulation:W Vulkan:W libc:F DEBUG:V '*:S'
) > "${artifact_prefix}-logcat-live.txt" 2>&1 &
logcat_pid=$!
(
  for attempt in $(seq 1 30); do
    date -u
    timeout 5s adb get-state 2>&1 || true
    timeout 5s adb shell dumpsys meminfo dev.aurora.browser 2>&1 || true
    free -m
    ps -eo pid,pcpu,stat,rss,comm | grep -E 'qemu-system|emulator|adb' || true
    sleep 10
  done
) > "${artifact_prefix}-watchdog.txt" 2>&1 &
watchdog_pid=$!

echo "Aurora native lab: installing exact built APKs"
timeout 60s adb install -r "$output_dir/aurora-browser-smoke.apk"
timeout 60s adb install -r "$output_dir/aurora-runtime-smoke-test.apk"
timeout 15s adb shell pm list instrumentation > "${artifact_prefix}-instrumentation-components.txt"
grep -Eq '^instrumentation:com\.aurora\.runtime\.smoketest/(com\.aurora\.runtime\.smoketest)?\.AuroraLabInstrumentation \(target=dev\.aurora\.browser\)$' \
  "${artifact_prefix}-instrumentation-components.txt"
echo "Aurora native lab: invoking native entry-point instrumentation"
# Capture the real popup and failure screen while it still exists. The test
# emits a phase marker and briefly pauses; no global accessibility service is
# needed for screenshots and cleanup cannot race away the popup.
: > "${artifact_prefix}-instrumentation.log"
(
  for attempt in $(seq 1 500); do
    for activity in DevTools LabActivity ComparisonActivity BubbleMain BubbleLab BubbleComparison; do
      for phase in popup-ready failure; do
        image="${artifact_prefix}-popup-${activity}-${phase}.png"
        if [[ ! -e "$image" ]] && grep -Fq "AURORA_ANDROID_LAB_PHASE overflow-${phase}:dev.aurora.browser.${activity}" \
          "${artifact_prefix}-instrumentation.log" "${artifact_prefix}-logcat-live.txt"; then
          timeout 4s adb exec-out screencap -p > "$image" 2>/dev/null || true
        fi
      done
    done
    if [[ "$suite" == regular || "$suite" == comparison ]]; then
      image="${artifact_prefix}-comparison-scroll-failure.png"
      if [[ ! -e "$image" ]] && grep -Fq "AURORA_ANDROID_LAB_PHASE comparison-scroll-failure:" \
        "${artifact_prefix}-instrumentation.log" "${artifact_prefix}-logcat-live.txt"; then
        timeout 4s adb exec-out screencap -p > "$image" 2>/dev/null || true
      fi
    fi
    if [[ "$suite" == dom-inspector ]]; then
      for name in devtools-dom-before devtools-dom-edited devtools-dom-pixel-edited devtools-dom-pixel-restored devtools-dom-stale-refused devtools-dom-close-failure devtools-dom-menu-failure devtools-dom-inline-style-edited devtools-dom-inline-style-restored devtools-dom-long-markup devtools-dom-node-context devtools-dom-long-markup-failure; do
        image="${artifact_prefix}-${name}.png"
        if [[ ! -s "$image" ]] && grep -Fq "AURORA_ANDROID_LAB_PHASE DOM_INSPECTOR_SCREEN $name" "${artifact_prefix}-instrumentation.log" "${artifact_prefix}-logcat-live.txt"; then
          timeout 4s adb exec-out screencap -p > "$image" 2>/dev/null || rm -f "$image"
        fi
      done
    fi
    if [[ "$suite" == sunny || "$suite" == sunny-software || "$suite" == sunny-alt-hardware ]]; then
      for phase in sunny-title-ready sunny-playing sunny-failed; do
        image="${artifact_prefix}-${phase}.png"
        if [[ ! -e "$image" ]] && grep -Fq "AURORA_ANDROID_LAB_PHASE $phase" "${artifact_prefix}-instrumentation.log" "${artifact_prefix}-logcat-live.txt"; then
          timeout 4s adb exec-out screencap -p > "$image" 2>/dev/null || true
        fi
      done
    fi
    sleep 0.5
  done
) &
screenshot_pid=$!
timeout --foreground 300s adb shell am instrument -w -r -e suite "$suite" \
  com.aurora.runtime.smoketest/com.aurora.runtime.smoketest.AuroraLabInstrumentation \
  2>&1 | tee "${artifact_prefix}-instrumentation.log"
# Require the final native result code and every independent behavioral marker;
# partial phase status or a killed emulator is never sufficient.
grep -Fxq 'INSTRUMENTATION_CODE: -1' "${artifact_prefix}-instrumentation.log"
if [[ "$suite" == regular || "$suite" == comparison ]]; then
  for name in main main-navigation main-tabs main-tab-favicons playground comparison comparison-pixel-diff MainActivity-docked ComparisonActivity-docked LabActivity-docked main-floating BubbleLab-floating BubbleComparison-floating console-edit console-restore; do
    target="${artifact_prefix}-dark-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
    timeout 10s adb shell rm "/data/local/tmp/aurora-dark-${name}.png"
  done
fi
if [[ "$suite" == page-theme ]]; then
  for marker in AURORA_NATIVE_PAGE_THEME_OK AURORA_NATIVE_PAGE_THEME_LIVE_OK AURORA_NATIVE_PAGE_THEME_COMPARISON_AND_RESUME_OK AURORA_NATIVE_PAGE_THEME_LUA_LAB_OK; do grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"; done
  for name in theme-native-override theme-comparison-override theme-lab-override; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == devtools-chrome ]]; then
  grep -Fq AURORA_NATIVE_DEVTOOLS_CHROME_OK "${artifact_prefix}-instrumentation.log"
  for name in chrome-docked-pick-active chrome-docked-js chrome-docked-lua chrome-floating-pick-active chrome-floating-js chrome-floating-lua; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == context-menu ]]; then
  grep -Fq AURORA_NATIVE_CONTEXT_MENU_OK "${artifact_prefix}-instrumentation.log"
  for name in context-link context-selection context-password; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == page-source ]]; then
  grep -Fq AURORA_ANDROID_PAGE_SOURCE_OK "${artifact_prefix}-instrumentation.log"
  for name in source-original source-find; do
    [[ -s "${artifact_prefix}-${name}.png" ]] || timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == dom-inspector ]]; then
  grep -Fq AURORA_ANDROID_NATIVE_DOM_EDIT_OK "${artifact_prefix}-instrumentation.log"
  for name in devtools-dom-before devtools-dom-edited devtools-dom-pixel-edited devtools-dom-pixel-restored devtools-dom-stale-refused devtools-dom-inline-style-edited devtools-dom-inline-style-restored devtools-dom-long-markup devtools-dom-node-context; do
    [[ -s "${artifact_prefix}-${name}.png" ]] || timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == focused-search-live ]]; then
  grep -Fq AURORA_FOCUSED_SEARCH_LIVE_OK "${artifact_prefix}-instrumentation.log"
  for name in live-search-unfocused live-search-focused; do
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == focused-search || "$suite" == focused-search-baseline ]]; then
  names="search-unfocused search-focused-empty search-focused-typed search-blurred"
  if [[ "$suite" == focused-search ]]; then marker=AURORA_FOCUSED_SEARCH_FIXED; names="$names search-focused-middle"; else marker=AURORA_FOCUSED_SEARCH_BASELINE_REPRODUCED; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  for name in $names; do
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == magnifier-origin || "$suite" == magnifier-origin-baseline ]]; then
  if [[ "$suite" == magnifier-origin ]]; then marker=AURORA_NATIVE_MAGNIFIER_ORIGIN_FIXED_OK; names="magnifier-origin-fixed magnifier-origin-click-result magnifier-origin-enter-result"; else marker=AURORA_NATIVE_MAGNIFIER_ORIGIN_BASELINE_MISSING; names="magnifier-origin-baseline"; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  for name in $names; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == svg-image || "$suite" == svg-image-baseline ]]; then
  if [[ "$suite" == svg-image ]]; then marker=AURORA_NATIVE_SVG_IMAGE_FIXED_OK; names="svg-image-fixed svg-image-rejected"; else marker=AURORA_NATIVE_SVG_IMAGE_BASELINE_EXACT_RASTER_SVG_FAILURE; names="svg-image-baseline"; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  for name in $names; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == hidden-input || "$suite" == hidden-input-baseline ]]; then
  if [[ "$suite" == hidden-input ]]; then marker=AURORA_NATIVE_HIDDEN_INPUT_FIXED_OK; name=hidden-input-fixed; else marker=AURORA_NATIVE_HIDDEN_INPUT_BASELINE_OK; name=hidden-input-baseline; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  target="${artifact_prefix}-native.png"
  timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
  python3 scripts/verify-android-theme-png.py "$target"
elif [[ "$suite" == svg-arcs ]]; then
  grep -Fq AURORA_ANDROID_NATIVE_SIGNED_ARCS_OK "${artifact_prefix}-instrumentation.log"
  for name in flags-native flags-reference opacity-native opacity-reference; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-ddg-arc-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == clip-boundary || "$suite" == clip-boundary-baseline ]]; then
  if [[ "$suite" == clip-boundary ]]; then marker=AURORA_NATIVE_CLIP_BOUNDARY_FIXED_OK; name=clip-boundary-fixed; else marker=AURORA_NATIVE_CLIP_BOUNDARY_BASELINE_EXACT_PATH_COORDINATE_FAILURE; name=clip-boundary-baseline; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  target="${artifact_prefix}-native.png"
  timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "$target"
  python3 scripts/verify-android-theme-png.py "$target"
elif [[ "$suite" == paint-recovery-ui ]]; then
  grep -Fq AURORA_NATIVE_PAINT_RECOVERY_UI_OK "${artifact_prefix}-instrumentation.log"
  for name in before keyboard after; do
    target="${artifact_prefix}-$name.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-paint-recovery-$name.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == favicon-root ]]; then
  grep -Fq AURORA_ANDROID_ROOT_FAVICON_OK "${artifact_prefix}-instrumentation.log"
  for name in favicon-root-only favicon-root-missing; do
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == nested-scroll-culling ]]; then
  grep -Fq AURORA_ANDROID_NATIVE_NESTED_SCROLL_CULLING_OK "${artifact_prefix}-instrumentation.log"
  for name in nested-scroll-title-visible nested-scroll-title-clipped; do
    timeout 15s adb pull "/data/local/tmp/aurora-dark-${name}.png" "${artifact_prefix}-${name}.png"
  done
elif [[ "$suite" == ordinary-preference-hit ]]; then
  grep -Fq NATIVE_ORDINARY_PREFERENCE_HIT_OK "${artifact_prefix}-instrumentation.log"
  target="${artifact_prefix}-selected.png"
  timeout 15s adb pull /data/local/tmp/aurora-dark-ordinary-preferences-selected.png "$target"
  python3 scripts/verify-android-theme-png.py "$target"
elif [[ "$suite" == ordinary-form-ownership ]]; then
  grep -Fq NATIVE_ORDINARY_FORM_OWNERSHIP_OK "${artifact_prefix}-instrumentation.log"
elif [[ "$suite" == finish-choice || "$suite" == finish-choice-scroll ]]; then
  grep -Fq NATIVE_FINISH_CHOICE_OK "${artifact_prefix}-instrumentation.log"
  target="${artifact_prefix}-selected.png"
  timeout 15s adb pull "/data/local/tmp/aurora-dark-finish-options-selected.png" "$target"
  python3 scripts/verify-android-theme-png.py "$target"
elif [[ "$suite" == navigation || "$suite" == navigation-baseline ]]; then
  if [[ "$suite" == navigation ]]; then marker=AURORA_ANDROID_NAVIGATION_FIXED_OK; names="home results next 403 429"; else marker=AURORA_ANDROID_NAVIGATION_BASELINE_OK; names="home 403 429"; fi
  grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  for name in $names; do
    target="${artifact_prefix}-${name}.png"
    timeout 15s adb pull "/data/local/tmp/aurora-dark-navigation-${name}.png" "$target"
    python3 scripts/verify-android-theme-png.py "$target"
  done
elif [[ "$suite" == sunny ]]; then
  grep -Fq AURORA_ANDROID_SUNNY_HARDWARE_LAYER "${artifact_prefix}-instrumentation.log"
  grep -Fq AURORA_ANDROID_SUNNY_CLUCK_OK "${artifact_prefix}-instrumentation.log"
elif [[ "$suite" == sunny-alt-hardware ]]; then
  grep -Fq AURORA_ANDROID_SUNNY_ALT_HARDWARE_LAYER "${artifact_prefix}-instrumentation.log"
  grep -Fq AURORA_ANDROID_SUNNY_ALT_HARDWARE_OK "${artifact_prefix}-instrumentation.log"
  echo "Alternate emulator hardware Canvas passed; this does not pardon the primary hardware failure."
elif [[ "$suite" == sunny-software ]]; then
  grep -Fq AURORA_ANDROID_SUNNY_SOFTWARE_LAYER "${artifact_prefix}-instrumentation.log"
  grep -Fq AURORA_ANDROID_SUNNY_SOFTWARE_OK "${artifact_prefix}-instrumentation.log"
  echo "Software Canvas diagnostic passed; this does not qualify production hardware Canvas."
else
  for marker in AURORA_ANDROID_BUILTIN_RUNE_TOUCH_OK AURORA_ANDROID_LAB_LUA_OK AURORA_ANDROID_COMPARISON_OK AURORA_ANDROID_COMPARISON_MODES_OK AURORA_ANDROID_COMPARISON_SCROLL_SYNC_OK AURORA_ANDROID_DIAGNOSTIC_DETAILS_OK AURORA_ANDROID_DEVTOOLS_OK AURORA_ANDROID_DEVTOOLS_BUBBLE_OK; do
    grep -Fq "$marker" "${artifact_prefix}-instrumentation.log"
  done
  if [[ "$suite" == comparison ]]; then
    grep -Fq AURORA_ANDROID_COMPARISON_ISOLATION_OK "${artifact_prefix}-instrumentation.log"
    if grep -Fq AURORA_ANDROID_CATALOG_RENDER_OK "${artifact_prefix}-instrumentation.log"; then
      echo "Isolated suite incorrectly claimed full catalog qualification" >&2; exit 1
    fi
    echo "Independent hardware Canvas comparison/diagnostics passed; regular hardware catalog remains separately required."
  else
    grep -Fq AURORA_ANDROID_CATALOG_RENDER_OK "${artifact_prefix}-instrumentation.log"
    grep -Fq AURORA_ANDROID_HORIZONTES_CATALOG_OK "${artifact_prefix}-instrumentation.log"
    grep -Fq AURORA_ANDROID_NATIVE_LUA_CANVAS_OK "${artifact_prefix}-instrumentation.log"
    grep -Fq AURORA_ANDROID_HORIZONTES_ORIGINAL_OK "${artifact_prefix}-instrumentation.log"
    grep -Fq AURORA_ANDROID_LAB_INSTRUMENTATION_OK "${artifact_prefix}-instrumentation.log"
  fi
fi
echo "Aurora native lab ($suite): all entry-point evidence confirmed"
