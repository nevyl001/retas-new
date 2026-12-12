#!/usr/bin/env bash
# Instala el puente de grabación/subida R2 (sin HLS :8787 ni túnel live).
# El directo va en com.rivieraopen.rivieracam-live-bridge (live-bridge/install-macos.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
BIN="$ROOT/tools/rivieracam-connector/bin/rivieracam-connector.js"
LABEL="com.rivieraopen.rivieracam-connector-live"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="$HOME/.rivieracam-connector/logs"
NODE_BIN="$(command -v node)"
FFMPEG_BIN="$(command -v ffmpeg || echo /opt/homebrew/bin/ffmpeg)"
FFPROBE_BIN="$(command -v ffprobe || echo /opt/homebrew/bin/ffprobe)"

if [[ ! -f "$BIN" ]]; then
  echo "Falta $BIN — ejecuta npm run connector:build en la raíz del repo." >&2
  exit 1
fi
if [[ ! -f "$HOME/.rivieracam-connector/config.json" ]]; then
  echo "Falta ~/.rivieracam-connector/config.json — registra el puente primero." >&2
  exit 1
fi

mkdir -p "$LOG_DIR"

# Secretos locales opcionales. El token del puente NO va al plist.
ENV_FILE="$ROOT/tools/rivieracam-connector/.secrets/padelito.env"
ENV_LINES=""
# Nunca embeber secrets ni vars de HLS/túnel live (eso lo maneja live-bridge).
PLIST_DENY_KEYS='^(RIVIERACAM_CONNECTOR_TOKEN|CF_STREAM_KEY|RIVIERACAM_HLS_ORIGIN_KEY|RIVIERACAM_S3_SECRET_ACCESS_KEY|RIVIERACAM_S3_ACCESS_KEY_ID|RIVIERACAM_HLS_PUBLIC_BASE|CLOUDFLARE_TUNNEL_TOKEN|CLOUDFLARED_TUNNEL_TOKEN|LIVE_PUBLIC_URL|LIVE_PUBLIC_BASE|SUPABASE_SERVICE_ROLE_KEY)$'
if [[ -f "$ENV_FILE" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" =~ ^# ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    if [[ "$key" =~ $PLIST_DENY_KEYS ]]; then
      echo "Aviso: $key no se escribe en el plist (R2 via config/env local; live via live-bridge)."
      continue
    fi
    ENV_LINES+="    <key>${key}</key><string>${val}</string>"$'\n'
  done < "$ENV_FILE"
fi

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${BIN}</string>
    <string>start</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>15</integer>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/connector.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/connector.stderr.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${HOME}/.local/bin</string>
    <key>REOLINK_CLI_PATH</key>
    <string>${HOME}/.local/bin/reolink-cli</string>
    <key>FFMPEG_PATH</key>
    <string>${FFMPEG_BIN}</string>
    <key>FFPROBE_PATH</key>
    <string>${FFPROBE_BIN}</string>
${ENV_LINES}  </dict>
</dict>
</plist>
EOF

# Gateway Reolink en :9000 (RTSP/media del NVR; no es el túnel live).
REOLINK_CLI="${HOME}/.local/bin/reolink-cli"
GW_LABEL="com.rivieraopen.reolink-gateway"
GW_PLIST="$HOME/Library/LaunchAgents/${GW_LABEL}.plist"
if [[ -x "$REOLINK_CLI" ]]; then
  cat > "$GW_PLIST" <<GWEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${GW_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${REOLINK_CLI}</string>
    <string>gateway</string>
    <string>start</string>
    <string>--addr</string>
    <string>127.0.0.1:9000</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/gateway.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/gateway.stderr.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${HOME}/.local/bin</string>
  </dict>
</dict>
</plist>
GWEOF
  launchctl bootout "gui/$(id -u)/${GW_LABEL}" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$GW_PLIST" 2>/dev/null || launchctl load "$GW_PLIST"
  echo "Gateway: $GW_PLIST"
else
  echo "Aviso: no hay $REOLINK_CLI — instala reolink-cli si el NVR lo necesita." >&2
fi

chmod 600 "$PLIST"
[[ -f "$GW_PLIST" ]] && chmod 600 "$GW_PLIST" || true

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl unload "$PLIST" 2>/dev/null || true
# Liberar :8787 si quedó un huérfano de live:start legacy.
if EXISTING_PID="$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null | head -1)"; then
  kill "$EXISTING_PID" 2>/dev/null || true
  sleep 1
fi
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
echo "Instalado: $PLIST (mode 600; comando: start — solo jobs/R2, sin HLS :8787)"
echo "Logs: $LOG_DIR/connector.*.log"
echo "Directo: usa live-bridge/install-macos.sh (com.rivieraopen.rivieracam-live-bridge)."
