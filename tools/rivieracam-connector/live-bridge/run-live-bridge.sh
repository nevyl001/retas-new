#!/usr/bin/env bash
# Arranca go2rtc (substream) + cloudflared (live.rivieraopen.com).
# Soporta NVR LAN o remoto (DDNS/IP) vía .secrets/env y reconecta cada 15s.
# Credenciales solo en .secrets/ (gitignored).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SECRETS="$ROOT/.secrets"
LOG_DIR="${HOME}/.rivieracam-connector/logs"
mkdir -p "$LOG_DIR" "$SECRETS"

GO2RTC_BIN="$(command -v go2rtc || true)"
if [[ -z "$GO2RTC_BIN" ]]; then
  for c in /opt/homebrew/bin/go2rtc /usr/local/bin/go2rtc; do
    [[ -x "$c" ]] && GO2RTC_BIN="$c" && break
  done
fi
CF_BIN="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
CFG="$SECRETS/go2rtc.yaml"
CF_CFG="${CLOUDFLARED_CONFIG:-$HOME/.cloudflared/config.yml}"
ENV_FILE="$SECRETS/env"

if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE"
  set +a
fi

NVR_HOST="${NVR_HOST:-192.168.100.17}"
NVR_RTSP_PORT="${NVR_RTSP_PORT:-554}"
NVR_MEDIA_PORT="${NVR_MEDIA_PORT:-9000}"
NVR_USER="${NVR_USER:-USER}"
NVR_PASS="${NVR_PASS:-PASS}"
GO2RTC_STREAM_NAME="${GO2RTC_STREAM_NAME:-padelito_ch0}"
NVR_RTSP_PATH="${NVR_RTSP_PATH:-/h264Preview_01_sub}"
RECONNECT_SEC="${RIVIERACAM_LIVE_RECONNECT_SEC:-15}"

render_go2rtc_yaml() {
  local out="$1"
  cat >"$out" <<EOF
# Generado por run-live-bridge.sh — no editar a mano si usas .secrets/env
api:
  listen: ":1984"
  origin: "*"

webrtc:
  listen: ":8555"
  candidates: []

ffmpeg:
  bin: ffmpeg

streams:
  ${GO2RTC_STREAM_NAME}:
    - rtsp://${NVR_USER}:${NVR_PASS}@${NVR_HOST}:${NVR_RTSP_PORT}${NVR_RTSP_PATH}
EOF
  chmod 600 "$out"
}

if [[ -x "$(command -v python3 || true)" ]] && [[ -f "$ENV_FILE" ]]; then
  render_go2rtc_yaml "$CFG"
elif [[ ! -f "$CFG" ]]; then
  if [[ -f "$ENV_FILE" ]]; then
    render_go2rtc_yaml "$CFG"
  else
    echo "Falta $CFG — copia live-bridge/go2rtc.yaml.example o crea .secrets/env (ver env.example)." >&2
    exit 1
  fi
fi

if [[ ! -x "$GO2RTC_BIN" ]]; then
  echo "Falta go2rtc. brew install go2rtc (o descarga el binario)." >&2
  exit 1
fi
if [[ ! -x "$CF_BIN" ]]; then
  echo "Falta cloudflared. brew install cloudflared" >&2
  exit 1
fi
if [[ ! -f "$CF_CFG" ]]; then
  echo "Falta $CF_CFG — ver live-bridge/cloudflared-config.yml.example" >&2
  exit 1
fi

nvr_reachable() {
  # TCP probe silencioso al puerto RTSP (LAN o DDNS).
  if command -v nc >/dev/null 2>&1; then
    nc -z -G 2 "$NVR_HOST" "$NVR_RTSP_PORT" >/dev/null 2>&1
    return $?
  fi
  if command -v timeout >/dev/null 2>&1; then
    timeout 2 bash -c "echo >/dev/tcp/${NVR_HOST}/${NVR_RTSP_PORT}" >/dev/null 2>&1
    return $?
  fi
  return 0
}

GO_PID=""
CF_PID=""
NVR_WAS_DOWN=0

cleanup() {
  [[ -n "${GO_PID:-}" ]] && kill "$GO_PID" 2>/dev/null || true
  [[ -n "${CF_PID:-}" ]] && kill "$CF_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

start_go2rtc() {
  if [[ -n "${GO_PID:-}" ]] && kill -0 "$GO_PID" 2>/dev/null; then
    kill "$GO_PID" 2>/dev/null || true
    wait "$GO_PID" 2>/dev/null || true
  fi
  if [[ -f "$ENV_FILE" ]]; then
    render_go2rtc_yaml "$CFG"
  fi
  "$GO2RTC_BIN" -config "$CFG" >>"$LOG_DIR/go2rtc.log" 2>&1 &
  GO_PID=$!
}

"$CF_BIN" tunnel --config "$CF_CFG" run >>"$LOG_DIR/cloudflared-live.log" 2>&1 &
CF_PID=$!
start_go2rtc

echo "go2rtc pid=$GO_PID cloudflared pid=$CF_PID host=${NVR_HOST}:${NVR_RTSP_PORT} stream=${GO2RTC_STREAM_NAME}"
echo "Reconnect cada ${RECONNECT_SEC}s si el NVR vuelve a responder."

while true; do
  sleep "$RECONNECT_SEC"
  if ! kill -0 "$CF_PID" 2>/dev/null; then
    echo "cloudflared salió; reiniciando…" >&2
    "$CF_BIN" tunnel --config "$CF_CFG" run >>"$LOG_DIR/cloudflared-live.log" 2>&1 &
    CF_PID=$!
  fi
  if ! kill -0 "$GO_PID" 2>/dev/null; then
    echo "go2rtc salió; reiniciando…" >&2
    start_go2rtc
    continue
  fi
  if nvr_reachable; then
    if [[ "$NVR_WAS_DOWN" -eq 1 ]]; then
      echo "NVR ${NVR_HOST}:${NVR_RTSP_PORT} de nuevo online — reinicio silencioso go2rtc" >&2
      start_go2rtc
      NVR_WAS_DOWN=0
    fi
  else
    NVR_WAS_DOWN=1
  fi
done
