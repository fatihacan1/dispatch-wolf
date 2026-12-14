#!/bin/sh
# Fresh pair of nodes, the browser test, then stop them. Usage: sh test/run-e2e.sh [shots dir]
cd "$(dirname "$0")/.."
npm run build --silent >/dev/null 2>&1 || { echo build failed; exit 1; }
rm -rf data-a data-b data-c
WOLF_DATA=data-a WOLF_PORT=3271 node server/start.js > a.log 2>&1 & A=$!
WOLF_DATA=data-b WOLF_PORT=3272 node server/start.js > b.log 2>&1 & B=$!
WOLF_DATA=data-c WOLF_PORT=3273 node server/start.js > c.log 2>&1 & C=$!
sleep 3
C_URL=http://127.0.0.1:3273 node test/ui.e2e.mjs "${1:-test-results}"; code=$?
kill $A $B $C 2>/dev/null
exit $code
