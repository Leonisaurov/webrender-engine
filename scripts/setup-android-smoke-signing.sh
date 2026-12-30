#!/usr/bin/env bash
# Owner-only setup for the experimental Android smoke APK identity.
# Requires authenticated gh with repository Actions Secrets permission.
set -Eeuo pipefail
umask 077
repo="Leonisaurov/webrender-engine"
dir="${XDG_DATA_HOME:-$HOME/.local/share}/aurora/android-smoke-signing"
key="$dir/aurora-smoke.p12"
pass="$dir/password"
for cmd in gh keytool openssl base64; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 1; }; done
existing="$(gh secret list --repo "$repo" --json name --jq '.[].name')"
if grep -Fxq AURORA_ANDROID_KEYSTORE_B64 <<<"$existing" && grep -Fxq AURORA_ANDROID_KEYSTORE_PASSWORD <<<"$existing"; then
  echo "Both signing secrets already exist; refusing to overwrite or rotate the signing identity."
  echo "If the key is valid, require it with: gh variable set AURORA_ANDROID_REQUIRE_STABLE_SIGNING --repo $repo --body 1"
  exit 0
fi
if [[ -e "$key" || -e "$pass" ]]; then
  [[ -f "$key" && -f "$pass" && ! -L "$key" && ! -L "$pass" ]] || { echo "Incomplete local key backup; refusing rotation." >&2; exit 1; }
elif grep -Eq '^AURORA_ANDROID_KEYSTORE_(B64|PASSWORD)$' <<<"$existing"; then
  echo "Signing secrets already exist; recover the original local key instead of rotating them." >&2; exit 1
else
  mkdir -p "$dir"
  chmod 700 "$dir"
  openssl rand -hex 32 > "$pass"
  keytool -genkeypair -noprompt -storetype PKCS12 -keystore "$key" -storepass:file "$pass" -keypass:file "$pass" -alias aurora-ci -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Aurora Android Smoke Test,O=Aurora,C=US'
fi
chmod 600 "$key" "$pass"
keytool -list -keystore "$key" -storepass:file "$pass" -alias aurora-ci >/dev/null
printf 'This will provision the Aurora smoke-test signing key via GitHub Actions Secrets. Continue? [y/N] '
read -r choice
[[ "$choice" == y || "$choice" == Y ]] || exit 0
base64 -w0 "$key" | gh secret set AURORA_ANDROID_KEYSTORE_B64 --repo "$repo"
tr -d '\r\n' < "$pass" | gh secret set AURORA_ANDROID_KEYSTORE_PASSWORD --repo "$repo"
gh variable set AURORA_ANDROID_REQUIRE_STABLE_SIGNING --repo "$repo" --body 1
printf 'Persistent smoke signing configured. Back up %s securely; never commit or share it.\n' "$dir"
keytool -exportcert -keystore "$key" -storepass:file "$pass" -alias aurora-ci | sha256sum
