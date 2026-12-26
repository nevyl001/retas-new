import { runInNewContext } from "vm";
import { readFileSync } from "fs";
import { resolve } from "path";
import { syncPwaInstallabilityForSession } from "./pwaInstallability";
import {
  RIVIERA_PUBLIC_DESCRIPTION,
  RIVIERA_PUBLIC_TITLE,
} from "../rivieraBranding";

const HOME = "/";
const PUBLIC_LIGA = "/public/liga/abc";
const PRIVATE_LIGA = "/liga/abc/gestionar";

function manifestLinks(): NodeListOf<Element> {
  return document.querySelectorAll('link[rel="manifest"]');
}

function applySession(input: {
  pathname: string;
  hasUserSession: boolean;
  isAdminLoggedIn?: boolean;
  authReady?: boolean;
}): void {
  syncPwaInstallabilityForSession({
    pathname: input.pathname,
    hasUserSession: input.hasUserSession,
    isAdminLoggedIn: input.isAdminLoggedIn ?? false,
    authReady: input.authReady ?? true,
  });
}

describe("syncPwaInstallability", () => {
  afterEach(() => {
    manifestLinks().forEach((node) => node.remove());
    delete (window as Window & { __rivieraAllowPwaInstall?: boolean })
      .__rivieraAllowPwaInstall;
  });

  it("A. sin sesión en /public/liga no deja manifest", () => {
    applySession({ pathname: PUBLIC_LIGA, hasUserSession: false });
    expect(manifestLinks()).toHaveLength(0);
  });

  it("B. sin sesión en / deja el manifest para instalar desde la portada", () => {
    applySession({ pathname: HOME, hasUserSession: false });
    expect(manifestLinks()).toHaveLength(1);
    expect(manifestLinks()[0]?.getAttribute("href")).toBe("/manifest.json");
  });

  it("C. con sesión en la liga de gestión inserta un manifest", () => {
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    expect(manifestLinks()).toHaveLength(1);
    expect(manifestLinks()[0]?.getAttribute("href")).toBe("/manifest.json");
  });

  it("C. con admin en /admin-dashboard inserta un manifest", () => {
    applySession({
      pathname: "/admin-dashboard",
      hasUserSession: false,
      isAdminLoggedIn: true,
    });
    expect(manifestLinks()).toHaveLength(1);
  });

  it("D/E. con sesión, ida a la liga pública quita el manifest y volver lo pone", () => {
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    expect(manifestLinks()).toHaveLength(1);

    applySession({ pathname: PUBLIC_LIGA, hasUserSession: true });
    expect(manifestLinks()).toHaveLength(0);

    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    expect(manifestLinks()).toHaveLength(1);
  });

  it("F. cerrar sesión en una ruta privada quita el manifest", () => {
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: false });
    expect(manifestLinks()).toHaveLength(0);
    expect(
      (window as Window & { __rivieraAllowPwaInstall?: boolean })
        .__rivieraAllowPwaInstall
    ).toBe(false);
  });

  it("G. abrir directo una ruta pública con sesión persistida no inserta manifest", () => {
    applySession({ pathname: PUBLIC_LIGA, hasUserSession: true, authReady: true });
    expect(manifestLinks()).toHaveLength(0);
  });

  it("H. el login exitoso conserva un solo manifest al entrar al sistema, sin recarga", () => {
    applySession({ pathname: HOME, hasUserSession: false, authReady: false });
    expect(manifestLinks()).toHaveLength(0);

    applySession({ pathname: HOME, hasUserSession: true, authReady: true });
    expect(manifestLinks()).toHaveLength(1);
  });

  it("privado → público → privado deja un solo link", () => {
    const extra = document.createElement("link");
    extra.rel = "manifest";
    extra.href = "/manifest.json";
    document.head.appendChild(extra);
    document.head.appendChild(extra.cloneNode());

    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    applySession({ pathname: PUBLIC_LIGA, hasUserSession: true });
    applySession({ pathname: "/coaching", hasUserSession: true });
    applySession({ pathname: "/ranking", hasUserSession: true });
    applySession({ pathname: "/reta/abc", hasUserSession: true });

    expect(manifestLinks()).toHaveLength(1);
  });

  it("registra beforeinstallprompt una sola vez y cancela el prompt fuera del sistema", () => {
    const add = jest.spyOn(window, "addEventListener");
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    applySession({ pathname: PUBLIC_LIGA, hasUserSession: true });
    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    const promptListeners = add.mock.calls.filter(
      (call) => call[0] === "beforeinstallprompt"
    );
    expect(promptListeners.length).toBeLessThanOrEqual(1);
    add.mockRestore();

    applySession({ pathname: PUBLIC_LIGA, hasUserSession: true });
    const blocked = new Event("beforeinstallprompt", { cancelable: true });
    window.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);

    applySession({ pathname: HOME, hasUserSession: false });
    const cover = new Event("beforeinstallprompt", { cancelable: true });
    window.dispatchEvent(cover);
    expect(cover.defaultPrevented).toBe(false);

    applySession({ pathname: PRIVATE_LIGA, hasUserSession: true });
    const allowed = new Event("beforeinstallprompt", { cancelable: true });
    window.dispatchEvent(allowed);
    expect(allowed.defaultPrevented).toBe(false);
  });
});

