/**
 * Ingesta única: los consumidores locales leen el relay de go2rtc.
 * Solo go2rtc abre RTSP hacia el NVR.
 */
import path from "path";
import { cacheDir } from "./paths";
import { slotLabel } from "./slotClock";

export const LOCAL_RELAY_RTSP = "rtsp://127.0.0.1:8554/padelito_ch0";

export function localRelayRtspUrl(streamName?: string): string {
  const name = String(streamName || process.env.GO2RTC_STREAM_NAME || "padelito_ch0").trim();
  return `rtsp://127.0.0.1:8554/${name || "padelito_ch0"}`;
}

export function relaySlotsDir(): string {
  return path.join(cacheDir(), "relay-slots");
}

export function relaySlotPath(date: string, startMin: number): string {
  return path.join(relaySlotsDir(), date, `${slotLabel(startMin)}.mp4`);
}

export function relaySlotPartPath(date: string, startMin: number): string {
  return path.join(relaySlotsDir(), date, `${slotLabel(startMin)}.part.mp4`);
}
