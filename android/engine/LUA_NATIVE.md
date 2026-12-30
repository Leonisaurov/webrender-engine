# Android: official native Lua 5.4 runtime

Android uses the same official Lua 5.4.9 VM and shared TypeScript DOM/IDL
binding runtime as the browser's Wasm stack. The Android JNI library statically
links the checksum-pinned upstream Lua and the same bounded-string-library
patch as the browser. There is no WebView, guest JS, or Wasm used to execute
Lua scripts. The trusted renderer QuickJS context owns one native Lua VM per
document; guest QuickJS contexts never receive the native module factory.
Native state and coroutine pointers remain in the trusted C owner. The JS
bridge uses per-module monotonic opaque integer tokens, preserving Android
AArch64 top-byte pointer tags. Function identities use exact unsigned BigInts
only inside the trusted binding runtime. Stack API allocations are protected by the pinned Lua error boundary.

Normal document loads allow the platform's existing isolated JavaScript guest
and native Lua. The optional fifth `AuroraAndroid.load(html,width,height,url,luaOnly)`
parameter disables guest JavaScript for the Lua Playground. `getPageErrors()`
and `getPageConsole()` surface bounded diagnostics from the same engine.
Native scheduling uses the existing Android scheduler, and persistent Lua
`window.localStorage` uses the existing Android per-HTTP(S)-origin storage
bridge. Opaque origins remain nonpersistent. Lua fetch remains unavailable in
this Android network backend; the bounded host URL helpers follow the Android
HTTP(S) origin policy and are not a full WHATWG URL implementation. Concurrent
mixed JavaScript/Lua storage cache synchronization within one document is not
qualified.

## Focused qualification

With the same pinned sources as `build-android-runtime-smoke.sh`, build the
Android bundle and run the desktop-native qualification without an emulator:

```sh
npm run build:android-engine -- /tmp/aurora-engine.js
bash scripts/test-android-native-lua-host.sh QUICKJS_SOURCE_DIR LUA_5_4_9_SOURCE_DIR /tmp/aurora-engine.js
```

The test uses real QuickJS-NG and official native Lua, exercises stack ABI,
userdata identity, exact signed 64-bit integers, host dispatch errors,
coroutines, finalization, instruction/memory quotas and recovery. Synthetic
tagged high-bit pointer roundtrips and expired/reused state-token rejection
cover the physical AArch64 issue missed by x86_64 emulators. The second
test bundles the real Android renderer at the Android host's 64 MiB heap and
512 KiB stack limits and uses stubs only for platform scheduler/network/storage:
real DOM text rendering, click and timer callbacks, persistence across
navigation, origin isolation, error diagnostics, and JavaScript suppression
are checked. This does not replace Android NDK builds and on-device JNI
instrumentation.
