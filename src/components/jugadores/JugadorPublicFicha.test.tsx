/**
 * @jest-environment jsdom
 *
 * Regresiones del incidente de rendimiento 2026-08-05 (ficha pública de
 * jugador tardando 15s+):
 *  1. Una carga colgada debe terminar en un error con reintento, nunca en
 *     el skeleton para siempre (withTimeout).
 *  2. Una falla en la derivación de datos secundarios (últimos resultados /
 *     stats) no debe dejar la ficha completa en blanco -- el nombre,
 *     ranking y puntos ya cargados deben seguir visibles.
 */
import React from "react";
import "@testing-library/jest-dom";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getPublicPlayerProfileData } from "../../lib/rivieraJugadores/getPublicPlayerProfileData";
import { prefetchOrganizerDisplayNames } from "../../lib/rivieraJugadores/grantedRankingDisplay";
import { rememberOrganizerDisplayName } from "../../lib/organizer/organizerDisplayName";
import { JugadorPublicFicha } from "./JugadorPublicFicha";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

jest.mock("../../lib/rivieraJugadores/getPublicPlayerProfileData", () => ({
  getPublicPlayerProfileData: jest.fn(),
}));

jest.mock("../../lib/rivieraJugadores/grantedRankingDisplay", () => ({
  ...jest.requireActual("../../lib/rivieraJugadores/grantedRankingDisplay"),
  prefetchOrganizerDisplayNames: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../contexts/UserContext", () => ({
  useUser: () => ({ user: null }),
}));

jest.mock("../../club-experience", () => ({
  ClubExperienceScope: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  getOrganizerCelebrateTagline: () => "¡Gracias por jugar!",
}));

// Componentes pesados de la sección de éxito: stubs mínimos -- esta suite
// prueba resiliencia de carga/errores de JugadorPublicFicha, no el detalle
// visual de cada hijo (ya cubierto por sus propias pruebas).
jest.mock("./JugadorPuntosBreakdown", () => ({
  JugadorPuntosBreakdown: () => <div data-testid="puntos-breakdown" />,
}));
jest.mock("./JugadorPublicHistorial", () => ({
  JugadorPublicHistorial: () => <div data-testid="historial" />,
}));
jest.mock("./RatingNivel", () => ({
  RatingNivel: () => <div data-testid="rating-nivel" />,
}));
jest.mock("./JugadorPublicFichaAside", () => ({
  JugadorPublicFichaAside: () => <div data-testid="ficha-aside" />,
  JugadorPublicRecentResults: ({
    recent,
  }: {
    recent: unknown[];
  }) => <div data-testid="recent-results">{recent.length}</div>,
}));
jest.mock("./JugadorRedesPublicas", () => ({
  JugadorRedesPublicas: () => null,
}));
jest.mock("../wallet/PlayerWallet", () => ({
  __esModule: true,
  default: ({
    rivieraId,
    variant,
  }: {
    rivieraId: string;
    variant?: string;
  }) => (
    <div data-testid="player-wallet-editorial" data-variant={variant}>
      {rivieraId}
    </div>
  ),
}));

const mockGetProfile = getPublicPlayerProfileData as jest.Mock;

function jugador(
  overrides: Partial<RivieraJugadorWithStats> = {}
): RivieraJugadorWithStats {
  return {
    id: "j1",
    nombre: "Luis Miguel",
    slug: "luis-miguel",
    categoria: "5ta_fuerza",
    genero: "M",
    organizador_id: "org-1",
    estado: "activo",
    visible_publico: true,
    rating: 3,
    rating_partidos: 10,
    rating_fiabilidad: 0.4,
    ...overrides,
  } as RivieraJugadorWithStats;
}

function profileFixture(
  overrides: Partial<ReturnType<typeof buildProfile>> = {}
) {
  return { ...buildProfile(), ...overrides };
}

function buildProfile() {
  return {
    jugador: jugador(),
    identity: { homeOrganizadorId: "org-1" } as never,
    viewingOrgId: "org-1",
    hasOrgContext: true,
    localRankingPos: 5,
    historialGlobal: [],
    historialMain: [],
    historialOtrosClubes: [],
    historialRating: [],
    career: {} as never,
  };
}

const mockPrefetchNames = prefetchOrganizerDisplayNames as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  // CRA jest config trae resetMocks:true -- hay que volver a fijar el valor
  // resuelto en cada test (mismo motivo que en concedidoClubView.test.ts).
  mockPrefetchNames.mockResolvedValue(undefined);
});

