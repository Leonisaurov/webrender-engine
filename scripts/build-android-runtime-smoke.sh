#!/usr/bin/env bash
set -Eeuo pipefail

readonly APKC_COMMIT="e7bfd01bdd76f829fe6a714dabb0749298efb629"
readonly LUA_VERSION="5.4.9"
readonly LUA_SHA256="2335b6c582a52654f94612bf10d2f4672805d05329aa6568b1d8cd9e5c6fb8e6"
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

for command_name in git java javac keytool unzip node npm curl sha256sum tar; do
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
# Experimental accessor qualification only on ephemeral pinned clone.
[[ -z "${QUICKJS_NG_SOURCE_DIR:-}" ]] || fail 'allocator-accessor experiment requires its isolated source clone'
python3 "${script_dir}/patch-quickjs-allocator-accessor.py" "$quickjs_source"
git -C "$quickjs_source" diff --check
bash "${script_dir}/test-quickjs-allocator-accessor.sh" "$quickjs_source"

lua_archive="${temporary_root}/lua-${LUA_VERSION}.tar.gz"
curl --fail --location --silent --show-error "https://www.lua.org/ftp/lua-${LUA_VERSION}.tar.gz" --output "$lua_archive"
printf '%s  %s\n' "$LUA_SHA256" "$lua_archive" | sha256sum --check --status || fail 'official Lua source checksum mismatch'
tar -xzf "$lua_archive" -C "$temporary_root"
lua_source="${temporary_root}/lua-${LUA_VERSION}/src"
patched_lua_string_source="${temporary_root}/lstrlib-budget.c"
node "${script_dir}/patch-lua-string-budget.mjs" "${lua_source}/lstrlib.c" "$patched_lua_string_source"

# The persistent test key is provisioned once via GitHub Actions Secrets.
# Never publish its bytes or password. Untrusted/fork builds can still use an
# explicitly labelled ephemeral key, but cannot claim update compatibility.
keystore="${temporary_root}/aurora-smoke.p12"
signing_mode="ephemeral"
if [[ -n "${AURORA_ANDROID_KEYSTORE_B64:-}" || -n "${AURORA_ANDROID_KEYSTORE_PASSWORD:-}" ]]; then
  [[ -n "${AURORA_ANDROID_KEYSTORE_B64:-}" && -n "${AURORA_ANDROID_KEYSTORE_PASSWORD:-}" ]] || fail 'both persistent signing secrets must be configured'
  require_command base64
  (umask 077; printf '%s' "$AURORA_ANDROID_KEYSTORE_B64" | base64 --decode > "$keystore") || fail 'invalid persistent keystore encoding'
  export AURORA_ANDROID_KEYSTORE_PASSWORD
  unset AURORA_ANDROID_KEYSTORE_B64
  keytool -list -keystore "$keystore" -storepass:env AURORA_ANDROID_KEYSTORE_PASSWORD -alias aurora-ci >/dev/null 2>&1 || fail 'persistent test keystore or password invalid'
  signing_mode="persistent"
else
  [[ "${AURORA_ANDROID_REQUIRE_STABLE_SIGNING:-0}" != 1 ]] || fail 'persistent signing required but secrets are unavailable'
  export AURORA_ANDROID_KEYSTORE_PASSWORD="aurora-ci-only"
  keytool -genkeypair -noprompt \
    -storetype PKCS12 \
    -keystore "$keystore" \
    -storepass:env AURORA_ANDROID_KEYSTORE_PASSWORD \
    -keypass:env AURORA_ANDROID_KEYSTORE_PASSWORD \
    -alias aurora-ci \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname 'CN=Aurora Runtime CI,O=Aurora Browser,C=US' >/dev/null 2>&1
fi
certificate_sha256="$(keytool -exportcert -alias aurora-ci -keystore "$keystore" -storepass:env AURORA_ANDROID_KEYSTORE_PASSWORD | sha256sum | awk '{print $1}')"
[[ "$certificate_sha256" =~ ^[0-9a-f]{64}$ ]] || fail 'could not determine signing certificate identity'
printf 'AURORA_ANDROID_SIGNING_MODE=%s\nAURORA_ANDROID_SIGNING_CERT_SHA256=%s\n' "$signing_mode" "$certificate_sha256"

