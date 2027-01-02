#!/usr/bin/env bash
set -euo pipefail
out="${1:?evidence directory}"
previous_apk="${2:?previous APK}"
signed_apk="${3:?candidate APK}"
previous_code="${4:?previous versionCode}"
current_code="${5:?current versionCode}"
[[ "$previous_code" =~ ^[1-9][0-9]{0,8}$ && "$current_code" =~ ^[1-9][0-9]{0,8}$ ]]
(( previous_code >= 4 && current_code == previous_code + 1 ))
mkdir -p "$out"
trap 'rc=$?; if [ "$rc" != 0 ]; then adb exec-out screencap -p > "$out/failure-screen.png" || true; adb logcat -d -t 250 > "$out/failure-logcat.txt" || true; fi; exit "$rc"' EXIT
pkg=dev.aurora.browser
update_dialog_counter=0

start_browser() {
  adb shell am force-stop "$pkg"
  adb shell am start -W -n "$pkg/.MainActivity"
  settle_startup
}
find_node() {
  local attr="$1" value="$2"
  for i in $(seq 1 "${3:-20}"); do
    adb shell rm -f /sdcard/aurora-v${current_code}-window.xml >/dev/null 2>&1 || true
    timeout 10s adb shell uiautomator dump /sdcard/aurora-v${current_code}-window.xml >/dev/null 2>&1 || continue
    timeout 10s adb shell cat /sdcard/aurora-v${current_code}-window.xml > "$out/window.xml" 2>/dev/null || continue
    if python3 -c 'import sys,re,xml.etree.ElementTree as ET; r=ET.parse(sys.argv[1]); n=next((n for n in r.iter("node") if n.attrib.get(sys.argv[2])==sys.argv[3]),None); assert n is not None; a=list(map(int,re.findall(r"[0-9]+",n.attrib["bounds"]))); assert a[2]>a[0] and a[3]>a[1]; print((a[0]+a[2])//2,(a[1]+a[3])//2)' "$out/window.xml" "$attr" "$value" 2>/dev/null; then return 0; fi
    sleep 1
  done
  echo "Missing physical UI node: $attr=$value" >&2; return 1
}
settle_startup() {
  local ready=0
  for _ in $(seq 1 12); do
    if find_node text "Actualización disponible" 1 >/dev/null 2>&1; then
      update_dialog_counter=$((update_dialog_counter+1))
      cp "$out/window.xml" "$out/startup-update-dialog-$update_dialog_counter.xml"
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
  local coordinates x y
  coordinates="$(find_node "$1" "$2" "${3:-20}")" || return 1
  read -r x y <<< "$coordinates" || return 1
  adb shell input tap "$x" "$y"
}
version() { adb shell dumpsys package "$pkg" | tr -d '\r' | grep -E "versionCode=$1( |$)" >/dev/null; }
first_install_time() {
  adb shell dumpsys package "$pkg" | tr -d '\r' | sed -n 's/^ *firstInstallTime=//p' | head -n1
}
capture() {
  adb exec-out screencap -p > "$out/$1.png"
  python3 qualification/release/migration-png-pixel-proof.py "$out/$1.png" >/dev/null
}
menu() {
  if ! find_node content-desc "Close browser controls" 2 >/dev/null; then
    tap_node content-desc "Open browser controls" || return 1
  fi
  tap_node content-desc "Aurora screens"
}
dismiss_browser_menu() {
  adb shell input keyevent KEYCODE_BACK
  if find_node content-desc "Close browser controls" 2 >/dev/null; then
    tap_node content-desc "Close browser controls"
  fi
}
assert_visible_bubble() {
  find_node content-desc "Open browser controls" >/dev/null
  find_node content-desc "Floating Aurora DevTools" >/dev/null
  python3 -c 'import sys,re,xml.etree.ElementTree as E; n=next(x for x in E.parse(sys.argv[1]).iter("node") if x.attrib.get("content-desc")=="Floating Aurora DevTools"); a=list(map(int,re.findall(r"[0-9]+",n.attrib["bounds"]))); assert a[2]-a[0]>=40 and a[3]-a[1]>=40 and n.attrib.get("clickable")=="true"; print("ACTUAL_BUBBLE_VISIBLE_BOUNDS",a)' "$out/window.xml"
}
verify_enabled_preference() {
  local name="$1"
  menu || return 2
  if ! find_node text "Ocultar burbuja DevTools" 4 >/dev/null; then
    # A disabled preference is a real failure; never silently repair it.
    find_node text "Mostrar burbuja DevTools" >/dev/null || return 2
    cp "$out/window.xml" "$out/$name-disabled-preference.xml" || return 2
    capture "$name-disabled-preference" || return 2
    dismiss_browser_menu || return 2
    return 1
  fi
  cp "$out/window.xml" "$out/$name-preference.xml" || return 2
  capture "$name-preference" || return 2
  dismiss_browser_menu || return 2
  echo "ACTUAL_ENABLED_PREFERENCE_VISIBLE $name"
}
graceful_background() {
  adb shell input keyevent KEYCODE_HOME
  sleep 4
}
# Only a cold isolated emulator. This check must not reach a physical device.
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1
adb shell wm size 320x640
adb shell wm density 160
timeout 60s adb install "$previous_apk" | tee "$out/v${previous_code}-install.txt"
version "$previous_code"
previousFirst="$(first_install_time)"; test -n "$previousFirst"
start_browser
menu
tap_node text "Mostrar burbuja DevTools"
find_node content-desc "Floating Aurora DevTools" >/dev/null
cp "$out/window.xml" "$out/v${previous_code}-enabled-before-restart.xml"; capture v${previous_code}-enabled-before-restart
# Verify the actual persisted preference, after Android's graceful onPause/onStop
# and a bounded wait for SharedPreferences.apply before killing the process.
sleep 2
graceful_background
start_browser
# Prior v${previous_code} already fixes cold restoration; require actual persisted preference
# and physically visible/clickable bubble BEFORE any navigation/menu interaction.
assert_visible_bubble | tee "$out/v${previous_code}-persisted-bubble-bounds.txt"
cp "$out/window.xml" "$out/v${previous_code}-persisted-marker.xml"; capture v${previous_code}-persisted-marker
verify_enabled_preference v${previous_code}-persisted
graceful_background
printf '%s\n' "$previousFirst" > "$out/first-install-v${previous_code}.txt"

