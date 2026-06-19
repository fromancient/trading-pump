#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-observe}"

if [ ! -d node_modules ]; then
  npm install
fi

npm run build
BOT_MODE="$MODE" node dist/bot/index.js
