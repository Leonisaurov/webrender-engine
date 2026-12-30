#!/usr/bin/env bash
set -euo pipefail

version='158.0.8127.88'
revision='1727472'
archive_sha256='59e3b43f8b3aaa292238fbdcfb36a93127debd53e212510dcdc2cc8812b4b57e'
destination="${1:-${RUNNER_TEMP:-/workspace}/js0c-chrome-158}"
archive="$destination/chrome-linux64.zip"
binary="$destination/chrome-linux64/chrome"
mkdir -p "$destination"
if [[ ! -x "$binary" ]]; then
  curl --fail --location --retry 3 "https://storage.googleapis.com/chrome-for-testing-public/$version/linux64/chrome-linux64.zip" --output "$archive"
  printf '%s  %s\n' "$archive_sha256" "$archive" | sha256sum --check --status
  unzip -q -o "$archive" -d "$destination"
fi
actual="$(sha256sum "$archive" | cut -d ' ' -f 1)"
test "$actual" = "$archive_sha256"
reported="$("$binary" --version)"
test "$reported" = "Google Chrome for Testing $version " || test "$reported" = "Google Chrome for Testing $version"
printf '%s\n' "$binary"
printf 'Chrome for Testing %s (revision %s), archive SHA-256 %s\n' "$version" "$revision" "$actual" >&2
