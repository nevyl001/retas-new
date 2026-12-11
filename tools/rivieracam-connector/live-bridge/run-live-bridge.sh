#!/usr/bin/env bash
# Arranca el supervisor Node: go2rtc + cloudflared + sync Supabase + watchdog 15s.
# Credenciales en .secrets/env o .env (gitignored).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$ROOT/../.." && pwd)"
cd "$ROOT"

if [[ ! -d node_modules ]]; then
  npm install --no-audit --no-fund
fi

# Preferir build del monorepo si hace falta tsc global
if ! command -v tsc >/dev/null 2>&1 && [[ -x "$REPO/node_modules/.bin/tsc" ]]; then
  export PATH="$REPO/node_modules/.bin:$PATH"
fi

exec npm run live-bridge
