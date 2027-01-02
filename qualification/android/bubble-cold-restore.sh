#!/usr/bin/env bash
set -euo pipefail
out="${1:?evidence directory}"
baseline="${2:?baseline APK}"
candidate="${3:?candidate APK}"
expected_candidate_version="${4:-10}"
[[ "$expected_candidate_version" =~ ^[0-9]+$ ]]
mkdir -p "$out"
pkg=dev.aurora.browser
update_dialog_counter=0
trap 'rc=$?; if [ "$rc" != 0 ]; then adb exec-out screencap -p > "$out/failure-screen.png" || true; adb logcat -d -t 250 > "$out/failure-logcat.txt" || true; fi; exit "$rc"' EXIT
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb shell wm size 320x640
adb shell wm density 160
start() {
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$pkg/.MainActivity"
  settle_startup
}
cold_restart() {
  adb shell input keyevent KEYCODE_HOME
  sleep 4
  start
}
find_node() {
  local attr="$1" value="$2"
  for i in $(seq 1 "${3:-20}"); do
    adb shell rm -f /sdcard/aurora-bubble-window.xml >/dev/null 2>&1 || true
    timeout 10s adb shell uiautomator dump /sdcard/aurora-bubble-window.xml >/dev/null 2>&1 || continue
    timeout 10s adb shell cat /sdcard/aurora-bubble-window.xml > "$out/window.xml" 2>/dev/null || continue
    if python3 -c 'import sys,re,xml.etree.ElementTree as ET; r=ET.parse(sys.argv[1]); n=next((n for n in r.iter("node") if n.attrib.get(sys.argv[2])==sys.argv[3]),None); assert n is not None; a=list(map(int,re.findall(r"[0-9]+",n.attrib["bounds"]))); assert a[2]>a[0] and a[3]>a[1]; print((a[0]+a[2])//2,(a[1]+a[3])//2)' "$out/window.xml" "$attr" "$value" 2>/dev/null; then return 0; fi
    sleep 1
  done
  echo "Missing physical node: $attr=$value" >&2; return 1
}
# Published old builds can legitimately offer the current update during a
# cold startup. The historical control must remain the old APK. Observe the
# exact app-owned dialog and physically choose "MÁS TARDE", never install.
# Wait for three consecutive actual immersive UI observations before testing.
settle_startup() {
  local ready=0
  for _ in $(seq 1 12); do
    if find_node text "Actualización disponible" 1 >/dev/null 2>&1; then
      update_dialog_counter=$((update_dialog_counter+1))
      capture "startup-update-dialog-$update_dialog_counter"
      tap_node text "MÁS TARDE" 2
      echo "STARTUP_UPDATE_DISMISSED_PHYSICALLY_WITHOUT_INSTALL"
      ready=0
    elif find_node content-desc "Open browser controls" 1 >/dev/null 2>&1; then
      ready=$((ready+1))
      if [ "$ready" -ge 3 ]; then return 0; fi
    else
      ready=0
    fi
    sleep 1
  done
  echo "Actual immersive browser startup did not stabilize" >&2
  return 1
}
tap_node() {
  local coords x y
  coords="$(find_node "$1" "$2" "${3:-20}")" || return 1
  read -r x y <<< "$coords" || return 1
  adb shell input tap "$x" "$y"
}
capture() {
  cp "$out/window.xml" "$out/$1.xml"
  adb exec-out screencap -p > "$out/$1.png"
  python3 -c 'import sys,struct,zlib; b=open(sys.argv[1],"rb").read(); assert b[:8]==bytes.fromhex("89504e470d0a1a0a") and b[12:16]==b"IHDR"; w,h=struct.unpack(">II",b[16:24]); assert w==320 and h==640 and b[-8:-4]==b"IEND"; print("PNG",w,h)' "$out/$1.png"
}
menu() {
  tap_node content-desc "Open browser controls"
  tap_node content-desc "Aurora screens"
}
dismiss_menu() {
  adb shell input keyevent KEYCODE_BACK
  if find_node content-desc "Close browser controls" 2 >/dev/null; then tap_node content-desc "Close browser controls"; fi
}
pref_enabled() {
  menu
  find_node text "Ocultar burbuja DevTools" >/dev/null
  capture "$1-preference-enabled"
  dismiss_menu
}
pref_disabled() {
  menu
  find_node text "Mostrar burbuja DevTools" >/dev/null
  capture "$1-preference-disabled"
  dismiss_menu
}
assert_absent() {
  # First prove the real browser Activity and immersive controls are visible.
  find_node content-desc "Open browser controls" >/dev/null
  if find_node content-desc "Floating Aurora DevTools" 4 >/dev/null; then
    capture "$1-unexpected-visible"
    echo 'Bubble unexpectedly visible' >&2; return 1
  fi
  find_node content-desc "Open browser controls" >/dev/null
  python3 -c 'import sys,xml.etree.ElementTree as E; nodes=list(E.parse(sys.argv[1]).iter("node")); assert any(x.attrib.get("content-desc")=="Native Android Canvas surface" for x in nodes); assert not any(x.attrib.get("content-desc")=="Floating Aurora DevTools" for x in nodes)' "$out/window.xml"
  capture "$1-absent"
}
assert_visible() {
  find_node content-desc "Open browser controls" >/dev/null
  find_node content-desc "Floating Aurora DevTools" >/dev/null
  python3 -c 'import sys,re,xml.etree.ElementTree as E; n=list(E.parse(sys.argv[1]).iter("node")); b=next(x for x in n if x.attrib.get("content-desc")=="Floating Aurora DevTools"); a=list(map(int,re.findall(r"[0-9]+",b.attrib["bounds"]))); assert a[2]-a[0]>=40 and a[3]-a[1]>=40 and b.attrib.get("clickable")=="true"; print("ACTUAL_BUBBLE_VISIBLE_BOUNDS",a)' "$out/window.xml" | tee "$out/$1-bounds.txt"
  capture "$1-visible"
}
surface_bounds() {
  python3 -c 'import sys,xml.etree.ElementTree as E; n=next(x for x in E.parse(sys.argv[1]).iter("node") if x.attrib.get("content-desc")=="Native Android Canvas surface"); print(n.attrib["bounds"])' "$out/window.xml"
}

