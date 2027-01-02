import { request } from "./client";

const RID = /^RIV-\d{8}$/;
const LAST_RID_KEY = "riviera_last_id";
const SWITCH_KEY = "riviera_switch_account";

export const isRivieraId = (value: unknown): value is string =>
  typeof value === "string" && RID.test(value);

// La ruta de tarjeta debe estar habilitada en el mismo build que la portada.
export function cardRouteEnabled() {
  return process.env.REACT_APP_RIVIERA_RESTRICTED === "true" &&
    (process.env.REACT_APP_RIVIERA_WALLET === "true" || process.env.REACT_APP_RIVIERA_WALLET_PILOT === "true") &&
    process.env.REACT_APP_RIVIERA_MEMBERSHIPS === "true";
}

export const cardPath = (rid: string) =>
  "/mi-riviera-card/" + encodeURIComponent(rid);

export const profilePath = (rid: string) =>
  "/ranking/jugador/" + encodeURIComponent(rid);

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
    if (isRivieraId(value)) return value;
    if (value !== null) window.localStorage.removeItem(LAST_RID_KEY);
    return null;
  } catch {
    return null;
  }
}

export function forgetRid(rid?: string) {
  try {
    if (!rid || window.localStorage.getItem(LAST_RID_KEY) === rid)
      window.localStorage.removeItem(LAST_RID_KEY);
  } catch {
    /* almacenamiento no disponible */
  }
}

export function markAccountSwitch(changeId = false) {
  try {
    window.sessionStorage.setItem(SWITCH_KEY, changeId ? "switch" : "1");
  } catch {
    /* almacenamiento no disponible */
  }
}

export function accountSwitchPending() {
  try {
    const flag = window.sessionStorage.getItem(SWITCH_KEY);
    return flag === "switch" ? "switch" : flag === "1" ? "logout" : null;
  } catch {
    return null;
  }
}

export function clearAccountSwitch() {
  try {
    window.sessionStorage.removeItem(SWITCH_KEY);
  } catch {
    /* almacenamiento no disponible */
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
