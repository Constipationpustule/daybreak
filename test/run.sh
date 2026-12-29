#!/bin/sh
# Runs the test suites on the pinned Electron, fetched (and checksum-checked) first if it is not here yet.
# Pictures from the interface checks go to the folder given as the first argument, or a temporary one.
set -e
cd "$(dirname "$0")/.."
sh mac/fetch-electron.sh
E="$PWD/browser/electron/Electron.app/Contents/MacOS/Electron"
export DAYBREAK_ELECTRON="$E" # or an installed DayBreak would be the browser under test
OUT="${1:-$(mktemp -d)}"
DAYBREAK_ARGS=--headless=new ELECTRON_RUN_AS_NODE=1 "$E" --test test/control.test.mjs test/runtime.test.mjs test/script.test.mjs
ELECTRON_RUN_AS_NODE=1 "$E" --test test/sleep.test.mjs test/restore.test.mjs test/saver.test.mjs test/mcp.test.mjs test/pages.test.mjs test/start.test.mjs test/welcome.test.mjs
ELECTRON_RUN_AS_NODE=1 "$E" test/feature-look.mjs "$OUT"
