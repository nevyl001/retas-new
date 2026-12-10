#!/usr/bin/env bash
# Instala LaunchAgent com.rivieraopen.rivieracam-live (go2rtc + cloudflared).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
BRIDGE="$ROOT/tools/rivieracam-connector/live-bridge"
LABEL="com.rivieraopen.rivieracam-live"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="$HOME/.rivieracam-connector/logs"
SECRETS="$ROOT/tools/rivieracam-connector/.secrets"

mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents" "$SECRETS"
chmod +x "$BRIDGE/run-live-bridge.sh"

if [[ ! -f "$SECRETS/go2rtc.yaml" ]]; then
  cp "$BRIDGE/go2rtc.yaml.example" "$SECRETS/go2rtc.yaml"
  chmod 600 "$SECRETS/go2rtc.yaml"
  echo "Editá $SECRETS/go2rtc.yaml con USER/PASS del NVR antes de load."
fi

sed "s|/Users/REPLACE|$HOME|g; s|Documents/Programacion/retas-new-main|${ROOT#$HOME/}|g" \
  "$BRIDGE/com.rivieraopen.rivieracam-live.plist.example" > "$PLIST"

# Fix WorkingDirectory / script paths to absolute repo
python3 - <<PY
from pathlib import Path
root = Path("$ROOT")
plist = Path("$PLIST")
text = plist.read_text()
text = text.replace("/Users/REPLACE/Documents/Programacion/retas-new-main", str(root))
text = text.replace("/Users/REPLACE", str(Path.home()))
plist.write_text(text)
print("Wrote", plist)
PY

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
echo "OK: $LABEL loaded. Logs: $LOG_DIR/live-bridge.*.log"
echo "Probe: curl -I 'https://live.rivieraopen.com/api/stream.m3u8?src=padelito_ch0'"