# Before: use already published and independently integrity-verified v5,
# not a changed or intentionally broken diagnostic implementation.
timeout 60s adb install "$baseline" | tee "$out/baseline-install.txt"
start
pref_disabled baseline-default
menu
tap_node text "Mostrar burbuja DevTools"
assert_visible baseline-enabled
cold_restart
assert_absent baseline-cold-launch
pref_enabled baseline-persisted
adb shell dumpsys package "$pkg" | grep -E "versionCode=5([[:space:]]|$)" >/dev/null
echo "PUBLIC_V5_BUBBLE_COLD_DEFECT_REPRODUCED"
# Verify toggling on an already measured frame restores the control.
menu
tap_node text "Ocultar burbuja DevTools"
menu
tap_node text "Mostrar burbuja DevTools"
assert_visible baseline-toggle-recovers

# After: only replace the package on this disposable hosted AVD. The
# experimental production signer and user devices are untouched.
adb uninstall "$pkg"
timeout 60s adb install "$candidate" | tee "$out/candidate-install.txt"
start
pref_disabled candidate-default
menu
tap_node text "Mostrar burbuja DevTools"
assert_visible candidate-enabled
cold_restart
# Check immediately on immersive cold home, BEFORE opening navigation
# or settings that could accidentally request a second layout.
assert_visible candidate-cold-launch
pref_enabled candidate-persisted
assert_visible candidate-after-preference-check
before="$(surface_bounds)"
tap_node content-desc "Open browser controls"
find_node content-desc "Web address" >/dev/null
test "$(surface_bounds)" = "$before"
tap_node content-desc "Close browser controls"
assert_visible candidate-immersive
test "$(surface_bounds)" = "$before"
echo "FIXED_BUBBLE_COLD_RESTORATION_AND_IMMERSIVE_OK"

# Real physical touch opens a DevTools action menu; the regular native
# suite independently verifies actual panels, modes and inspector behavior.
tap_node content-desc "Floating Aurora DevTools"
find_node text "Abrir DevTools" >/dev/null
capture candidate-cold-bubble-action-menu
adb shell input keyevent KEYCODE_BACK
tap_node content-desc "Open browser controls"
tap_node content-desc "Open browser tabs"
tap_node content-desc "New browser tab"
assert_visible candidate-fresh-tab
test "$(surface_bounds)" = "$before"
tap_node content-desc "Open browser controls"
tap_node content-desc "Open browser tabs"
tap_node content-desc "Select browser tab 1"
assert_visible candidate-reattached-tab
test "$(surface_bounds)" = "$before"
echo "FIXED_BUBBLE_FRESH_TAB_AND_REATTACH_OK"

# Disable from real menu, prove global preference affects other tab
# and survives another cold process death without ghost hit targets.
menu
tap_node text "Ocultar burbuja DevTools"
assert_absent candidate-disabled
tap_node content-desc "Open browser controls"
tap_node content-desc "Open browser tabs"
tap_node content-desc "Select browser tab 2"
assert_absent candidate-disabled-other-tab
cold_restart
assert_absent candidate-disabled-cold-launch
pref_disabled candidate-disabled-persisted
adb shell dumpsys package "$pkg" | grep -E "versionCode=$expected_candidate_version([[:space:]]|$)" >/dev/null
echo "FIXED_BUBBLE_DISABLE_PERSISTENCE_OK"
adb uninstall "$pkg"
