#!/usr/bin/env bash
set -Eeuo pipefail

readonly APKC_COMMIT="e7bfd01bdd76f829fe6a714dabb0749298efb629"
readonly QUICKJS_NG_COMMIT="6ec23107805f2bec02cd06d70eceee037c6095b9"
readonly BUILD_TOOLS_VERSION="36.1.0"
readonly ANDROID_API_LEVEL="36"
readonly MIN_ANDROID_API_LEVEL="23"
readonly NDK_VERSION="28.2.13676358"
readonly CMAKE_VERSION="3.31.6"

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "${script_dir}/.." && pwd)"
runtime_root="${repo_root}/android/runtime"
browser_root="${repo_root}/android/browser"
output_root="${runtime_root}/build/runtime-smoke"
temporary_root="$(mktemp -d "${TMPDIR:-/tmp}/aurora-runtime-smoke.XXXXXX")"
trap 'rm -rf "${temporary_root}"' EXIT

fail() {
  printf 'Android runtime smoke build failed: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "required command '$1' is not on PATH"
}

for command_name in git java javac keytool unzip node npm; do
  require_command "$command_name"
done

sdk_root="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
[[ -n "$sdk_root" ]] || fail 'set ANDROID_SDK_ROOT or ANDROID_HOME to an installed Android SDK'
sdk_root="$(cd -- "$sdk_root" && pwd)"

ndk_root="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-${sdk_root}/ndk/${NDK_VERSION}}}"
[[ -f "${ndk_root}/build/cmake/android.toolchain.cmake" ]] || fail "Android NDK ${NDK_VERSION} is missing at ${ndk_root}"
ndk_revision="$(sed -n 's/^Pkg.Revision = //p' "${ndk_root}/source.properties" | tr -d '\r')"
[[ "$ndk_revision" == "$NDK_VERSION" ]] || fail "expected NDK ${NDK_VERSION}, found ${ndk_revision:-unknown}"

readonly cmake_path="${sdk_root}/cmake/${CMAKE_VERSION}/bin/cmake"
[[ -x "$cmake_path" ]] || fail "Android SDK CMake ${CMAKE_VERSION} is missing at ${cmake_path}"
cmake_version="$("$cmake_path" --version | sed -n '1s/^cmake version //p')"
[[ "$cmake_version" == "$CMAKE_VERSION" ]] || fail "expected CMake ${CMAKE_VERSION}, found ${cmake_version:-unknown}"

readonly build_tools_root="${sdk_root}/build-tools/${BUILD_TOOLS_VERSION}"
for sdk_file in \
  "${build_tools_root}/aapt2" \
  "${build_tools_root}/d8" \
  "${build_tools_root}/apksigner" \
  "${sdk_root}/platforms/android-${ANDROID_API_LEVEL}/android.jar"; do
  [[ -e "$sdk_file" ]] || fail "required pinned Android SDK package file is missing: ${sdk_file}"
done

