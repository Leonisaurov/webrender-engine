#!/bin/sh
set -eu
: "${LAB_CHROME_PIDS:?}" "${LAB_REAL_CHROMIUM:?}"
printf '%s\n' "$$" >> "$LAB_CHROME_PIDS"
exec "$LAB_REAL_CHROMIUM" "$@"
