#!/usr/bin/env bash
set -euo pipefail
mode="${1:-authored}"
node scripts/serve.mjs --port 3000 --dir dist > lab-server.log 2>&1 &
server=$!
fixture=0
if [[ "$mode" = authored || "$mode" = apps || "$mode" = apps-guarded ]]; then
 node conformance-lab/fixture-server.mjs > lab-fixture-server.log 2>&1 & fixture=$!
 for i in {1..30}; do curl -fsS http://127.0.0.1:3001/ready >/dev/null && break; sleep 1; done
 curl -fsS http://127.0.0.1:3001/ready >/dev/null
fi
trap 'kill "$server" 2>/dev/null || true; if [[ "$fixture" != 0 ]]; then kill "$fixture" 2>/dev/null || true; fi' EXIT
for i in {1..30}; do curl -fsS http://127.0.0.1:3000/ >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/ >/dev/null
case "$mode" in
 legacy) node conformance-lab/run.mjs --legacy ;;
 smoke) node conformance-lab/run.mjs --smoke ;;
 authored) node conformance-lab/run.mjs ;;
 apps) LAB_OUT=lab-results node conformance-lab/run.mjs --category=local-app ;;
 interaction) LAB_OUT=lab-results node conformance-lab/run.mjs --category=local-interaction ;;
 ime) LAB_OUT=lab-results node conformance-lab/run.mjs --category=local-ime ;;
 platform-wpt) LAB_OUT=lab-results node conformance-lab/run.mjs --id=wpt-input-checkvalidity,wpt-input-customvalidity,wpt-input-dirty-flag,wpt-event-dispatch-returnvalue,wpt-event-shadow-order,wpt-queue-microtask-window ;;
 dynamic-wpt) LAB_OUT=lab-results node conformance-lab/run.mjs --id=wpt-storage-length,wpt-storage-removeitem,wpt-storage-getitem,wpt-storage-key,wpt-svg-viewbox-dynamic-stroke,svg-viewport-clip-default,svg-viewport-clip-hidden,svg-viewport-clip-visible ;;
 scale-0|scale-1|scale-2) LAB_OUT=lab-results node conformance-lab/run.mjs --category=test262 --shard="${mode#scale-}/3" ;;
 resume)
   set +e
   LAB_OUT=lab-resume/partial LAB_MAX_NEW=2 node conformance-lab/run.mjs --category=test262 --limit=4
   status=$?
   set -e
   test "$status" = 75
   LAB_OUT=lab-resume/complete LAB_RESUME_FROM=lab-resume/partial node conformance-lab/run.mjs --category=test262 --limit=4
   node -e 'const a=require("./lab-resume/partial/report.json"),b=require("./lab-resume/complete/report.json");if(a.meta.execution.freshCases!==2||!a.meta.execution.budgetStopped||b.meta.execution.freshCases!==2||b.meta.execution.recovered!==2||b.meta.execution.budgetStopped||b.results.filter(r=>r.recovered).length!==2||!b.results.find(r=>r.control)?.executed)process.exit(1)'
   ;;
 infra) LAB_OUT=lab-infra node conformance-lab/run.mjs --infra ;;
 lifecycle)
   result=0
   for i in 1 2 3; do LAB_OUT="lab-lifecycle/round-$i" node conformance-lab/run.mjs --lifecycle || result=1; done
   node conformance-lab/lifecycle-summary.mjs lab-lifecycle || result=1
   exit "$result"
   ;;
 endurance)
   result=0
   for i in 1 2 3; do LAB_OUT="lab-endurance/round-$i" node conformance-lab/run.mjs --endurance || result=1; done
   node conformance-lab/endurance-summary.mjs lab-endurance || result=1
   exit "$result"
   ;;
 stress)
   result=0
   for i in 1 2 3; do LAB_OUT="lab-stress/round-$i" node conformance-lab/run.mjs --stress || result=1; done
   node conformance-lab/stress-summary.mjs lab-stress || result=1
   exit "$result"
   ;;
 filesystem|apps-guarded)
   # Refuse to allow /tmp without a private tmpfs mount. The runner home
   # canary is outside the workspace, not a real secret.
   test "$(findmnt -n -o FSTYPE -T /tmp)" = tmpfs
   export LAB_PRIVATE_TMP=1
   mkdir -p lab-fs
   guarddir=$(mktemp -d /tmp/aurora-guard.XXXXXX)
   canary=$(mktemp "$HOME/aurora-lab-canary.XXXXXX")
   readonly_canary="$PWD/lab-fs-readonly-canary.txt"
   printf 'outside canary' > "$canary"
   printf 'workspace canary' > "$readonly_canary"
   trap 'kill "$server" 2>/dev/null || true; if [[ "$fixture" != 0 ]]; then kill "$fixture" 2>/dev/null || true; fi; rm -f "$canary" "$readonly_canary"; rm -rf "$guarddir"' EXIT
   cc -O2 -Wall -Wextra -o "$guarddir/fs-guard" conformance-lab/fs-guard.c
   "$guarddir/fs-guard" "$PWD" "$PWD/lab-fs" "$guarddir" node conformance-lab/fs-control.mjs "$canary" "$readonly_canary" "$PWD/lab-fs/control.txt" | tee lab-fs/control.log
   test "$(cat "$canary")" = 'outside canary'
   test "$(cat "$readonly_canary")" = 'workspace canary'
   export LAB_FS_GUARD="$guarddir/fs-guard"
   if [[ "$mode" = apps-guarded ]]; then
     "$guarddir/fs-guard" "$PWD" "$PWD/lab-fs" "$guarddir" node conformance-lab/namespace-control.mjs | tee lab-fs/namespace.log
     LAB_OUT=lab-fs/run node conformance-lab/run.mjs --category=local-app
   else
     LAB_OUT=lab-fs/run node conformance-lab/run.mjs --smoke
   fi
   node -e 'const d=require("./lab-fs/run/report.json");if(!d.meta.filesystem.landlock||!d.meta.filesystem.privateTmp||d.results.some(r=>r.executed&&r.status==="blocked"))process.exit(1)'
   ;;
 graph-repeat)
   result=0
   for i in 1 2 3; do LAB_OUT="lab-graph-repeat/round-$i" node conformance-lab/run.mjs --graph || result=1; done
   exit "$result"
   ;;
 performance)
   for i in 1 2 3; do LAB_OUT="lab-performance/round-$i" node conformance-lab/run.mjs --perf; done
   node conformance-lab/performance.mjs lab-performance
   ;;
 *) exit 2 ;;
esac