for installed_tools in "${sdk_root}"/build-tools/*; do
  [[ -e "$installed_tools" ]] || continue
  installed_version="$(basename "$installed_tools")"
  [[ "$installed_version" == "$BUILD_TOOLS_VERSION" ]] || \
    fail "APKC selects the newest build-tools package; use an isolated SDK with only ${BUILD_TOOLS_VERSION} installed (found ${installed_version})"
done

apkc_source="${APKC_SOURCE_DIR:-${repo_root}/../apkc}"
if [[ -n "${APKC_BIN:-}" ]]; then
  apkc_bin="$(command -v "$APKC_BIN" 2>/dev/null || true)"
  [[ -n "$apkc_bin" && -x "$apkc_bin" ]] || fail "APKC_BIN does not identify an executable: ${APKC_BIN}"
else
  if [[ ! -d "${apkc_source}/.git" ]]; then
    apkc_source="${temporary_root}/apkc-source"
    git init -q "$apkc_source"
    git -C "$apkc_source" remote add origin https://github.com/Leonisaurov/apkc.git
    git -C "$apkc_source" fetch --quiet --depth=1 origin "$APKC_COMMIT"
    git -C "$apkc_source" checkout --quiet --detach FETCH_HEAD
  fi
  actual_apkc_commit="$(git -C "$apkc_source" rev-parse HEAD)"
  [[ "$actual_apkc_commit" == "$APKC_COMMIT" ]] || fail "expected APKC commit ${APKC_COMMIT}, found ${actual_apkc_commit}"
  require_command go
  apkc_bin="${temporary_root}/apkc"
  go build -C "$apkc_source" -trimpath -buildvcs=true -o "$apkc_bin" .
fi

apkc_version="$("$apkc_bin" version 2>/dev/null)"
[[ "$apkc_version" == "${APKC_COMMIT:0:12}"* ]] || fail "APKC binary does not match pinned commit ${APKC_COMMIT}: ${apkc_version:-unknown}"

quickjs_source="${QUICKJS_NG_SOURCE_DIR:-${temporary_root}/quickjs-ng}"
if [[ -z "${QUICKJS_NG_SOURCE_DIR:-}" ]]; then
  git init -q "$quickjs_source"
  git -C "$quickjs_source" remote add origin https://github.com/quickjs-ng/quickjs.git
  git -C "$quickjs_source" fetch --quiet --depth=1 origin "$QUICKJS_NG_COMMIT"
  git -C "$quickjs_source" checkout --quiet --detach FETCH_HEAD
fi
actual_quickjs_commit="$(git -C "$quickjs_source" rev-parse HEAD)"
[[ "$actual_quickjs_commit" == "$QUICKJS_NG_COMMIT" ]] || fail "expected QuickJS-NG commit ${QUICKJS_NG_COMMIT}, found ${actual_quickjs_commit}"
[[ -f "${quickjs_source}/quickjs.h" && -f "${quickjs_source}/LICENSE" ]] || fail 'the pinned QuickJS-NG source is incomplete'

keystore="${temporary_root}/aurora-smoke.p12"
keytool -genkeypair -noprompt \
  -storetype PKCS12 \
  -keystore "$keystore" \
  -storepass aurora-ci-only \
  -keypass aurora-ci-only \
  -alias aurora-ci \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -dname 'CN=Aurora Runtime CI,O=Aurora Browser,C=US' >/dev/null 2>&1

engine_bundle="${temporary_root}/aurora-engine.js"
[[ -d "${repo_root}/node_modules/esbuild" ]] || fail 'install the pinned JavaScript dependencies (bun install --frozen-lockfile) before building the Android engine'
paired_qualification="${AURORA_JS1D_BUILD_PAIRED:-0}"
[[ "$paired_qualification" == 0 || "$paired_qualification" == 1 ]] || fail 'AURORA_JS1D_BUILD_PAIRED must be 0 or 1'
qualification_source_sha="$(git -C "$repo_root" rev-parse HEAD)"
if [[ "$paired_qualification" == 1 ]]; then
  AURORA_JS1D_QUALIFICATION_BUILD=1 AURORA_JS1D_QUALIFICATION_ROUTE=shared npm run build:android-engine -- "$engine_bundle"
else
  npm run build:android-engine -- "$engine_bundle"
fi
[[ -s "$engine_bundle" ]] || fail 'the Android engine build did not produce a non-empty bundle'

stage_root="${temporary_root}/projects"
mkdir -p "${stage_root}/browser/src" "${stage_root}/browser/res" "${stage_root}/browser/assets"
mkdir -p "${stage_root}/smoke-test-app/src" "${stage_root}/smoke-test-app/res"
cp "${browser_root}/AndroidManifest.xml" "${stage_root}/browser/"
cp -R "${browser_root}/res/." "${stage_root}/browser/res/"
cp -R "${browser_root}/src/." "${stage_root}/browser/src/"
cp -R "${browser_root}/assets/fixtures" "${stage_root}/browser/assets/"
cp "$engine_bundle" "${stage_root}/browser/assets/aurora-engine.js"
cp -R "${runtime_root}/smoke-test-app/." "${stage_root}/smoke-test-app/"
# The JNI library is compiled against API 23, so advertise the same lower bound.
sed -i 's/android:minSdkVersion="21"/android:minSdkVersion="23"/' "${stage_root}/browser/AndroidManifest.xml"

for abi in arm64-v8a x86_64; do
  native_build="${temporary_root}/native/${abi}"
  "$cmake_path" \
    -S "${runtime_root}/native" \
    -B "$native_build" \
    -DCMAKE_TOOLCHAIN_FILE="${ndk_root}/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI="$abi" \
    -DANDROID_PLATFORM="android-${MIN_ANDROID_API_LEVEL}" \
    -DCMAKE_BUILD_TYPE=MinSizeRel \
    -DQUICKJS_NG_SOURCE_DIR="$quickjs_source"
  "$cmake_path" --build "$native_build" --target aurora_qjs_jni --parallel 2

  native_library="${native_build}/libaurora_qjs_jni.so"
  [[ -f "$native_library" ]] || fail "CMake did not produce ${native_library}"
  mkdir -p "${stage_root}/browser/lib/${abi}" "${stage_root}/smoke-test-app/lib/${abi}"
  cp "$native_library" "${stage_root}/browser/lib/${abi}/"
  cp "$native_library" "${stage_root}/smoke-test-app/lib/${abi}/"
done

runtime_wrapper="${runtime_root}/src/com/aurora/runtime/NativeQuickJsRuntime.java"
[[ -f "$runtime_wrapper" ]] || fail "runtime wrapper is missing: ${runtime_wrapper}"
mkdir -p "${stage_root}/browser/src/com/aurora/runtime"
mkdir -p "${stage_root}/smoke-test-app/src/com/aurora/runtime"
cp "$runtime_wrapper" "${stage_root}/browser/src/com/aurora/runtime/"
cp "$runtime_wrapper" "${stage_root}/smoke-test-app/src/com/aurora/runtime/"

for project in browser smoke-test-app; do
  mkdir -p "${stage_root}/${project}/assets/licenses"
  cp "${quickjs_source}/LICENSE" \
    "${stage_root}/${project}/assets/licenses/QUICKJS-NG-MIT.txt"
done

temporary_artifacts="${temporary_root}/artifacts"
mkdir -p "$temporary_artifacts"

build_apk() {
  local project="$1"
  local output_name="$2"
  (
    cd "${stage_root}/${project}"
    ANDROID_HOME="$sdk_root" \
      "$apkc_bin" build \
        --signer=go \
        --keystore "$keystore" \
        --storepass aurora-ci-only \
        --keyalias aurora-ci
  )
  cp "${stage_root}/${project}/build/app.apk" "${temporary_artifacts}/${output_name}"
}

if [[ "$paired_qualification" == 1 ]]; then
  shared_sha="$(sha256sum "$engine_bundle" | cut -d' ' -f1)"
  cp "$engine_bundle" "${temporary_artifacts}/aurora-engine-shared.js"
  cp "$engine_bundle" "${stage_root}/browser/assets/aurora-engine.js"
  printf '{"schemaVersion":1,"route":"shared","sourceSha":"%s","engineBundleSha256":"%s","nativeRoute":"same-source shared binding"}\n' \
    "$qualification_source_sha" "$shared_sha" \
    > "${stage_root}/browser/assets/js1d-qualification-route.json"
  build_apk browser aurora-browser-shared.apk
  AURORA_JS1D_QUALIFICATION_BUILD=1 AURORA_JS1D_QUALIFICATION_ROUTE=legacy npm run build:android-engine -- "$engine_bundle"
  [[ -s "$engine_bundle" ]] || fail 'the Android legacy qualification bundle is empty'
  legacy_sha="$(sha256sum "$engine_bundle" | cut -d' ' -f1)"
  cp "$engine_bundle" "${temporary_artifacts}/aurora-engine-legacy.js"
  cp "$engine_bundle" "${stage_root}/browser/assets/aurora-engine.js"
  printf '{"schemaVersion":1,"route":"legacy","sourceSha":"%s","engineBundleSha256":"%s","nativeRoute":"same-source legacy guest Proxy"}\n' \
    "$qualification_source_sha" "$legacy_sha" \
    > "${stage_root}/browser/assets/js1d-qualification-route.json"
  build_apk browser aurora-browser-legacy.apk
  cp "${temporary_artifacts}/aurora-browser-shared.apk" "${temporary_artifacts}/aurora-browser-smoke.apk"
else
  build_apk browser aurora-browser-smoke.apk
fi
build_apk smoke-test-app aurora-runtime-smoke-test.apk

verify_apk() {
  local apk="$1"
  local apk_name
  apk_name="$(basename "$apk")"
  unzip -t "$apk" >/dev/null
  "$build_tools_root/apksigner" verify --verbose "$apk" >/dev/null

  local entries
  entries="$(unzip -Z1 "$apk")"
  for expected in \
    AndroidManifest.xml \
    classes.dex \
    lib/arm64-v8a/libaurora_qjs_jni.so \
    lib/x86_64/libaurora_qjs_jni.so \
    assets/licenses/QUICKJS-NG-MIT.txt; do
    grep -Fxq "$expected" <<<"$entries" || fail "${apk_name} is missing ${expected}"
  done
  if [[ "$apk_name" == aurora-browser-*.apk ]]; then
    for expected in \
      assets/aurora-engine.js \
      assets/fixtures/hello.html \
      assets/fixtures/image.html \
      assets/fixtures/animation.html \
      assets/fixtures/pixel.png \
      assets/fixtures/test-font.ttf \
      assets/fixtures/test-font-LICENSE.txt \
      assets/fixtures/fetch.json; do
      grep -Fxq "$expected" <<<"$entries" || fail "${apk_name} is missing ${expected}"
    done
    if [[ "$paired_qualification" == 1 ]]; then
      grep -Fxq 'assets/js1d-qualification-route.json' <<< "$entries" || fail "${apk_name} is missing its trusted route identity"
      route_identity="$(unzip -p "$apk" assets/js1d-qualification-route.json)"
      route_bundle_sha="$(unzip -p "$apk" assets/aurora-engine.js | sha256sum | cut -d' ' -f1)"
      grep -Fq "\"engineBundleSha256\":\"${route_bundle_sha}\"" <<< "$route_identity" || fail "${apk_name} route identity does not match its engine bundle"
      if [[ "$apk_name" == aurora-browser-legacy.apk ]]; then grep -Fq '"route":"legacy"' <<< "$route_identity" || fail 'legacy APK route identity mismatch'; fi
      if [[ "$apk_name" == aurora-browser-shared.apk || "$apk_name" == aurora-browser-smoke.apk ]]; then grep -Fq '"route":"shared"' <<< "$route_identity" || fail 'shared APK route identity mismatch'; fi
    fi
    local bundle_bytes
    bundle_bytes="$(unzip -p "$apk" assets/aurora-engine.js | wc -c | tr -d '[:space:]')"
    [[ "$bundle_bytes" -gt 0 && "$bundle_bytes" -le 4194304 ]] || \
      fail "${apk_name} contains an invalid Aurora engine bundle size: ${bundle_bytes} bytes"
  fi
  printf 'Verified APK archive and signature: %s\n' "$apk"
}

if [[ "$paired_qualification" == 1 ]]; then
  verify_apk "${temporary_artifacts}/aurora-browser-shared.apk"
  verify_apk "${temporary_artifacts}/aurora-browser-legacy.apk"
else
  verify_apk "${temporary_artifacts}/aurora-browser-smoke.apk"
fi
verify_apk "${temporary_artifacts}/aurora-runtime-smoke-test.apk"

rm -rf "$output_root"
mkdir -p "$output_root"
cp "$temporary_artifacts/aurora-browser-smoke.apk" "$output_root/"
if [[ "$paired_qualification" == 1 ]]; then
  cp "$temporary_artifacts/aurora-browser-shared.apk" "$output_root/"
  cp "$temporary_artifacts/aurora-browser-legacy.apk" "$output_root/"
  cp "$temporary_artifacts/aurora-engine-shared.js" "$output_root/"
  cp "$temporary_artifacts/aurora-engine-legacy.js" "$output_root/"
  printf '{"schemaVersion":1,"checkoutSha":"%s","quickjsNgSha":"%s","abi":"x86_64","routes":{"shared":{"sourceSha":"%s","apk":"aurora-browser-shared.apk","engineBundleSha256":"%s"},"legacy":{"sourceSha":"%s","apk":"aurora-browser-legacy.apk","engineBundleSha256":"%s"}},"sameNativeLibraryBuild":true}\n' \
    "$qualification_source_sha" "$QUICKJS_NG_COMMIT" "$qualification_source_sha" "$shared_sha" \
    "$qualification_source_sha" "$legacy_sha" \
    > "$output_root/js1d-native-build-identities.json"
fi
cp "$temporary_artifacts/aurora-runtime-smoke-test.apk" "$output_root/"
printf 'Android runtime smoke APKs are ready in %s\n' "$output_root"
