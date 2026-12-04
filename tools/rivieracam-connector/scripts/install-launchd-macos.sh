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

# Carga opcional de secretos locales (CF_STREAM_*, token ya en config).
ENV_FILE="$ROOT/tools/rivieracam-connector/.secrets/padelito.env"
ENV_LINES=""
if [[ -f "$ENV_FILE" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ -z "$line" || "$line" =~ ^# ]] && continue
    key="${line%%=*}"
    val="${line#*=}"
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
    <string>live:start</string>
    <string>--cf</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${ROOT}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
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

launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "Instalado: $PLIST"
echo "Logs: $LOG_DIR"
echo "Nota: live:start --cf requiere CF_STREAM_* (ver STREAM.md). Sin Stream el servicio no cumple Mac apagada."
