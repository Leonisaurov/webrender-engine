#!/usr/bin/env bash
set -euo pipefail
out="${1:?evidence directory}"
v4="${2:?previous APK}"
v5="${3:?candidate APK}"
mkdir -p "$out"
pkg=dev.aurora.browser

start_browser() {
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$pkg/.MainActivity"
}
find_node() {
  local attr="$1" value="$2"
  for i in $(seq 1 "${3:-20}"); do
    adb shell rm -f /sdcard/aurora-v5-window.xml >/dev/null 2>&1 || true
    timeout 10s adb shell uiautomator dump /sdcard/aurora-v5-window.xml >/dev/null 2>&1 || continue
    timeout 10s adb shell cat /sdcard/aurora-v5-window.xml > "$out/window.xml" 2>/dev/null || continue
    if python3 -c 'import sys,re,xml.etree.ElementTree as ET; r=ET.parse(sys.argv[1]); n=next((n for n in r.iter("node") if n.attrib.get(sys.argv[2])==sys.argv[3]),None); assert n is not None; a=list(map(int,re.findall(r"[0-9]+",n.attrib["bounds"]))); assert a[2]>a[0] and a[3]>a[1]; print((a[0]+a[2])//2,(a[1]+a[3])//2)' "$out/window.xml" "$attr" "$value" 2>/dev/null; then return 0; fi
    sleep 1
  done
  echo "Missing physical UI node: $attr=$value" >&2; return 1
}
tap_node() {
  local coordinates x y
  coordinates="$(find_node "$1" "$2" "${3:-20}")"
  read -r x y <<< "$coordinates"
  adb shell input tap "$x" "$y"
}
version() { adb shell dumpsys package "$pkg" | tr -d '\r' | grep -E "versionCode=$1( |$)" >/dev/null; }
first_install_time() {
  adb shell dumpsys package "$pkg" | tr -d '\r' | sed -n 's/^ *firstInstallTime=//p' | head -n1
}
capture() {
  adb exec-out screencap -p > "$out/$1.png"
  python3 qualification/android/png-pixel-proof.py "$out/$1.png" >/dev/null
}
menu() {
  tap_node content-desc "Open browser controls"
  tap_node content-desc "Aurora screens"
}
# Only a cold isolated emulator. This check must not reach a physical device.
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb shell wm size 320x640
adb shell wm density 160
timeout 60s adb install "$v4" | tee "$out/v4-install.txt"
version 4
v4First="$(first_install_time)"; test -n "$v4First"
start_browser
menu
tap_node text "Mostrar burbuja DevTools"
find_node content-desc "Floating Aurora DevTools" >/dev/null
start_browser
find_node content-desc "Floating Aurora DevTools" >/dev/null
cp "$out/window.xml" "$out/v4-persisted-marker.xml"; capture v4-persisted-marker
printf '%s\n' "$v4First" > "$out/first-install-v4.txt"

# Same package + same stable cert: no uninstall, clearing data, or bypass flags.
timeout 60s adb install -r "$v5" | tee "$out/v5-update.txt"
version 5
v5First="$(first_install_time)"; test "$v5First" = "$v4First"
printf '%s\n' "$v5First" > "$out/first-install-v5.txt"
start_browser
find_node content-desc "Floating Aurora DevTools" >/dev/null
cp "$out/window.xml" "$out/v5-retained-marker.xml"; capture v5-retained-marker
echo "SIGNED_V4_TO_V5_IN_PLACE_STATE_RETAINED"

if timeout 60s adb install -r "$v4" > "$out/v5-rejected-downgrade.txt" 2>&1; then
  echo 'Unexpectedly accepted same-signer downgrade' >&2; exit 1
fi
grep -Fq INSTALL_FAILED_VERSION_DOWNGRADE "$out/v5-rejected-downgrade.txt"
version 5
test "$(first_install_time)" = "$v4First"
start_browser
find_node content-desc "Floating Aurora DevTools" >/dev/null
capture v5-retained-after-downgrade
echo "SIGNED_V5_REJECTS_SAME_SIGNER_DOWNGRADE"

# Hide the proven retained preference for the independent native UI checks.
menu
tap_node text "Ocultar burbuja DevTools"
tap_node content-desc "Open browser controls"
find_node content-desc "Web address" >/dev/null
capture v5-navigation
tap_node content-desc "Open browser tabs"
find_node content-desc "Select browser tab 1" >/dev/null
tap_node content-desc "New browser tab"
tap_node content-desc "Open browser controls"
tap_node content-desc "Open browser tabs"
find_node content-desc "Select browser tab 2" >/dev/null
find_node content-desc "Select browser tab 1" >/dev/null
python3 -c 'import sys,xml.etree.ElementTree as E; n=list(E.parse(sys.argv[1]).iter("node")); a=next(x for x in n if x.attrib.get("content-desc")=="Select browser tab 1"); b=next(x for x in n if x.attrib.get("content-desc")=="Select browser tab 2"); assert a.attrib.get("text","").endswith(" · 1") and b.attrib.get("text","").endswith(" · 2"); print(a.attrib["text"], b.attrib["text"])' "$out/window.xml" | tee "$out/v5-tab-titles.txt"
cp "$out/window.xml" "$out/v5-tabs.xml"; capture v5-tabs
tap_node content-desc "Select browser tab 1"
echo "SIGNED_V5_ZEN_TABS_OK"

# Load native sample at settled, expanded viewport. This intentionally avoids
# the known asynchronously stale editor-collapse/initial-load test ordering.
menu
tap_node text "Lua Playground"
tap_node content-desc "Expand preview"
find_node content-desc "Show editor" >/dev/null
tap_node content-desc "Lua examples"
if ! tap_node text "Horizontes · Canvas 2D" 3; then
  adb shell input swipe 160 500 160 270 300
  tap_node text "Horizontes · Canvas 2D"
fi
wait_palette() {
  local rgb="$1" name="$2" coordinates
  for i in $(seq 1 50); do
    adb exec-out screencap -p > "$out/$name.png"
    if coordinates="$(python3 qualification/android/png-pixel-proof.py "$out/$name.png" "$rgb" 2>>"$out/palette-retries.txt")"; then
      printf '%s\n' "$coordinates" > "$out/$name-hit.txt"
      printf '%s\n' "$coordinates"
      return 0
    fi
    sleep 1
  done
  echo "Actual native Horizontes palette $rgb not visible" >&2; return 1
}
read -r x y count <<< "$(wait_palette f2a77d v5-horizontes-amanecer)"
adb shell input tap "$x" "$y"
read -r x y count <<< "$(wait_palette 8cc7e8 v5-horizontes-montana)"
adb shell input tap "$x" "$y"
read -r x y count <<< "$(wait_palette 202d57 v5-horizontes-medianoche)"
adb shell input tap "$x" "$y"
wait_palette f2a77d v5-horizontes-amanecer-restored >/dev/null
echo "SIGNED_V5_NATIVE_HORIZONTES_PHYSICAL_PALETTES_OK"
version 5
