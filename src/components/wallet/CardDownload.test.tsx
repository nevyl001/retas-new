import "@testing-library/jest-dom";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CardDownload, buildCardFilename } from "./CardDownload";
import { Membership, type Entitlement, type View } from "./Membership";
import PlayerWallet from "./PlayerWallet";
import { request } from "./client";

jest.mock("../../lib/supabaseClient", () => ({ supabase: {} }));
jest.mock("./client", () => ({
  ...jest.requireActual("./client"),
  request: jest.fn(),
}));

const api = request as jest.Mock;

const baseState: Entitlement = {
  selected: true,
  price: 99,
  plan: "BLACK",
  quota: 30,
  remaining: 25,
  used: 5,
  today: "2030-02-01",
  asOf: "2030-02-01T12:00:00Z",
  reset: "2030-03-01",
  notifications: true,
  limits: { ID: 10, BLACK: 30 },
  payments: true,
  gift: false,
  hadGift: false,
  giftEnd: null,
  paidEnd: "2030-06-01T00:00:00Z",
  pending: null,
};

function makeView(overrides: {
  state?: Partial<Entitlement>;
  card?: Partial<View["card"]>;
} = {}): View {
  return {
    state: { ...baseState, ...overrides.state },
    card: {
      name: "Jugador Prueba",
      rid: "RIV-00000011",
      category: "5ta fuerza",
      ranking: "#12",
      level: "3.45",
      branch: "Varonil",
      photo: "data:image/jpeg;base64,dGVzdA==",
      color: "#121212",
      points: 450,
      qr: "RO2.token",
      deadline: Date.now() + 90000,
      url: "/ranking/jugador/RIV-00000011",
      matches: 18,
      registration: { name: "Padelito Warehouse", position: 3 },
      ...overrides.card,
    },
  };
}

function mockCanvasEnvironment(options?: {
  brokenSrcs?: string[];
  photoWidth?: number;
  photoHeight?: number;
  rejectRelativeColor?: boolean;
}) {
  const broken = new Set(options?.brokenSrcs || []);
  const drawCalls: Array<{
    src: string;
    args: number[];
  }> = [];
  const textCalls: string[] = [];
  const fillStylesUsed: string[] = [];
  const downloads: Array<{ download: string; href: string }> = [];

  let currentFill = "#000000";
  const ctx = {
    get fillStyle() {
      return currentFill;
    },
    set fillStyle(val: string) {
      if (
        options?.rejectRelativeColor &&
        typeof val === "string" &&
        val.includes("hsl(from")
      ) {
        return;
      }
      if (typeof val === "string" && val.trim()) {
        currentFill = val;
        fillStylesUsed.push(val);
      }
    },
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left" as CanvasTextAlign,
    save: jest.fn(),
    restore: jest.fn(),
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    lineTo: jest.fn(),
    quadraticCurveTo: jest.fn(),
    closePath: jest.fn(),
    clip: jest.fn(),
    fill: jest.fn(),
    stroke: jest.fn(),
    fillRect: jest.fn(),
    fillText: jest.fn((text: string) => {
      textCalls.push(String(text));
    }),
    drawImage: jest.fn((img: { src?: string }, ...args: number[]) => {
      drawCalls.push({ src: img?.src || "", args });
    }),
  };

  const getContextSpy = jest
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D);
  const toBlobSpy = jest
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation((cb) => {
      cb(new Blob(["png-bytes"], { type: "image/png" }));
    });

  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => "blob:privileges-test");
  URL.revokeObjectURL = jest.fn();

  const clickSpy = jest
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ download: this.download, href: this.href });
    });

  const OriginalImage = global.Image;
  class FakeImage {
    srcValue = "";
    crossOrigin = "";
    width = 500;
    height = 500;
    naturalWidth = 500;
    naturalHeight = 500;
    complete = false;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;

    get src() {
      return this.srcValue;
    }

    set src(value: string) {
      this.srcValue = value;
      if (value.startsWith("data:image/")) {
        this.width = options?.photoWidth ?? 600;
        this.height = options?.photoHeight ?? 900;
        this.naturalWidth = this.width;
        this.naturalHeight = this.height;
      }
      Promise.resolve().then(() => {
        if (broken.has(value)) {
          this.onerror?.();
        } else {
          this.complete = true;
          this.onload?.();
        }
      });
    }

    decode() {
      return Promise.resolve();
    }
  }
  (global as unknown as { Image: typeof Image }).Image =
    FakeImage as unknown as typeof Image;

  return {
    drawCalls,
    textCalls,
    fillStylesUsed,
    downloads,
    cleanup() {
      getContextSpy.mockRestore();
      toBlobSpy.mockRestore();
      clickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      (global as unknown as { Image: typeof Image }).Image = OriginalImage;
    },
  };
}

