#!/usr/bin/env bash
# Túnel HTTPS gratis (cloudflared quick tunnel) → 127.0.0.1:8787
# No expone el NVR; solo el HLS local con path-secret.
# Actualiza RIVIERACAM_HLS_PUBLIC_BASE en .secrets/padelito.env y reinicia el live LaunchAgent.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
LABEL="com.rivieraopen.rivieracam-hls-tunnel"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="$HOME/.rivieracam-connector/logs"
CF_BIN="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
ENV_FILE="$ROOT/tools/rivieracam-connector/.secrets/padelito.env"
WRAPPER="$HOME/.rivieracam-connector/bin/run-hls-tunnel.sh"

mkdir -p "$LOG_DIR" "$HOME/.rivieracam-connector/bin"

if [[ ! -x "$CF_BIN" ]]; then
  echo "Falta cloudflared ($CF_BIN). brew install cloudflared" >&2
  exit 1
fi

cat > "$WRAPPER" <<'WRAP'
#!/usr/bin/env bash
set -euo pipefail
LOG_DIR="$HOME/.rivieracam-connector/logs"
ENV_FILE=""
# repo secrets (optional path via env)
if [[ -n "${RIVIERACAM_SECRETS_ENV:-}" ]]; then
  ENV_FILE="$RIVIERACAM_SECRETS_ENV"
fi
CF_BIN="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
URL_FILE="$HOME/.rivieracam-connector/hls.tunnel.base"
rm -f "$LOG_DIR/tunnel.stdout.log"
# cloudflared imprime la URL en stderr
exec > >(tee -a "$LOG_DIR/tunnel.stdout.log") 2> >(tee -a "$LOG_DIR/tunnel.stderr.log" >&2)

"$CF_BIN" tunnel --url http://127.0.0.1:8787 --no-autoupdate &
CF_PID=$!

URL=""
for i in $(seq 1 60); do
  URL="$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG_DIR/tunnel.stderr.log" 2>/dev/null | tail -1 || true)"
  if [[ -n "$URL" ]]; then
    echo "$URL" > "$URL_FILE"
    # Persist for live LaunchAgent env (next load)
    if [[ -n "$ENV_FILE" && -f "$ENV_FILE" ]]; then
      tmp="$(mktemp)"
      grep -v '^RIVIERACAM_HLS_PUBLIC_BASE=' "$ENV_FILE" > "$tmp" || true
      echo "RIVIERACAM_HLS_PUBLIC_BASE=$URL" >> "$tmp"
      mv "$tmp" "$ENV_FILE"
      chmod 600 "$ENV_FILE"
    fi
    # Hot-update running live process public base via env file + state for heartbeat readers
    KEY="$(tr -d '\n' < "$HOME/.rivieracam-connector/hls.origin.key" 2>/dev/null || true)"
    if [[ -n "$KEY" ]]; then
      echo "${URL}/${KEY}" > "$HOME/.rivieracam-connector/hls.public.origin"
    fi
    break
  fi
  sleep 1
done

wait "$CF_PID"
WRAP
chmod +x "$WRAPPER"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${WRAPPER}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>15</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>RIVIERACAM_SECRETS_ENV</key>
    <string>${ENV_FILE}</string>
  </dict>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/tunnel-launch.stdout.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/tunnel-launch.stderr.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST"
echo "Instalado túnel: $PLIST"
echo "Espera ~5–15s la URL en $HOME/.rivieracam-connector/hls.tunnel.base"
echo "Luego: bash $ROOT/tools/rivieracam-connector/scripts/install-launchd-macos.sh"
