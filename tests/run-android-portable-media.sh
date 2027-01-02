#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
apk=android/runtime/build/runtime-smoke
adb install "$apk/aurora-browser-smoke.apk"
adb install "$apk/aurora-runtime-smoke-test.apk"
adb shell getprop ro.build.version.sdk | tee "$out/sdk.txt"
adb shell getprop ro.product.model | tee "$out/model.txt"
adb logcat -c
trap 'adb logcat -d -s AuroraPortableMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V AudioFlinger:I | tee "$out/logcat.txt" || true' EXIT
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortableMediaInstrumentation | tee "$out/instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/instrumentation.txt"
python3 - "$out" <<'PY'
import json,pathlib,sys
out=pathlib.Path(sys.argv[1])
line=next(x for x in (out/'instrumentation.txt').read_text().splitlines() if x.startswith('INSTRUMENTATION_RESULT: portableMedia='))
data=json.loads(line.split('=',1)[1])
assert data['videoFrames']==45 and data['fragments']==3 and data['decoderReleased'] and data['audioTracksReleased']
(out/'native-portable-media.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NATIVE_PORTABLE_MEDIA_OK '+json.dumps(data))
PY
