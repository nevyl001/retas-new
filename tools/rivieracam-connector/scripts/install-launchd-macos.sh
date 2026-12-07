#!/usr/bin/env bash
# Instala el puente live como servicio de usuario (arranque al iniciar sesión).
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

# Secretos locales opcionales (CF_STREAM_*). El token del puente NO va al plist:
# vive en ~/.rivieracam-connector/config.json (mode 600) y/o Keychain
# (service rivieracam-connector / account padelito) / secrets/connector.token.
ENV_FILE="$ROOT/tools/rivieracam-connector/.secrets/padelito.env"
ENV_LINES=""
HAS_CF_RTMPS=0
HAS_CF_KEY=0
HAS_CF_UID=0
# Nunca embeber estos keys en el plist (quedarían world-readable o en cleartext XML).
PLIST_DENY_KEYS='^(RIVIERACAM_CONNECTOR_TOKEN|CF_STREAM_KEY|RIVIERACAM_HLS_ORIGIN_KEY|RIVIERACAM_S3_SECRET_ACCESS_KEY|RIVIERACAM_S3_ACCESS_KEY_ID)$'
if [[ -f "$ENV_FILE" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" =~ ^# ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
    case "$key" in
      CF_STREAM_RTMPS_URL) [[ -n "$val" ]] && HAS_CF_RTMPS=1 ;;
      CF_STREAM_KEY) [[ -n "$val" ]] && HAS_CF_KEY=1 ;;
      CF_STREAM_LIVE_INPUT_ID) [[ -n "$val" ]] && HAS_CF_UID=1 ;;
    esac
    if [[ "$key" =~ $PLIST_DENY_KEYS ]]; then
      echo "Aviso: $key no se escribe en el plist (usar config.json / Keychain)."
      continue
    fi
    # Túnel trycloudflare legado: no reinyectar base pública al plist.
    if [[ "$key" == "RIVIERACAM_HLS_PUBLIC_BASE" && "$val" == *trycloudflare* ]]; then
      echo "Aviso: RIVIERACAM_HLS_PUBLIC_BASE trycloudflare ignorado (túnel desactivado)."
      continue
    fi
    ENV_LINES+="    <key>${key}</key><string>${val}</string>"$'\n'
  done < "$ENV_FILE"
fi

# Solo --cf cuando hay RTMPS + key + Live Input. Sin Stream, HLS local + túnel.
LIVE_ARGS="    <string>live:start</string>"
MODE_NOTE="local_hls (NVR → HLS :8787; publica RIVIERACAM_HLS_PUBLIC_BASE del túnel)"
if [[ "$HAS_CF_RTMPS" -eq 1 && "$HAS_CF_KEY" -eq 1 && "$HAS_CF_UID" -eq 1 ]]; then
  LIVE_ARGS+=$'\n'"    <string>--cf</string>"
  MODE_NOTE="cf_stream (RTMPS → Cloudflare Stream)"
else
  echo "Sin CF_STREAM_RTMPS_URL+KEY+LIVE_INPUT_ID completos → live:start sin --cf ($MODE_NOTE)."
fi

# Si ya hay un emisor sano en :8787, no lo mates a ciegas: unload+load lo reinicia.
EXISTING_PID=""
if EXISTING_PID="$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null | head -1)"; then
  echo "Puerto 8787 escuchando PID ${EXISTING_PID} — se reiniciará con este LaunchAgent."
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
${LIVE_ARGS}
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
  <string>${LOG_DIR}/live.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/live.stderr.log</string>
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

# Gateway Reolink en :9000 (sin él el preview no alimenta ffmpeg).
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
  echo "Aviso: no hay $REOLINK_CLI — instala reolink-cli o el preview no tendrá gateway." >&2
fi

chmod 600 "$PLIST"
[[ -f "$GW_PLIST" ]] && chmod 600 "$GW_PLIST" || true

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl unload "$PLIST" 2>/dev/null || true
# Liberar :8787 si quedó un huérfano del intento anterior.
if EXISTING_PID="$(lsof -nP -iTCP:8787 -sTCP:LISTEN -t 2>/dev/null | head -1)"; then
  kill "$EXISTING_PID" 2>/dev/null || true
  sleep 1
fi
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
echo "Instalado: $PLIST (mode 600; token NO en plist — config.json/Keychain)"
echo "Modo: $MODE_NOTE"
echo "Logs: $LOG_DIR"
echo "Nota: túnel trycloudflare desactivado. Para HLS público fuera de LAN hace falta un origen HTTPS allowlisteado (Fase 4), no el quick tunnel."