describe("JugadorPublicFicha — resiliencia de carga (incidente 2026-08-05)", () => {
  it("muestra el skeleton mientras la carga está en vuelo (nunca pantalla en blanco sin aviso)", async () => {
    mockGetProfile.mockImplementation(() => new Promise(() => {})); // nunca resuelve en este test

    render(<JugadorPublicFicha slug="luis-miguel" />);

    expect(screen.getByLabelText("Cargando jugador")).toBeInTheDocument();
    // El techo real de espera (withTimeout, 20s) ya se prueba de forma
    // aislada y rápida (con fake timers) en src/lib/async/withTimeout.test.ts
    // -- no se re-espera acá para no volver esta suite lenta.
  });

  it("reintentar tras un error vuelve a llamar a getPublicPlayerProfileData", async () => {
    mockGetProfile.mockRejectedValueOnce({
      code: "PGRST301",
      message: "JWT expired",
    });
    mockGetProfile.mockResolvedValueOnce(profileFixture());

    render(<JugadorPublicFicha slug="luis-miguel" />);

    const retry = await screen.findByRole("button", { name: "Reintentar" });
    expect(screen.getByText(/JWT expired/)).toBeInTheDocument();
    expect(screen.queryByText("[object Object]")).not.toBeInTheDocument();

    await userEvent.click(retry);

    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });
    expect(mockGetProfile).toHaveBeenCalledTimes(2);
  });

  it("falla al derivar datos secundarios no deja la ficha en blanco: nombre y ranking se ven igual", async () => {
    // historialMain con una fila que rompe la derivación de historialItems
    // (participacionToHistorialItem espera .fecha string válido) --
    // confirma que el try/catch de la derivación degrada esa sección sola.
    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        historialMain: [
          { fecha: undefined } as never,
        ],
      })
    );

    render(<JugadorPublicFicha slug="luis-miguel" />);

    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });
    // Ranking y aside (datos "críticos") se ven aunque el historial secundario
    // haya tenido un dato corrupto.
    expect(screen.getByText(/#5/)).toBeInTheDocument();
    expect(screen.getByTestId("ficha-aside")).toBeInTheDocument();
  });

  it("no llama a getPublicPlayerProfileData más de una vez por carga (sin duplicados)", async () => {
    mockGetProfile.mockResolvedValueOnce(profileFixture());
    render(<JugadorPublicFicha slug="luis-miguel" />);
    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });
    expect(mockGetProfile).toHaveBeenCalledTimes(1);
    expect(prefetchOrganizerDisplayNames).toHaveBeenCalledTimes(1);
  });

  it("no muestra botón superior redundante de Ranking y abre el ranking del club desde Rankings del jugador", async () => {
    rememberOrganizerDisplayName("padelito-org", "Padelito Warehouse");
    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        jugador: jugador({
          organizador_id: "padelito-org",
          genero: "M",
          pointsBreakdown: {
            currentClubPoints: 320,
            careerTotalAllClubs: 320,
            officialGlobalPoints: 320,
            pointsByClub: [
              {
                organizador_id: "padelito-org",
                club_name: "Padelito Warehouse",
                points: 320,
              },
            ],
          },
        }),
        identity: { homeOrganizadorId: "padelito-org" } as never,
        viewingOrgId: undefined as unknown as string,
        hasOrgContext: false,
      })
    );

    render(<JugadorPublicFicha rivieraId="RIV-00000507" />);

    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });

    // No debe existir barra superior "← Ranking ..." encima de la ficha
    expect(screen.queryByRole("navigation", { name: "Navegación del perfil" })).toBeNull();

    const dir = screen.getByRole("region", { name: "Rankings del jugador por club" });
    await userEvent.click(
      within(dir).getByRole("button", { name: /Ranking Padelito Warehouse/i })
    );

    expect(window.location.pathname).toBe("/ranking/o/padelito-org/varonil");
  });

  it("sin fotografía muestra el isotipo de Riviera Open y no las iniciales", async () => {
    mockGetProfile.mockResolvedValueOnce(profileFixture());
    render(<JugadorPublicFicha slug="luis-miguel" />);
    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });
    expect(screen.getByTestId("jugador-photo-fallback-mark")).toHaveAttribute(
      "src",
      "/riviera-open-isotipo-white.png"
    );
    expect(screen.queryByText("LM")).not.toBeInTheDocument();
    expect(screen.queryByText("Sin fotografía")).not.toBeInTheDocument();
  });

  it("muestra claramente el club de origen del jugador en el hero si tiene nombre válido", async () => {
    rememberOrganizerDisplayName("org-1", "Hackpadel");
    mockGetProfile.mockResolvedValueOnce(profileFixture());

    render(<JugadorPublicFicha slug="luis-miguel" />);

    await waitFor(() => {
      expect(screen.getByText("Luis Miguel")).toBeInTheDocument();
    });

    const homeClubBadge = screen.getByLabelText("Club: Hackpadel");
    expect(homeClubBadge).toBeInTheDocument();
    expect(homeClubBadge).toHaveTextContent("Club: Hackpadel");
  });

  it("coloca el badge de Ranking y Riviera ID en la barra superior fuera de la fotografía para no tapar rostros", async () => {
    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        jugador: jugador({
          nombre: "Ignacio Ceron",
          riviera_id: "RIV-00000587",
          foto_url: "https://cdn.example.com/ignacio.jpg",
          rating: 2.91,
        }),
        localRankingPos: 24,
      })
    );

    render(<JugadorPublicFicha slug="luis-miguel" />);

    await waitFor(() => {
      expect(screen.getByAltText("Foto de Ignacio Ceron")).toBeInTheDocument();
    });

    const topbar = screen.getByTestId("ficha-hero-card-topbar");
    const media = screen.getByTestId("ficha-hero-media");
    expect(within(topbar).getByText("#24")).toBeInTheDocument();
    expect(within(topbar).getByText("RIV-00000587")).toBeInTheDocument();
    expect(within(media).queryByText("#24")).not.toBeInTheDocument();
    expect(within(media).queryByLabelText(/Ranking/i)).not.toBeInTheDocument();
  });

  it("muestra el club de registro primero con badge 'Club de registro' y luego los demás clubes con enlace directo", async () => {
    rememberOrganizerDisplayName("org-padelito", "Padelito Warehouse");
    rememberOrganizerDisplayName("org-ro", "Riviera Open");
    rememberOrganizerDisplayName("org-hack", "Hack Pádel");

    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        jugador: jugador({
          id: "j-multi",
          nombre: "Yusuke",
          organizador_id: "org-padelito",
          riviera_id: "RIV-00000046",
          pointsBreakdown: {
            currentClubPoints: 375,
            careerTotalAllClubs: 765,
            officialGlobalPoints: 765,
            pointsByClub: [
              { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 375 },
              { organizador_id: "org-ro", club_name: "Riviera Open", points: 240 },
              { organizador_id: "org-hack", club_name: "Hack Pádel", points: 150 },
            ],
          },
        }),
        identity: { homeOrganizadorId: "org-ro" } as never,
        viewingOrgId: "org-padelito",
        hasOrgContext: true,
        localRankingPos: 7,
      })
    );

    render(<JugadorPublicFicha slug="yusuke" />);

    await waitFor(() => {
      expect(screen.getByText("Rankings del jugador")).toBeInTheDocument();
    });

    const dir = screen.getByRole("region", { name: "Rankings del jugador por club" });
    expect(within(dir).getByText("3 clubes")).toBeInTheDocument();

    const clubButtons = within(dir).getAllByRole("button");
    expect(within(clubButtons[0]).getByText("Ranking Riviera Open")).toBeInTheDocument();
    expect(within(clubButtons[0]).getByText("Club de registro")).toBeInTheDocument();
    expect(within(clubButtons[1]).getByText("Ranking Padelito Warehouse")).toBeInTheDocument();
    expect(within(clubButtons[2]).getByText("Ranking Hack Pádel")).toBeInTheDocument();

    await userEvent.click(clubButtons[2]);
    expect(window.location.pathname).toBe("/ranking/o/org-hack/varonil");
  });

  it("al ingresar por Riviera ID mantiene al jugador en su perfil sin redirecciones forzadas", async () => {
    window.history.pushState({}, "", "/ranking/jugador/RIV-00000011");
    rememberOrganizerDisplayName("org-ro", "Riviera Open");
    rememberOrganizerDisplayName("org-padelito", "Padelito Warehouse");

    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        jugador: jugador({
          id: "j-nevyl",
          nombre: "Nevyl",
          organizador_id: "org-ro",
          riviera_id: "RIV-00000011",
          pointsBreakdown: {
            currentClubPoints: -570,
            careerTotalAllClubs: 315,
            officialGlobalPoints: 885,
            pointsByClub: [
              { organizador_id: "org-padelito", club_name: "Padelito Warehouse", points: 885 },
              { organizador_id: "org-ro", club_name: "Riviera Open", points: -570 },
            ],
          },
        }),
        identity: { homeOrganizadorId: "org-ro", rivieraId: "RIV-00000011" } as never,
        viewingOrgId: undefined as unknown as string,
        hasOrgContext: false,
        localRankingPos: 136,
      })
    );

    render(<JugadorPublicFicha rivieraId="RIV-00000011" />);

    await waitFor(() => {
      expect(screen.getByText("Nevyl")).toBeInTheDocument();
    });

    // Cero redirecciones forzadas: permanece en su ficha por Riviera ID
    expect(window.location.pathname).toBe("/ranking/jugador/RIV-00000011");

    const dir = screen.getByRole("region", { name: "Rankings del jugador por club" });
    const clubButtons = within(dir).getAllByRole("button");
    expect(within(clubButtons[0]).getByText("Ranking Riviera Open")).toBeInTheDocument();
    expect(within(clubButtons[0]).getByText("Club de registro")).toBeInTheDocument();
    expect(within(clubButtons[1]).getByText("Ranking Padelito Warehouse")).toBeInTheDocument();
  });

  it("muestra estado limpio 'Sin clasificación activa aún' cuando no tiene puntos en ningún club", async () => {
    mockGetProfile.mockResolvedValueOnce(
      profileFixture({
        jugador: jugador({
          id: "j-empty",
          organizador_id: "org-1",
          stats: {
            jugador_id: "j-empty",
            total_partidos: 0,
            victorias: 0,
            derrotas: 0,
            empates: 0,
            participaciones_solo: 0,
            pct_victorias: 0,
            total_retas: 0,
            total_torneos_express: 0,
            total_ligas: 0,
            total_americanos: 0,
            sets_favor_total: 0,
            sets_contra_total: 0,
            racha_actual: "",
            ultima_actividad: null,
            puntos_totales: 0,
            updated_at: "",
          },
        }),
        viewingOrgId: undefined,
        hasOrgContext: false,
        localRankingPos: undefined,
      })
    );

    render(<JugadorPublicFicha slug="nuevo" />);

    await waitFor(() => {
      expect(screen.getByText("Sin clasificación activa aún")).toBeInTheDocument();
    });
  });

  it("monta Riviera Privileges de inmediato en variante editorial al tener hero sin esperar detailLoading", async () => {
    const prevM = process.env.REACT_APP_RIVIERA_MEMBERSHIPS;
    const prevW = process.env.REACT_APP_RIVIERA_WALLET;
    process.env.REACT_APP_RIVIERA_MEMBERSHIPS = "true";
    process.env.REACT_APP_RIVIERA_WALLET = "true";
    try {
      mockGetProfile.mockImplementationOnce(
        ({ onHeroReady }: { onHeroReady?: (j: RivieraJugadorWithStats) => void }) => {
          onHeroReady?.(
            jugador({
              id: "j-instant",
              nombre: "Nevyl",
              riviera_id: "RIV-00000002",
            })
          );
          // Simula que el historial/carrera sigue en vuelo (detailLoading = true).
          return new Promise(() => {});
        }
      );

      render(<JugadorPublicFicha rivieraId="RIV-00000002" />);

      const wallet = await screen.findByTestId("player-wallet-editorial");
      expect(wallet).toHaveTextContent("RIV-00000002");
      expect(wallet).toHaveAttribute("data-variant", "editorial");
    } finally {
      if (prevM === undefined) delete process.env.REACT_APP_RIVIERA_MEMBERSHIPS;
      else process.env.REACT_APP_RIVIERA_MEMBERSHIPS = prevM;
      if (prevW === undefined) delete process.env.REACT_APP_RIVIERA_WALLET;
      else process.env.REACT_APP_RIVIERA_WALLET = prevW;
    }
  });

  it("reserva el skeleton dark editorial mientras detailLoading resuelve el riviera_id (sin CLS)", async () => {
    const prevM = process.env.REACT_APP_RIVIERA_MEMBERSHIPS;
    const prevW = process.env.REACT_APP_RIVIERA_WALLET;
    process.env.REACT_APP_RIVIERA_MEMBERSHIPS = "true";
    process.env.REACT_APP_RIVIERA_WALLET = "true";
    try {
      mockGetProfile.mockImplementationOnce(
        ({ onHeroReady }: { onHeroReady?: (j: RivieraJugadorWithStats) => void }) => {
          onHeroReady?.(
            jugador({
              id: "j-slug-only",
              nombre: "Jugador Slug",
              riviera_id: undefined,
            })
          );
          return new Promise(() => {});
        }
      );

      render(<JugadorPublicFicha slug="jugador-slug" />);

      expect(
        await screen.findByTestId("riviera-card-skeleton")
      ).toBeInTheDocument();
    } finally {
      if (prevM === undefined) delete process.env.REACT_APP_RIVIERA_MEMBERSHIPS;
      else process.env.REACT_APP_RIVIERA_MEMBERSHIPS = prevM;
      if (prevW === undefined) delete process.env.REACT_APP_RIVIERA_WALLET;
      else process.env.REACT_APP_RIVIERA_WALLET = prevW;
    }
  });
});
