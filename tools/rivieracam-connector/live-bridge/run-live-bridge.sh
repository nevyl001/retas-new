#!/usr/bin/env bash
# Arranca go2rtc (substream) + cloudflared (live.rivieraopen.com).
# Credenciales solo en .secrets/ (gitignored).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SECRETS="$ROOT/.secrets"
LOG_DIR="${HOME}/.rivieracam-connector/logs"
mkdir -p "$LOG_DIR"

GO2RTC_BIN="$(command -v go2rtc || true)"
if [[ -z "$GO2RTC_BIN" ]]; then
  for c in /opt/homebrew/bin/go2rtc /usr/local/bin/go2rtc; do
    [[ -x "$c" ]] && GO2RTC_BIN="$c" && break
  done
fi
CF_BIN="$(command -v cloudflared || echo /opt/homebrew/bin/cloudflared)"
CFG="$SECRETS/go2rtc.yaml"
CF_CFG="${CLOUDFLARED_CONFIG:-$HOME/.cloudflared/config.yml}"

if [[ ! -x "$GO2RTC_BIN" ]]; then
  echo "Falta go2rtc. brew install go2rtc (o descarga el binario)." >&2
  exit 1
fi
if [[ ! -f "$CFG" ]]; then
  echo "Falta $CFG — copia live-bridge/go2rtc.yaml.example y pon USER/PASS." >&2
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

cleanup() {
  [[ -n "${GO_PID:-}" ]] && kill "$GO_PID" 2>/dev/null || true
  [[ -n "${CF_PID:-}" ]] && kill "$CF_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

"$GO2RTC_BIN" -config "$CFG" >>"$LOG_DIR/go2rtc.log" 2>&1 &
GO_PID=$!
sleep 1
"$CF_BIN" tunnel --config "$CF_CFG" run >>"$LOG_DIR/cloudflared-live.log" 2>&1 &
CF_PID=$!

echo "go2rtc pid=$GO_PID cloudflared pid=$CF_PID"
wait