describe("index.html y scripts de PWA", () => {
  const html = readFileSync(
    resolve(__dirname, "../../../public/index.html"),
    "utf8"
  );
  const manifest = JSON.parse(
    readFileSync(resolve(__dirname, "../../../public/manifest.json"), "utf8")
  ) as { name: string; description: string };
  const scope = readFileSync(
    resolve(__dirname, "../../../public/pwa-scope.js"),
    "utf8"
  );
  const legacy = readFileSync(
    resolve(__dirname, "../../../public/sw-unregister.js"),
    "utf8"
  );

  it("no anuncia la PWA en el documento raíz y carga la puerta antes del bundle", () => {
    expect(html).not.toMatch(/rel=["']manifest["']/);
    expect(html.indexOf("pwa-scope.js")).toBeGreaterThan(-1);
    expect(html.indexOf("pwa-scope.js")).toBeLessThan(html.indexOf("static/js") === -1 ? html.length : html.indexOf("/static/js"));
    expect(RIVIERA_PUBLIC_TITLE).toBe("Riviera Open — Tu Riviera ID");
    expect(RIVIERA_PUBLIC_DESCRIPTION).toBe(
      "Elevando el nivel del pádel. Tu identidad deportiva, ranking, check-ins y privilegios en un solo lugar."
    );
    expect(html).toContain(`<title>${RIVIERA_PUBLIC_TITLE}</title>`);
    expect(html).toContain(`property="og:title" content="${RIVIERA_PUBLIC_TITLE}"`);
    expect(html).toContain(`property="twitter:title" content="${RIVIERA_PUBLIC_TITLE}"`);
    expect(html).toMatch(
      new RegExp(
        `name="description"[\\s\\S]*?content="${RIVIERA_PUBLIC_DESCRIPTION}"`
      )
    );
    expect(html).toMatch(
      new RegExp(
        `property="og:description"[\\s\\S]*?content="${RIVIERA_PUBLIC_DESCRIPTION}"`
      )
    );
    expect(html).toMatch(
      new RegExp(
        `property="twitter:description"[\\s\\S]*?content="${RIVIERA_PUBLIC_DESCRIPTION}"`
      )
    );
    expect(html).toMatch(/property="twitter:card" content="summary"/);
    expect(html).toMatch(/rel="icon"/);
    expect(html).toContain("apple-touch-icon-180.png");
    expect(html).not.toMatch(/Apple Wallet|Google Wallet/i);
    expect(manifest.name).toBe(RIVIERA_PUBLIC_TITLE);
    expect(manifest.description).toBe(RIVIERA_PUBLIC_DESCRIPTION);
    expect(html).not.toMatch(/sw-unregister\.js/);
  });

  it("al cargar solo retira las cachés heredadas de Riviera Open", async () => {
    const remove = jest.fn().mockResolvedValue(true);
    const events: Record<string, () => void> = {};
    const window = {
      addEventListener(name: string, callback: () => void) {
        events[name] = callback;
      },
      caches: {
        keys: async () => ["riviera-open-v1", "otra", "x-riviera-open-v2", "riviera-open-v3"],
        delete: remove,
      },
    };
    runInNewContext(scope, { window, document: { querySelectorAll: () => [] }, navigator: {} });
    expect(remove).not.toHaveBeenCalled();
    events.load();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(remove.mock.calls).toEqual([["riviera-open-v1"], ["riviera-open-v3"]]);
    expect(legacy).not.toMatch(/caches\./);
  });

  it("preserva solo la instalación de Riviera Card durante la limpieza de ambos scripts", async () => {
    for (const source of [scope, legacy]) {
      const origin = "https://test.example";
      const events: Record<string, () => void> = {};
      const removeChild = jest.fn();
      const unregister = jest.fn();
      const win = {
        location: {origin, pathname:"/mi-riviera-card/RIV-00000000"},
        addEventListener(name:string, f:()=>void) { events[name]=f; },
      };
      const link = { getAttribute:()=>"/api/wallet?manifest=RIV-00000000", parentNode:{removeChild} };
      const serviceWorker = {getRegistrations:async()=>[
        {scope:origin+"/mi-riviera-card/",unregister}, {scope:origin+"/",unregister}
      ]};
      runInNewContext(source,{window:win,document:{querySelectorAll:()=>[link]},navigator:{serviceWorker}});
      events.load();
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      expect(removeChild).not.toHaveBeenCalled();
      expect(unregister).toHaveBeenCalledTimes(1);
    }
  });

  it("no toca sesión ni registro de service worker", () => {
    for (const source of [scope, legacy]) {
      expect(source).not.toMatch(/localStorage/);
      expect(source).not.toMatch(/document\.cookie/);
      expect(source).not.toMatch(/serviceWorker\.register/);
      expect(source).not.toMatch(/signOut/);
      expect(source).toMatch(/serviceWorker" in navigator/);
      expect(source).toMatch(/catch \(e\) \{\}/);
    }
  });
});
