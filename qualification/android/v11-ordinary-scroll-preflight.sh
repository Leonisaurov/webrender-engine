#!/usr/bin/env bash
set -euo pipefail
out=android/runtime/build/runtime-smoke
mkdir -p "$out"
stable=0
for attempt in $(seq 1 20); do
  adb shell dumpsys window > "$out/scroll-preflight-window-$attempt.txt"
  adb shell dumpsys activity activities > "$out/scroll-preflight-activity-$attempt.txt"
  timeout 8s adb shell uiautomator dump /sdcard/aurora-preflight.xml >/dev/null 2>&1 || true
  timeout 5s adb shell cat /sdcard/aurora-preflight.xml > "$out/scroll-preflight-ui-$attempt.xml" || true
  result=$(python3 - "$out/scroll-preflight-ui-$attempt.xml" <<'PY'
import sys,xml.etree.ElementTree as ET,re
try: nodes=list(ET.parse(sys.argv[1]).iter("node"))
except (ET.ParseError,OSError): print("unavailable");sys.exit()
if any("Pixel Launcher" in n.get("text","") and "responding" in n.get("text","") for n in nodes):
    btn=next((n for n in nodes if n.get("text")=="Close app" and n.get("package")=="android"),None)
    if btn is None:print("specific-anr-no-close");sys.exit()
    x1,y1,x2,y2=map(int,re.findall(r"\d+",btn.get("bounds","")))
    print(f"close-specific-launcher-anr {(x1+x2)//2} {(y1+y2)//2}")
elif all(any(n.get("package")=="com.google.android.apps.nexuslauncher" and n.get("text")==label for n in nodes) for label in ["Wallpaper & style","Widgets","Home settings"]):
    print("launcher-home-context-menu")
else:print("no-specific-launcher-anr")
PY
)
  if [[ "$result" == close-specific-launcher-anr* ]]; then
    adb exec-out screencap -p > "$out/scroll-preflight-launcher-anr-$attempt.png"
    read -r _ x y <<< "$result"
    adb shell input tap "$x" "$y"
    echo "Actual Pixel Launcher system ANR dismissed by physical Close app"
    stable=0
  elif [[ "$result" == launcher-home-context-menu ]]; then
    adb exec-out screencap -p > "$out/scroll-preflight-launcher-context-$attempt.png"
    adb shell input keyevent KEYCODE_BACK
    echo "Exact launcher home context menu dismissed by physical Back"
    stable=0
  elif [[ "$result" == no-specific-launcher-anr ]] && grep -E 'mCurrentFocus=.*(NexusLauncherActivity|launcher3)' "$out/scroll-preflight-window-$attempt.txt"; then
    stable=$((stable+1))
    if (( stable>=3 )); then break; fi
  else stable=0
  fi
  sleep 2
done
test "$stable" -ge 3
adb exec-out screencap -p > "$out/scroll-preflight-stable.png"
bash scripts/run-android-lab-emulator-smoke.sh finish-choice-scroll