# Same package + same stable cert: no uninstall, clearing data, or bypass flags.
timeout 60s adb install -r "$signed_apk" | tee "$out/v${current_code}-update.txt"
version "$current_code"
currentFirst="$(first_install_time)"; test "$currentFirst" = "$previousFirst"
printf '%s\n' "$currentFirst" > "$out/first-install-v${current_code}.txt"
start_browser
# Check immediate cold-launch restoration BEFORE opening chrome or
# interacting with the menu: no toggle or relayout may repair the test.
assert_visible_bubble | tee "$out/v${current_code}-cold-restored-bubble-bounds.txt"
cp "$out/window.xml" "$out/v${current_code}-cold-restored-bubble.xml"; capture v${current_code}-cold-restored-bubble
tap_node content-desc "Floating Aurora DevTools"
find_node text "Abrir DevTools" >/dev/null
cp "$out/window.xml" "$out/v${current_code}-cold-bubble-action.xml"; capture v${current_code}-cold-bubble-action
adb shell input keyevent KEYCODE_BACK
verify_enabled_preference v${current_code}-retained
echo "SIGNED_V${previous_code}_TO_V${current_code}_IN_PLACE_STATE_RETAINED"

if timeout 60s adb install -r "$previous_apk" > "$out/v${current_code}-rejected-downgrade.txt" 2>&1; then
  echo 'Unexpectedly accepted same-signer downgrade' >&2; exit 1
fi
grep -Fq INSTALL_FAILED_VERSION_DOWNGRADE "$out/v${current_code}-rejected-downgrade.txt"
version "$current_code"
test "$(first_install_time)" = "$previousFirst"
start_browser
assert_visible_bubble | tee "$out/v${current_code}-retained-after-downgrade-bounds.txt"
verify_enabled_preference v${current_code}-retained-after-downgrade
capture v${current_code}-retained-after-downgrade
echo "SIGNED_V${current_code}_REJECTS_SAME_SIGNER_DOWNGRADE"
echo "SIGNED_V${current_code}_COLD_BUBBLE_RESTORATION_OK"

# Hide the proven retained preference for the independent native UI checks.
menu
tap_node text "Ocultar burbuja DevTools"
tap_node content-desc "Open browser controls"
find_node content-desc "Web address" >/dev/null
capture v${current_code}-navigation
python3 qualification/release/migration-png-pixel-proof.py "$out/v${current_code}-navigation.png" 121215 | tee "$out/v${current_code}-dark-chrome-pixels.txt"
echo "SIGNED_V${current_code}_DARK_CHROME_OK"
tap_node content-desc "Open browser tabs"
find_node content-desc "Select browser tab 1" >/dev/null
tap_node content-desc "New browser tab"
tap_node content-desc "Open browser controls"
tap_node content-desc "Open browser tabs"
find_node content-desc "Select browser tab 2" >/dev/null
find_node content-desc "Select browser tab 1" >/dev/null
python3 -c 'import sys,xml.etree.ElementTree as E; n=list(E.parse(sys.argv[1]).iter("node")); a=next(x for x in n if x.attrib.get("content-desc")=="Select browser tab 1"); b=next(x for x in n if x.attrib.get("content-desc")=="Select browser tab 2"); assert a.attrib.get("text","").endswith(" · 1") and b.attrib.get("text","").endswith(" · 2"); print(a.attrib["text"], b.attrib["text"])' "$out/window.xml" | tee "$out/v${current_code}-tab-titles.txt"
cp "$out/window.xml" "$out/v${current_code}-tabs.xml"; capture v${current_code}-tabs
tap_node content-desc "Select browser tab 1"
echo "SIGNED_V${current_code}_ZEN_TABS_OK"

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
    if coordinates="$(python3 qualification/release/migration-png-pixel-proof.py "$out/$name.png" "$rgb" 2>>"$out/palette-retries.txt")"; then
      printf '%s\n' "$coordinates" > "$out/$name-hit.txt"
      printf '%s\n' "$coordinates"
      return 0
    fi
    sleep 1
  done
  echo "Actual native Horizontes palette $rgb not visible" >&2; return 1
}
read -r x y count <<< "$(wait_palette f2a77d v${current_code}-horizontes-amanecer)"
adb shell input tap "$x" "$y"
read -r x y count <<< "$(wait_palette 8cc7e8 v${current_code}-horizontes-montana)"
adb shell input tap "$x" "$y"
read -r x y count <<< "$(wait_palette 202d57 v${current_code}-horizontes-medianoche)"
adb shell input tap "$x" "$y"
wait_palette f2a77d v${current_code}-horizontes-amanecer-restored >/dev/null
echo "SIGNED_V${current_code}_NATIVE_HORIZONTES_PHYSICAL_PALETTES_OK"
version "$current_code"
