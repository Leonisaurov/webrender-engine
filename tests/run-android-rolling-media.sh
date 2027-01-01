#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out=artifacts/android-portable-media
mkdir -p "$out"
adb logcat -c
trap 'adb logcat -d -s AuroraRollingMedia:I AndroidRuntime:E MediaCodec:I AudioTrack:V AudioFlinger:I | tee "$out/rolling-logcat.txt" || true' EXIT
adb shell am instrument -w -r com.aurora.runtime.smoketest/.PortableRollingMediaInstrumentation > "$out/rolling-instrumentation.txt"
grep -v '^INSTRUMENTATION_RESULT: rollingScreenshot=' "$out/rolling-instrumentation.txt"
grep -Fq 'INSTRUMENTATION_CODE: -1' "$out/rolling-instrumentation.txt"
python3 - "$out" <<'PY'
import base64,json,pathlib,sys
out=pathlib.Path(sys.argv[1])
lines=(out/'rolling-instrumentation.txt').read_text().splitlines()
data=json.loads(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: rollingMedia=')))
image=base64.b64decode(next(x.split('=',1)[1] for x in lines if x.startswith('INSTRUMENTATION_RESULT: rollingScreenshot=')),validate=True)
assert image.startswith(b'\x89PNG\r\n\x1a\n') and len(image)>1000
(out/'native-rolling-visible.png').write_bytes(image)
assert data['forward']['oracle']['frames']==90 and data['forward']['oracle']['maxPixelDifference']==0 and data['oldGenerationReleased'] and data['seekGenerationReleased']
(out/'native-rolling-media.json').write_text(json.dumps(data,indent=2)+'\n')
print('AURORA_NATIVE_ROLLING_MEDIA_OK '+json.dumps(data))
PY
