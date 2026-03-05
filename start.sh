#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d node_modules ]; then
  npm install
fi

if [ ! -f campus.db ]; then
  npm run seed
fi

PORT="${PORT:-3000}" JWT_SECRET="${JWT_SECRET:-campus-secret}" npm start
