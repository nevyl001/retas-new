import { cardPath, currentSession, isInAppBrowser, isStandalone, lastRid, rememberRid } from "./session";
import { request } from "./client";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("./client", () => ({ request: jest.fn() }));
const api = request as jest.Mock;

beforeEach(() => {
  window.localStorage.clear();
  api.mockReset();
});

test("solo guarda en localStorage un Riviera ID válido y nada más", () => {
  rememberRid("RIV-12345678");
  expect(lastRid()).toBe("RIV-12345678");
  expect(Object.keys(window.localStorage)).toEqual(["riviera_last_id"]);
  rememberRid("https://evil.example/RIV-12345678");
  expect(lastRid()).toBe("RIV-12345678");
  window.localStorage.setItem("riviera_last_id", "//evil.example");
  expect(lastRid()).toBeNull();
  expect(window.localStorage.getItem("riviera_last_id")).toBeNull();
});

test("la sesión la decide el servidor y se ignora un Riviera ID malformado", async () => {
  api.mockResolvedValueOnce({ active: true, rivieraId: "RIV-87654321" });
  expect(await currentSession()).toBe("RIV-87654321");
  expect(api).toHaveBeenCalledWith({ action: "session" });
  api.mockResolvedValueOnce({ active: true, rivieraId: "../admin" });
  expect(await currentSession()).toBeNull();
  api.mockResolvedValueOnce({ active: true, rivieraId: null });
  expect(await currentSession()).toBeNull();
  api.mockResolvedValueOnce({ active: false });
  expect(await currentSession()).toBeNull();
});

test("detecta navegadores internos de WhatsApp, Instagram, Facebook y TikTok", () => {
  expect(isInAppBrowser("Mozilla/5.0 (iPhone) WhatsApp/2.24")).toBe(true);
  expect(isInAppBrowser("Mozilla/5.0 (iPhone) Instagram 300.0")).toBe(true);
  expect(isInAppBrowser("Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/450.0]")).toBe(true);
  expect(isInAppBrowser("Mozilla/5.0 (Linux) musical_ly_2023 TikTok")).toBe(true);
  expect(isInAppBrowser("Mozilla/5.0 (iPhone) Version/17.0 Mobile Safari/604.1")).toBe(false);
});

test("la ruta de la tarjeta siempre es interna", () => {
  expect(cardPath("RIV-12345678")).toBe("/mi-riviera-card/RIV-12345678");
});

test("detecta el modo instalado de iOS incluso sin display-mode standalone", () => {
  const nav = navigator as Navigator & { standalone?: boolean };
  Object.defineProperty(nav, "standalone", { value: true, configurable: true });
  try {
    expect(isStandalone()).toBe(true);
  } finally {
    delete nav.standalone;
  }
});

test("el almacenamiento bloqueado no impide el acceso manual", () => {
  const read = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  try {
    expect(lastRid()).toBeNull();
  } finally {
    read.mockRestore();
  }
});
