import { request } from "./client";

const RID = /^RIV-\d{8}$/;
const LAST_RID_KEY = "riviera:last-rid";

export const isRivieraId = (value: unknown): value is string =>
  typeof value === "string" && RID.test(value);

export const cardPath = (rid: string) =>
  "/mi-riviera-card/" + encodeURIComponent(rid);

export function openPath(path: string, replace = false) {
  if (!path.startsWith("/") || path.startsWith("//")) return;
  if (replace) window.location.replace(path);
  else window.location.assign(path);
}

export function rememberRid(rid: string) {
  if (!isRivieraId(rid)) return;
  try {
    window.localStorage.setItem(LAST_RID_KEY, rid);
  } catch {
    /* almacenamiento no disponible (modo privado) */
  }
}

export function lastRid(): string | null {
  try {
    const value = window.localStorage.getItem(LAST_RID_KEY);
    return isRivieraId(value) ? value : null;
  } catch {
    return null;
  }
}

export async function currentSession(): Promise<string | null> {
  const result = await request<{ active?: boolean; rivieraId?: unknown }>({
    action: "session",
  });
  return result?.active === true && isRivieraId(result.rivieraId)
    ? result.rivieraId
    : null;
}

export function isInAppBrowser(
  ua: string = typeof navigator === "undefined" ? "" : navigator.userAgent,
) {
  return /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|TikTok|musical_ly|BytedanceWebview/i.test(
    ua,
  );
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
      true
  );
}
