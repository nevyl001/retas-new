#!/usr/bin/env bash
# Instala LaunchAgent com.rivieraopen.rivieracam-live-bridge (go2rtc + cloudflared + sync Supabase).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
CONN="$ROOT/tools/rivieracam-connector"
BRIDGE="$CONN/live-bridge"
LABEL="com.rivieraopen.rivieracam-live-bridge"
OLD_LABEL="com.rivieraopen.rivieracam-live"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="$HOME/.rivieracam-connector/logs"
NPM_BIN="$(command -v npm || echo /usr/local/bin/npm)"

mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents" "$CONN/.secrets"
chmod +x "$BRIDGE/run-live-bridge.sh"

if [[ ! -f "$CONN/.env" && ! -f "$CONN/.secrets/env" ]]; then
  echo "Falta $CONN/.env — copia live-bridge/env.example y completa NVR + Supabase." >&2
  exit 1
fi

# Build previo para que el servicio arranque más limpio
(
  cd "$CONN"
  npm install --no-audit --no-fund >/dev/null
  npm run build
)

sed "s|/Users/REPLACE|$HOME|g; s|Documents/Programacion/retas-new-main|${ROOT#$HOME/}|g" \
  "$BRIDGE/com.rivieraopen.rivieracam-live-bridge.plist.example" > "$PLIST"

python3 - <<PY
from pathlib import Path
root = Path("$ROOT")
plist = Path("$PLIST")
text = plist.read_text()
text = text.replace("/Users/REPLACE/Documents/Programacion/retas-new-main", str(root))
text = text.replace("/Users/REPLACE", str(Path.home()))
text = text.replace("/usr/local/bin/npm", "$NPM_BIN")
plist.write_text(text)
print("Wrote", plist)
PY
chmod 600 "$PLIST"

UID_NUM="$(id -u)"
# Retirar label legacy y el nuevo si ya estaba
launchctl bootout "gui/${UID_NUM}/${OLD_LABEL}" 2>/dev/null || true
launchctl bootout "gui/${UID_NUM}/${LABEL}" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/${OLD_LABEL}.plist"

# Matar huérfanos nohup / supervisores previos
pkill -f 'liveBridgeSupervisor\.js' 2>/dev/null || true
pkill -f 'npm run live-bridge' 2>/dev/null || true
# Solo matar go2rtc/cloudflared del bridge (puerto 1984), no otros servicios
for pid in $(lsof -nP -iTCP:1984 -sTCP:LISTEN -t 2>/dev/null || true); do
  kill "$pid" 2>/dev/null || true
done
pkill -f 'cloudflared tunnel --url http://127.0.0.1:1984' 2>/dev/null || true
pkill -f 'cloudflared tunnel --url http://localhost:1984' 2>/dev/null || true
sleep 1

launchctl bootstrap "gui/${UID_NUM}" "$PLIST"
launchctl enable "gui/${UID_NUM}/${LABEL}"
launchctl kickstart -k "gui/${UID_NUM}/${LABEL}"
echo "OK: $LABEL loaded. Logs: $LOG_DIR/live-bridge.*.log"
echo "Doctor: cd $CONN && npm run doctor"
