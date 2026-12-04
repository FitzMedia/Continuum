#!/bin/bash
# Continuum launcher for macOS (double-click in Finder) and Linux.
cd "$(dirname "$0")/CONTINUUM SYSTEM" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found. Install Node.js 20 or newer from https://nodejs.org and try again."
  read -r -p "Press Enter to close." _; exit 1
fi
major=$(node -p "Number(process.versions.node.split('.')[0])")
if [ "$major" -lt 20 ]; then
  echo "Node.js 20 or newer is required (found $major)."
  read -r -p "Press Enter to close." _; exit 1
fi
node launcher.js
status=$?
if [ $status -ne 0 ]; then read -r -p "Continuum stopped with an error (shown above). Press Enter to close." _; fi
exit $status