engine_bundle="${temporary_root}/aurora-engine.js"
[[ -d "${repo_root}/node_modules/esbuild" ]] || fail 'install the pinned JavaScript dependencies (bun install --frozen-lockfile) before building the Android engine'
npm run build:android-engine -- "$engine_bundle"
[[ -s "$engine_bundle" ]] || fail 'the Android engine build did not produce a non-empty bundle'
if [[ "${AURORA_NATIVE_LUA_HOST_TEST:-0}" == 1 ]]; then
  bash "${script_dir}/test-android-native-lua-host.sh" "$quickjs_source" "$lua_source" "$engine_bundle"
fi

stage_root="${temporary_root}/projects"
mkdir -p "${stage_root}/browser/src" "${stage_root}/browser/res" "${stage_root}/browser/assets"
mkdir -p "${stage_root}/smoke-test-app/src" "${stage_root}/smoke-test-app/res"
cp "${browser_root}/AndroidManifest.xml" "${stage_root}/browser/"
cp -R "${browser_root}/res/." "${stage_root}/browser/res/"
cp -R "${browser_root}/src/." "${stage_root}/browser/src/"
cp -R "${browser_root}/assets/fixtures" "${stage_root}/browser/assets/"
cp "$engine_bundle" "${stage_root}/browser/assets/aurora-engine.js"
node "${script_dir}/build-android-playground-catalog.mjs" "${stage_root}/browser/assets/aurora-lab-catalog.json"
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
    -DQUICKJS_NG_SOURCE_DIR="$quickjs_source" \
    -DLUA_SOURCE_DIR="$lua_source" \
    -DLUA_PATCHED_STRING_SOURCE="$patched_lua_string_source"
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
  cp "${script_dir}/lua-license.txt" "${stage_root}/${project}/assets/licenses/LUA-LICENSE.txt"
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
        --storepass "$AURORA_ANDROID_KEYSTORE_PASSWORD" \
        --keyalias aurora-ci
  )
  cp "${stage_root}/${project}/build/app.apk" "${temporary_artifacts}/${output_name}"
}

build_apk browser aurora-browser-smoke.apk
build_apk smoke-test-app aurora-runtime-smoke-test.apk

verify_apk() {
  local apk="$1"
  local apk_name
  apk_name="$(basename "$apk")"
  unzip -t "$apk" >/dev/null
  local observed_cert
  observed_cert="$("$build_tools_root/apksigner" verify --print-certs "$apk" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p' | tr '[:upper:]' '[:lower:]')"
  [[ "$observed_cert" == "$certificate_sha256" ]] || fail "${apk_name} signer certificate differs from selected keystore"

  local entries
  entries="$(unzip -Z1 "$apk")"
  for expected in \
    AndroidManifest.xml \
    classes.dex \
    lib/arm64-v8a/libaurora_qjs_jni.so \
    lib/x86_64/libaurora_qjs_jni.so \
    assets/licenses/QUICKJS-NG-MIT.txt \
    assets/licenses/LUA-LICENSE.txt; do
    grep -Fxq "$expected" <<<"$entries" || fail "${apk_name} is missing ${expected}"
  done
  if [[ "$apk_name" == aurora-browser-smoke.apk ]]; then
    for expected in \
      assets/aurora-engine.js \
      assets/aurora-lab-catalog.json \
      assets/fixtures/hello.html \
      assets/fixtures/image.html \
      assets/fixtures/animation.html \
      assets/fixtures/pixel.png \
      assets/fixtures/test-font.ttf \
      assets/fixtures/test-font-LICENSE.txt \
      assets/fixtures/fetch.json; do
      grep -Fxq "$expected" <<<"$entries" || fail "${apk_name} is missing ${expected}"
    done
    local bundle_bytes
    bundle_bytes="$(unzip -p "$apk" assets/aurora-engine.js | wc -c | tr -d '[:space:]')"
    [[ "$bundle_bytes" -gt 0 && "$bundle_bytes" -le 4194304 ]] || \
      fail "${apk_name} contains an invalid Aurora engine bundle size: ${bundle_bytes} bytes"
  fi
  printf 'Verified APK archive and signature: %s\n' "$apk"
}

verify_apk "${temporary_artifacts}/aurora-browser-smoke.apk"
verify_apk "${temporary_artifacts}/aurora-runtime-smoke-test.apk"

rm -rf "$output_root"
mkdir -p "$output_root"
cp "$temporary_artifacts/aurora-browser-smoke.apk" "$output_root/"
cp "$temporary_artifacts/aurora-runtime-smoke-test.apk" "$output_root/"
printf 'mode=%s\ncertificate_sha256=%s\n' "$signing_mode" "$certificate_sha256" > "$output_root/signing-identity.txt"
printf 'Android runtime smoke APKs are ready in %s\n' "$output_root"