describe("CardDownload y resiliencia de Riviera Privileges", () => {
  beforeEach(() => {
    api.mockReset().mockResolvedValue({ items: [] });
    HTMLDialogElement.prototype.scrollTo = jest.fn();
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
  });

  test("genera nombres de archivo únicos por plan y Riviera ID", () => {
    expect(buildCardFilename("BLACK", "RIV-00000011")).toBe(
      "Riviera-Black-RIV-00000011.png",
    );
    expect(buildCardFilename("ID", "RIV-00000011")).toBe(
      "Riviera-Essential-RIV-00000011.png",
    );
  });

  test("encuadra la foto desde top-center, aplica colores fallback seguros y descarga con RIV-ID", async () => {
    const env = mockCanvasEnvironment({
      photoWidth: 600,
      photoHeight: 900,
      rejectRelativeColor: true,
    });
    const styleSpy = jest
      .spyOn(window, "getComputedStyle")
      .mockReturnValue({
        getPropertyValue: (prop: string) =>
          prop === "--night"
            ? "hsl(from #15191f h 0% 6%)"
            : prop === "--snow"
              ? "hsl(from #ffffff h 0% 100%)"
              : "",
      } as CSSStyleDeclaration);

    try {
      render(<CardDownload view={makeView({ card: { ranking: null } })} />);
      fireEvent.click(
        screen.getByRole("button", { name: "Descargar copia identificativa" }),
      );

      expect(
        await screen.findByText("Imagen descargada en tu dispositivo."),
      ).toBeInTheDocument();
      expect(env.downloads).toEqual([
        {
          download: "Riviera-Black-RIV-00000011.png",
          href: "blob:privileges-test",
        },
      ]);

      // Encuadre retrato 4:5 superior centrado (sy = 0) para foto vertical 600x900
      const photoDraw = env.drawCalls.find((c) =>
        c.src.startsWith("data:image/jpeg"),
      );
      expect(photoDraw).toBeDefined();
      expect(photoDraw?.args.slice(0, 4)).toEqual([0, 0, 600, 750]);

      // Nunca dibuja "null" en el ranking y usa colores fallback válidos
      expect(env.textCalls.some((t) => t.includes("null"))).toBe(false);
      expect(
        env.textCalls.some((t) => t.includes("Ranking nacional · Sin ranking")),
      ).toBe(true);
      expect(env.fillStylesUsed).toContain("#0f0f0f");
      expect(env.fillStylesUsed).toContain("#ffffff");
    } finally {
      styleSpy.mockRestore();
      env.cleanup();
    }
  });

  test("si la foto falla al cargar, usa el isotipo oficial como fallback sin romper la descarga", async () => {
    const brokenPhoto = "data:image/jpeg;base64,BROKEN";
    const env = mockCanvasEnvironment({ brokenSrcs: [brokenPhoto] });
    try {
      render(<CardDownload view={makeView({ card: { photo: brokenPhoto } })} />);
      fireEvent.click(
        screen.getByRole("button", { name: "Descargar copia identificativa" }),
      );

      expect(
        await screen.findByText("Imagen descargada en tu dispositivo."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
      // Dibuja el isotipo en encabezado y como fallback oficial dentro del marco de retrato
      const isotipoDraws = env.drawCalls.filter(
        (c) => c.src === "/riviera-open-isotipo-white.png",
      );
      expect(isotipoDraws.length).toBe(2);
    } finally {
      env.cleanup();
    }
  });

  test("en móvil con Web Share API ignora cancelación del usuario y no muestra error falso", async () => {
    const env = mockCanvasEnvironment();
    const origUA = navigator.userAgent;
    const origShare = navigator.share;
    const origCanShare = navigator.canShare;
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      configurable: true,
    });
    const abortErr = new Error("cancelled");
    abortErr.name = "AbortError";
    Object.defineProperty(navigator, "canShare", {
      value: jest.fn(() => true),
      configurable: true,
    });
    Object.defineProperty(navigator, "share", {
      value: jest.fn().mockRejectedValue(abortErr),
      configurable: true,
    });

    try {
      render(<CardDownload view={makeView()} />);
      fireEvent.click(
        screen.getByRole("button", { name: "Descargar copia identificativa" }),
      );
      await waitFor(() => {
        expect(
          screen.getByRole("button", { name: "Descargar copia identificativa" }),
        ).toBeEnabled();
      });
      expect(screen.queryByRole("alert")).toBeNull();
      expect(env.downloads).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        value: origUA,
        configurable: true,
      });
      Object.defineProperty(navigator, "share", {
        value: origShare,
        configurable: true,
      });
      Object.defineProperty(navigator, "canShare", {
        value: origCanShare,
        configurable: true,
      });
      env.cleanup();
    }
  });

  test("Membership sustituye la foto rota del titular por el isotipo oficial mediante onError", async () => {
    const view = makeView();
    render(<Membership view={view} run={jest.fn()} busy={false} />);

    expect(screen.getByLabelText("Credencial Riviera BLACK")).toHaveClass("rm-black");
    expect(screen.getByText("Check-ins: 5 / 30")).toBeInTheDocument();
    expect(screen.getByText("25 disponibles")).toBeInTheDocument();
    const photo = screen.getByAltText("Foto del titular");
    fireEvent.error(photo);
    expect(screen.queryByAltText("Foto del titular")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Privileges" }));
    expect(await screen.findByText("Pertenecer tiene sus privilegios.")).toBeInTheDocument();
    expect(screen.queryByText(/Estamos preparando nuevas experiencias/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mi tarjeta" }));
    expect(
      screen.getByAltText("Isotipo oficial de Riviera Open"),
    ).toHaveAttribute("src", "/riviera-open-isotipo-white.png");
  });

  test("PlayerWallet limpia estado previo al cambiar de rivieraId sin mostrar datos obsoletos", async () => {
    api
      .mockResolvedValueOnce({ active: true })
      .mockResolvedValueOnce({ active: false });

    const { rerender } = render(<PlayerWallet rivieraId="RIV-00000011" />);
    expect(
      await screen.findByRole("button", { name: "Ingresar a Mi Espacio" }),
    ).toBeInTheDocument();

    rerender(<PlayerWallet rivieraId="RIV-00000022" />);
    expect(
      await screen.findByRole("button", { name: "Obtener mi Riviera Privileges" }),
    ).toBeInTheDocument();
    expect(api).toHaveBeenCalledWith({
      action: "status",
      rivieraId: "RIV-00000022",
    });
  });
});
