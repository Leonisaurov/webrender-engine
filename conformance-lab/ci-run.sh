#!/usr/bin/env bash
set -euo pipefail
mode="${1:-authored}"
node scripts/serve.mjs --port 3000 --dir dist > lab-server.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in {1..30}; do curl -fsS http://127.0.0.1:3000/ >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/ >/dev/null
case "$mode" in
 legacy) node conformance-lab/run.mjs --legacy ;;
 smoke) node conformance-lab/run.mjs --smoke ;;
 authored) node conformance-lab/run.mjs ;;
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
