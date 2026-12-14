#!/bin/sh
# Fresh pair of nodes, the browser test, then stop them. Usage: sh test/run-e2e.sh [shots dir]
cd "$(dirname "$0")/.."
npm run build --silent >/dev/null 2>&1 || { echo build failed; exit 1; }
rm -rf data-a data-b
WOLF_DATA=data-a WOLF_PORT=3271 node server/start.js > a.log 2>&1 & A=$!
WOLF_DATA=data-b WOLF_PORT=3272 node server/start.js > b.log 2>&1 & B=$!
sleep 3
node test/ui.e2e.mjs "${1:-test-results}"; code=$?
kill $A $B 2>/dev/null
exit $code
