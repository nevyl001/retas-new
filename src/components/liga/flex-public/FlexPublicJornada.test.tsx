/* eslint-disable testing-library/no-container, testing-library/no-node-access */
import React from "react";
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { LigaDetalle } from "../../../lib/liga/types";
import {
  computeFlexJornadaProvisionalStandings,
  FlexPublicJornada,
  resolveFlexCourtsGridVariant,
} from "./FlexPublicJornada";
import * as flexPublicConvocatoriaModule from "../../../lib/ligaFlex/flexPublicConvocatoria";
import * as convocatoriaViewModule from "./FlexPublicConvocatoria";

const mockLoadFlexLeague = jest.fn();
const mockResolveProfiles = jest.fn();
const mockGetLigaById = jest.fn();

jest.mock("../../../hooks/useLigaRealtime", () => ({ useLigaRealtime: jest.fn() }));

jest.mock("../../../services/ligaService", () => ({
  ...jest.requireActual("../../../services/ligaService"),
  getLigaById: (...args: unknown[]) => mockGetLigaById(...args),
}));

jest.mock("../../../services/ligaFlexService", () => ({
  loadFlexLeague: (...args: unknown[]) => mockLoadFlexLeague(...args),
}));

jest.mock("../../../lib/liga/publicParejaAvatars", () => ({
  resolveLigaJugadorPublicProfiles: (...args: unknown[]) =>
    mockResolveProfiles(...args),
}));

jest.mock("../../../club-experience", () => ({
  ClubExperienceScope: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  PublicEventBrandIdentity: () => <div data-testid="brand-identity" />,
  PublicEventNeutralLoading: ({ message }: { message?: string }) => (
    <div>{message}</div>
  ),
  PublicScopedBrandGate: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  useOrganizerDisplayName: () => "Club Test",
}));

function buildMockDetalle(opts?: {
  round1Scored?: boolean;
  jornadaCompleted?: boolean;
}): LigaDetalle {
  const players = Array.from({ length: 12 }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `p${n}`,
      nombre: `Jugador ${n}`,
      email: null,
      telefono: null,
      genero: null,
      nivel: null,
      estado: "activo" as const,
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
    };
  });

  const parejas = [
    // Ronda 1
    {
      id: "par-r1-c1-a",
      jornada_id: "j1",
      jugador1_id: "p1",
      jugador2_id: "p2",
      jugador1: players[0],
      jugador2: players[1],
    },
    {
      id: "par-r1-c1-b",
      jornada_id: "j1",
      jugador1_id: "p3",
      jugador2_id: "p4",
      jugador1: players[2],
      jugador2: players[3],
    },
    {
      id: "par-r1-c2-a",
      jornada_id: "j1",
      jugador1_id: "p5",
      jugador2_id: "p6",
      jugador1: players[4],
      jugador2: players[5],
    },
    {
      id: "par-r1-c2-b",
      jornada_id: "j1",
      jugador1_id: "p7",
      jugador2_id: "p8",
      jugador1: players[6],
      jugador2: players[7],
    },
    {
      id: "par-r1-c3-a",
      jornada_id: "j1",
      jugador1_id: "p9",
      jugador2_id: "p10",
      jugador1: players[8],
      jugador2: players[9],
    },
    {
      id: "par-r1-c3-b",
      jornada_id: "j1",
      jugador1_id: "p11",
      jugador2_id: "p12",
      jugador1: players[10],
      jugador2: players[11],
    },
  ];

  const r1Scored = Boolean(opts?.round1Scored);

  const partidos = [
    {
      id: "m-r1-c1",
      jornada_id: "j1",
      ronda: 1,
      cancha: 1,
      pareja1_id: "par-r1-c1-a",
      pareja2_id: "par-r1-c1-b",
      score_pareja1: r1Scored ? 6 : null,
      score_pareja2: r1Scored ? 2 : null,
      estado: r1Scored ? ("completed" as const) : ("in_progress" as const),
      created_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "m-r1-c2",
      jornada_id: "j1",
      ronda: 1,
      cancha: 2,
      pareja1_id: "par-r1-c2-a",
      pareja2_id: "par-r1-c2-b",
      score_pareja1: r1Scored ? 6 : null,
      score_pareja2: r1Scored ? 4 : null,
      estado: r1Scored ? ("completed" as const) : ("in_progress" as const),
      created_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "m-r1-c3",
      jornada_id: "j1",
      ronda: 1,
      cancha: 3,
      pareja1_id: "par-r1-c3-a",
      pareja2_id: "par-r1-c3-b",
      score_pareja1: r1Scored ? 5 : null,
      score_pareja2: r1Scored ? 3 : null,
      estado: r1Scored ? ("completed" as const) : ("in_progress" as const),
      created_at: "2026-11-01T00:00:00Z",
    },
    {
      id: "m-r2-c1",
      jornada_id: "j1",
      ronda: 2,
      cancha: 1,
      pareja1_id: "par-r1-c1-a",
      pareja2_id: "par-r1-c2-b",
      score_pareja1: null,
      score_pareja2: null,
      estado: "upcoming" as const,
      created_at: "2026-11-01T00:00:00Z",
    },
  ];

  return {
    id: "liga-flex-1",
    nombre: "Riviera Flex League Test",
    estado: "in_progress",
    modalidad: "flex_league",
    vueltas: 1,
    organizador_id: "org-1",
    canchas_disponibles: 3,
    fecha_inicio: "2026-11-23",
    fecha_fin: null,
    created_at: "2026-11-01T00:00:00Z",
    jugadores: players,
    inscripciones: players.map((p, i) => ({
      id: `ins-${i + 1}`,
      liga_id: "liga-flex-1",
      jugador_id: p.id,
      puntos: 0,
      jugador: p,
      created_at: "2026-11-01T00:00:00Z",
    })),
    equipos: [],
    jornadas: [
      {
        id: "j1",
        liga_id: "liga-flex-1",
        numero: 1,
        fecha: "2026-11-23",
        estado: opts?.jornadaCompleted ? "completed" : "in_progress",
        created_at: "2026-11-01T00:00:00Z",
        parejas,
        partidos,
      },
    ],
  };
}

describe("FlexPublicJornada — Jornada Pública Riviera Flex League", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.history.replaceState(null, "", "/public/liga/liga-flex-1/jornada/1");
    const profiles: Record<string, { fotoUrl: string | null; rivieraId: string }> = {};
    for (let i = 1; i <= 12; i += 1) {
      profiles[`p${i}`] = {
        fotoUrl: null,
        rivieraId: `RIV-${String(i).padStart(8, "0")}`,
      };
    }
    mockResolveProfiles.mockResolvedValue(profiles);
    mockGetLigaById.mockResolvedValue(undefined);
  });

  it("refresca marcadores y salta a la ronda nueva sin recargar la página", async () => {
    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [
        {
          jornadaId: "j1", ligaId: "liga-flex-1", canchas: 3, rondas: 5, duracionRondaMin: 20,
          descansoMin: 3, horaInicio: "18:00", horaFin: "20:00", seed: 101,
          programacionEstado: "confirmada", advertencia: null, esFinal: false, calidad: null,
        },
      ],
      participantes: { j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`) },
      posiciones: [],
      honores: null,
    });
    mockGetLigaById.mockResolvedValue(buildMockDetalle({ round1Scored: true }));

    render(<FlexPublicJornada detalle={buildMockDetalle({ round1Scored: false })} numero={1} />);

    await waitFor(() => {
      expect(screen.getByText("RONDA 02")).toBeInTheDocument();
    });
    expect(mockGetLigaById).toHaveBeenCalledWith("liga-flex-1", true);
    expect(screen.queryByText("RONDA 01")).toBeNull();
  });

  it("aunque se esté viendo una ronda anterior, salta a la ronda nueva al generarse", async () => {
    const scoredRound1 = buildMockDetalle({ round1Scored: true });
    const nextRound = buildMockDetalle({ round1Scored: true });
    const jornada = nextRound.jornadas[0]!;
    jornada.partidos = [
      ...(jornada.partidos ?? []).map((partido) =>
        partido.ronda === 2
          ? {
              ...partido,
              score_pareja1: 6,
              score_pareja2: 1,
              estado: "completed" as const,
            }
          : partido
      ),
      {
        id: "m-r3-c1",
        jornada_id: "j1",
        ronda: 3,
        cancha: 1,
        pareja1_id: "par-r1-c1-a",
        pareja2_id: "par-r1-c2-b",
        score_pareja1: null,
        score_pareja2: null,
        estado: "upcoming" as const,
        created_at: "2026-11-01T00:00:00Z",
      },
    ];

    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [
        {
          jornadaId: "j1", ligaId: "liga-flex-1", canchas: 3, rondas: 5, duracionRondaMin: 20,
          descansoMin: 3, horaInicio: "18:00", horaFin: "20:00", seed: 101,
          programacionEstado: "confirmada", advertencia: null, esFinal: false, calidad: null,
        },
      ],
      participantes: { j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`) },
      posiciones: [],
      honores: null,
    });
    mockGetLigaById.mockResolvedValue(scoredRound1);

    render(<FlexPublicJornada detalle={scoredRound1} numero={1} />);

    await waitFor(() => {
      expect(screen.getByText("RONDA 02")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /RONDA 1/i }));
    expect(screen.getByText("RONDA 01")).toBeInTheDocument();

    mockGetLigaById.mockResolvedValue(nextRound);
    fireEvent(document, new Event("visibilitychange"));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "RONDA 03" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("heading", { name: "RONDA 01" })).toBeNull();
  });

  it("si la jornada en juego termina, la vista pública pasa a la jornada siguiente", async () => {
    const current = buildMockDetalle({ round1Scored: true });
    current.jornadas[0]!.estado = "in_progress";
    const next = buildMockDetalle({ round1Scored: false });
    next.jornadas = [
      {
        ...current.jornadas[0]!,
        estado: "completed",
      },
      {
        ...next.jornadas[0]!,
        id: "j2",
        numero: 2,
        estado: "in_progress",
        partidos: (next.jornadas[0]!.partidos ?? []).map((partido) => ({
          ...partido,
          id: `${partido.id}-j2`,
          jornada_id: "j2",
        })),
      },
    ];

    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [],
      participantes: {},
      posiciones: [],
      honores: null,
    });
    mockGetLigaById.mockResolvedValue(current);

    render(<FlexPublicJornada detalle={current} numero={1} />);
    await waitFor(() => {
      expect(screen.getByText("RONDA 02")).toBeInTheDocument();
    });

    mockGetLigaById.mockResolvedValue(next);
    fireEvent(document, new Event("visibilitychange"));

    await waitFor(() => {
      expect(window.location.pathname).toBe("/public/liga/liga-flex-1/jornada/2");
    });
  });

  it("prioriza los partidos antes que los participantes, muestra fichas horizontales compactas y evita pósters verticales", async () => {
    const detalle = buildMockDetalle({ round1Scored: false });
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "5ª Fuerza",
        horarioSugerido: null,
        inscripcionTemporadaMxn: 200,
        participacionJornadaMxn: 300,
        premioCampeon: "$3,000 MXN",
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [
        {
          jornadaId: "j1",
          ligaId: "liga-flex-1",
          canchas: 3,
          rondas: 5,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "18:00",
          horaFin: "20:00",
          seed: 101,
          programacionEstado: "confirmada",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: {
        j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`),
      },
      posiciones: [],
      honores: null,
    });

    const { container } = render(
      <FlexPublicJornada detalle={detalle} numero={1} />
    );

    await waitFor(() => {
      expect(screen.getByText("RONDA 01")).toBeInTheDocument();
    });

    // Verifica subtítulo "3 CANCHAS · 3 PARTIDOS" y las 3 canchas
    expect(screen.getByText(/3 CANCHAS · 3 PARTIDOS/i)).toBeInTheDocument();
    expect(screen.getByText("CANCHA 01")).toBeInTheDocument();
    expect(screen.getByText("CANCHA 02")).toBeInTheDocument();
    expect(screen.getByText("CANCHA 03")).toBeInTheDocument();

    // Verifica que la sección de partidos aparezca ANTES que la de participantes en el DOM
    const matchesSection = container.querySelector(".flex-pub-matches-section");
    const participantsSection = container.querySelector(
      ".flex-pub-participants-section"
    );
    expect(matchesSection).not.toBeNull();
    expect(participantsSection).not.toBeNull();
    expect(
      matchesSection!.compareDocumentPosition(participantsSection!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    // Participantes inicia colapsado en un acordeón discreto para mantener limpia la vista de Jornada
    const participantsToggle = screen.getByRole("button", {
      name: /Ver participantes de la jornada \(12\)/i,
    });
    expect(participantsToggle).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelectorAll(".flex-pub-participant-card")).toHaveLength(0);

    // Al expandir el acordeón aparecen las 12 tarjetas horizontales compactas y ningún póster vertical
    fireEvent.click(participantsToggle);
    expect(participantsToggle).toHaveAttribute("aria-expanded", "true");
    const participantCards = container.querySelectorAll(
      ".flex-pub-participant-card"
    );
    expect(participantCards).toHaveLength(12);
    expect(container.querySelectorAll(".pub-split-vs-panel")).toHaveLength(0);

    // Sin resultados aún: muestra "—", "PTS JORNADA" y "Pendiente" (no muestra 0)
    expect(screen.getAllByText("PTS JORNADA")).toHaveLength(12);
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(12);
    expect(container.querySelector(".flex-pub-jornada-close")).toBeNull();
  });

  it("actualiza automáticamente los puntos de jornada en cada tarjeta de participante y muestra CLASIFICACIÓN DE LA JORNADA al confirmar una ronda", async () => {
    const detalle = buildMockDetalle({ round1Scored: true });
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "5ª Fuerza",
        horarioSugerido: null,
        inscripcionTemporadaMxn: 200,
        participacionJornadaMxn: 300,
        premioCampeon: "$3,000 MXN",
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [
        {
          jornadaId: "j1",
          ligaId: "liga-flex-1",
          canchas: 3,
          rondas: 2,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "18:00",
          horaFin: "20:00",
          seed: 101,
          programacionEstado: "confirmada",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: {
        j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`),
      },
      posiciones: [],
      honores: null,
    });

    const names = new Map(detalle.jugadores.map((p) => [p.id, p.nombre]));
    const rows = computeFlexJornadaProvisionalStandings(
      detalle.jornadas[0]!,
      names,
      detalle.jugadores.map((p) => p.id)
    );
    expect(rows).toHaveLength(12);
    expect(rows[0]!.puntos).toBe(100);
    expect(rows[11]!.posicion).toBe(11);
    expect(rows[11]!.puntos).toBe(35);

    const { container } = render(
      <FlexPublicJornada detalle={detalle} numero={1} />
    );

    await waitFor(() => {
      expect(
        screen.getByText("CLASIFICACIÓN DE LA JORNADA")
      ).toBeInTheDocument();
    });

    // En la pestaña Jornada NO se renderiza la sección Clasificación General
    expect(screen.getByRole("tab", { name: /^Jornada$/i })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    expect(
      screen.queryByRole("heading", { name: /CLASIFICACIÓN GENERAL/i })
    ).toBeNull();

    // Al expandir Participantes se muestran las fichas ordenadas con puntos actualizados
    fireEvent.click(
      screen.getByRole("button", {
        name: /Ver participantes de la jornada \(12\)/i,
      })
    );
    const cards = container.querySelectorAll(".flex-pub-participant-card");
    const leaderNames = rows
      .filter((row) => row.posicion === 1)
      .map((row) => names.get(row.jugadorId) ?? "");
    expect(
      leaderNames.some((name) => (cards[0]?.textContent ?? "").includes(name))
    ).toBe(true);
    expect(cards[0]?.textContent).toContain("1º");
    expect(cards[0]?.textContent).toContain("PTS LIGA");
    expect(cards[0]?.textContent).toContain("PJ");
    expect(cards[0]?.textContent).toContain("PG");
    expect(cards[cards.length - 1]?.textContent).toContain("11º");
    expect(screen.getByText("GF")).toBeInTheDocument();
    expect(screen.getByText("GC")).toBeInTheDocument();

    const standings = container.querySelector(".flex-pub-standings-section");
    expect(standings).not.toBeNull();
    expect(container.querySelector(".flex-pub-jornada-close")).toBeNull();
    expect(screen.queryByText("¡Felicidades!")).not.toBeInTheDocument();

    expect(
      screen.getAllByText(/Clasificación provisional/i).length
    ).toBeGreaterThanOrEqual(1);

    // Permite consultar la Ronda 1 confirmada con sus resultados históricos
    const r1Button = screen.getByRole("button", { name: /RONDA 1/i });
    fireEvent.click(r1Button);
    expect(screen.getByText("RONDA 01")).toBeInTheDocument();
    expect(container.querySelectorAll(".flex-pub-match-score")).toHaveLength(3);

    // Cambiar a la pestaña Clasificación General muestra el empty state editorial y sincroniza ?tab=general
    const generalTab = screen.getByRole("tab", { name: /Clasificación General/i });
    fireEvent.click(generalTab);
    expect(generalTab).toHaveAttribute("aria-selected", "true");
    expect(window.location.search).toBe("?tab=general");
    expect(
      screen.getByRole("heading", { name: /CLASIFICACIÓN GENERAL/i })
    ).toBeInTheDocument();
    expect(screen.getByTestId("flex-general-empty")).toBeInTheDocument();
    expect(screen.queryByText("CLASIFICACIÓN DE LA JORNADA")).toBeNull();

    // Volver a Jornada limpia ?tab del query string sin cambiar el path base
    fireEvent.click(screen.getByRole("tab", { name: /^Jornada$/i }));
    expect(window.location.pathname).toBe("/public/liga/liga-flex-1/jornada/1");
    expect(window.location.search).toBe("");
  });

  it("muestra el reconocimiento oficial encima del podio solo con la jornada finalizada", async () => {
    const detalle = buildMockDetalle({
      round1Scored: true,
      jornadaCompleted: true,
    });
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "5ª Fuerza",
        horarioSugerido: null,
        inscripcionTemporadaMxn: 200,
        participacionJornadaMxn: 300,
        premioCampeon: null,
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [],
      participantes: { j1: ["p1", "p2", "p3"] },
      posiciones: [1, 2, 3].map((posicion) => ({
        jornadaId: "j1",
        jugadorId: `p${posicion}`,
        posicion,
        puntos: posicion === 1 ? 100 : posicion === 2 ? 90 : 80,
        partidos: 5,
        gamesFavor: 0,
        gamesContra: 0,
      })),
      honores: null,
    });

    const { container } = render(
      <FlexPublicJornada detalle={detalle} numero={1} />
    );

    await waitFor(() => {
      expect(screen.getByText("¡Felicidades!")).toBeInTheDocument();
    });

    const standings = container.querySelector(".flex-pub-standings-section");
    const close = container.querySelector(".flex-pub-jornada-close");
    expect(close).not.toBeNull();
    expect(
      standings!.compareDocumentPosition(close!) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      close!.querySelector(".flex-pub-jornada-close__headline")!.compareDocumentPosition(
        close!.querySelector(".flex-pub-jornada-close__podium")!
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(close!.textContent).toContain("Riviera Flex League Test");
    expect(close!.textContent).toContain("Jornada 01 · Finalizada");
    expect(close!.textContent).toContain("Los 3 primeros lugares");
    expect(close!.textContent).toContain("La constancia marca la diferencia.");
    expect(close!.textContent).toContain("Jugador 1");
    expect(close!.textContent).toContain("100 PTS");
    expect(close!.textContent).toContain("Sigue compitiendo. Sigue evolucionando.");
    expect(close!.textContent).toContain("Crea tu historia.");
    expect(close!.textContent).toContain("Vive Riviera Open");
    expect(close!.textContent).toContain("Reconocimiento especial a Jugador 1");
    expect(close!.textContent).toContain("Jugadores3");
    expect(close!.textContent).toContain("Partidos3");
    expect(close!.textContent).toContain("Rondas1");
    expect(close!.textContent).not.toContain("Ventaja líder");
    expect(close!.textContent).not.toContain("RIV-");
    expect(
      close!.querySelectorAll(".flex-pub-jornada-close__media .flex-pub-jornada-close__place")
    ).toHaveLength(0);
    expect(
      within(close as HTMLElement).getAllByTestId("flex-winners-club-card")
    ).toHaveLength(3);
    expect(
      screen.queryByText(/Cada jornada es una oportunidad/i)
    ).not.toBeInTheDocument();
  });

  it("en la vista en vivo muestra el progreso, la clasificación y un icono para expandir", async () => {
    const detalle = buildMockDetalle({ round1Scored: false });
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "5ª Fuerza",
        horarioSugerido: null,
        inscripcionTemporadaMxn: 200,
        participacionJornadaMxn: 300,
        premioCampeon: null,
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [
        {
          jornadaId: "j1",
          ligaId: "liga-flex-1",
          canchas: 3,
          rondas: 5,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "19:00",
          horaFin: "21:00",
          seed: 101,
          programacionEstado: "confirmada",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: {
        j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`),
      },
      posiciones: [],
      honores: null,
    });

    const { container } = render(
      <FlexPublicJornada detalle={detalle} numero={1} pantalla />
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Expandir" })).toBeInTheDocument();
    });
    expect(container.querySelector(".flex-pub-live.ro-public-view")).not.toBeNull();
    expect(screen.queryByText(/pantalla completa/i)).toBeNull();
    expect(screen.getByText(/^RONDA 01$/)).toBeInTheDocument();
    expect(screen.getByText(/2 rondas en juego/i)).toBeInTheDocument();
    expect(screen.queryByText(/ronda 01 de 05/i)).toBeNull();
    expect(screen.queryByText(/por disputar/i)).toBeNull();
    expect(screen.queryByRole("tab", { name: /ronda 03/i })).toBeNull();
    expect(screen.getByText(/cancha 01/i)).toBeInTheDocument();
    expect(screen.getByText(/clasificación de la jornada/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /^participantes$/i })).toBeInTheDocument();
    expect(
      screen.getByText(/pendiente · en espera de resultados confirmados/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /ronda 02/i }));
    expect(screen.getByRole("button", { name: /volver a ronda actual/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /volver a ronda actual/i }));
    expect(screen.queryByRole("button", { name: /volver a ronda actual/i })).toBeNull();
  });

  it("resuelve el grid dinámico según la cantidad de canchas (1, 2, 4 -> 2x2, y 3/5/6 -> multi)", () => {
    expect(resolveFlexCourtsGridVariant(1)).toBe("1");
    expect(resolveFlexCourtsGridVariant(2)).toBe("2");
    expect(resolveFlexCourtsGridVariant(3)).toBe("multi");
    expect(resolveFlexCourtsGridVariant(4)).toBe("4");
    expect(resolveFlexCourtsGridVariant(5)).toBe("multi");
    expect(resolveFlexCourtsGridVariant(6)).toBe("multi");
  });

  it("en 4 canchas usa layout simétrico 2x2 y tarjetas horizontales de enfrentamiento con iniciales/rating", async () => {
    const base = buildMockDetalle({ round1Scored: false });
    const extraPlayers = [13, 14, 15, 16].map((n) => ({
      id: `p${n}`,
      nombre: `Jugador ${n}`,
      email: null,
      telefono: null,
      genero: null,
      nivel: null,
      estado: "activo" as const,
      organizador_id: "org-1",
      created_at: "2026-11-01T00:00:00Z",
    }));
    const allPlayers = [...base.jugadores, ...extraPlayers];
    const extraParejas = [
      {
        id: "par-r1-c4-a",
        jornada_id: "j1",
        jugador1_id: "p13",
        jugador2_id: "p14",
        jugador1: extraPlayers[0],
        jugador2: extraPlayers[1],
      },
      {
        id: "par-r1-c4-b",
        jornada_id: "j1",
        jugador1_id: "p15",
        jugador2_id: "p16",
        jugador1: extraPlayers[2],
        jugador2: extraPlayers[3],
      },
    ];
    const detalle: LigaDetalle = {
      ...base,
      canchas_disponibles: 4,
      jugadores: allPlayers,
      inscripciones: allPlayers.map((p, idx) => ({
        id: `ins-${idx + 1}`,
        liga_id: "liga-flex-1",
        jugador_id: p.id,
        puntos: 0,
        jugador: p,
        created_at: "2026-11-01T00:00:00Z",
      })),
      jornadas: [
        {
          ...base.jornadas[0]!,
          parejas: [...(base.jornadas[0]!.parejas ?? []), ...extraParejas],
          partidos: [
            ...(base.jornadas[0]!.partidos ?? []),
            {
              id: "m-r1-c4",
              jornada_id: "j1",
              ronda: 1,
              cancha: 4,
              pareja1_id: "par-r1-c4-a",
              pareja2_id: "par-r1-c4-b",
              score_pareja1: 6,
              score_pareja2: 3,
              estado: "completed",
              created_at: "2026-11-01T00:00:00Z",
            },
          ],
        },
      ],
    };

    const profiles: Record<
      string,
      { fotoUrl: string | null; rivieraId: string; rating: number }
    > = {};
    for (let i = 1; i <= 16; i += 1) {
      profiles[`p${i}`] = {
        fotoUrl: i === 2 ? "https://cdn.example.com/p2.jpg" : null,
        rivieraId: `RIV-${String(i).padStart(8, "0")}`,
        rating: 3.5 + i * 0.01,
      };
    }
    mockResolveProfiles.mockResolvedValue(profiles);
    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [
        {
          jornadaId: "j1",
          ligaId: "liga-flex-1",
          canchas: 4,
          rondas: 6,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "19:00",
          horaFin: "21:00",
          seed: 101,
          programacionEstado: "confirmada",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: {
        j1: Array.from({ length: 16 }, (_, idx) => `p${idx + 1}`),
      },
      posiciones: [],
      honores: null,
    });

    render(<FlexPublicJornada detalle={detalle} numero={1} />);

    await waitFor(() => {
      expect(screen.getByText("CANCHA 04")).toBeInTheDocument();
    });

    const grid = screen.getByTestId("flex-courts-grid");
    expect(grid).toHaveClass("flex-pub-matches-grid--4");
    expect(grid).toHaveAttribute("data-court-count", "4");
    // Solo se muestran rondas ya generadas (1 y 2): nunca exponer rondas futuras (3..6) ni "6 rondas"
    expect(screen.getByRole("button", { name: /RONDA 1/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /RONDA 2/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /RONDA 3/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /RONDA 6/i })).toBeNull();
    expect(screen.queryByText(/6 rondas/i)).toBeNull();
    expect(screen.getAllByText(/2 rondas/i).length).toBeGreaterThanOrEqual(1);

    // Cada cancha divide en Pareja 1 | divisor central | Pareja 2 y 16 jugadores en las canchas
    const gridScope = within(grid);
    expect(gridScope.getAllByText(/^CANCHA 0[1-4]$/)).toHaveLength(4);
    expect(gridScope.getAllByLabelText("Pareja 1")).toHaveLength(4);
    expect(gridScope.getAllByLabelText("Pareja 2")).toHaveLength(4);
    expect(gridScope.getAllByText(/^Jugador \d+$/)).toHaveLength(16);

    // 16 tarjetas verticales en retrato con isotipo Riviera Open + iniciales en ausencia de foto y fallback onError
    const portraitCards = gridScope.getAllByTestId("flex-portrait-card");
    expect(portraitCards).toHaveLength(16);
    const clubMarks = gridScope.getAllByTestId("flex-portrait-club-mark");
    expect(clubMarks).toHaveLength(16);
    expect(clubMarks[0]).toHaveAttribute(
      "src",
      "/riviera-open-isotipo-white.png"
    );
    expect(gridScope.getAllByText("J1").length).toBeGreaterThanOrEqual(1);

    const p2Photo = await gridScope.findByTestId("flex-portrait-photo");
    expect(p2Photo).toHaveAttribute("src", "https://cdn.example.com/p2.jpg");
    fireEvent.error(p2Photo);
    // La tarjeta también usa is-fallback mientras carga. Espera a que React retire la foto fallida.
    await waitFor(() => {
      expect(gridScope.queryByTestId("flex-portrait-photo")).not.toBeInTheDocument();
    });
    const p2Card = gridScope.getByText("Jugador 2").closest('[data-testid="flex-portrait-card"]');
    expect(p2Card).toHaveClass("is-fallback");
    expect(p2Card).toHaveTextContent("J2");

    // Todas las canchas mantienen VS en el divisor; 3 pendientes muestran Por jugar y Cancha 04 muestra marcador 6 – 3
    expect(gridScope.getAllByText("VS")).toHaveLength(4);
    expect(gridScope.getAllByText("Por jugar")).toHaveLength(3);
    expect(gridScope.getByText("Victoria Pareja 1")).toBeInTheDocument();
    const scoreBox = gridScope.getByLabelText("Resultado 6 a 3");
    expect(scoreBox).toBeInTheDocument();
    expect(scoreBox).toHaveTextContent("6");
    expect(scoreBox).toHaveTextContent("3");
    expect(gridScope.getAllByText("3.51").length).toBeGreaterThanOrEqual(1);
    expect(
      gridScope.getAllByLabelText(/Partido por jugar|Resultado \d+ a \d+/)
    ).toHaveLength(4);
  });

  it("la convocatoria pública respeta el cupo de 12 por canchas, omite Compartir/clasificación y completa el alta por Riviera ID", async () => {
    const previewSpy = jest
      .spyOn(flexPublicConvocatoriaModule, "previewFlexConvocatoriaRivieraId")
      .mockResolvedValue({
        ok: true,
        card: {
          jugadorId: "p1",
          rivieraId: "RIV-00000630",
          nombre: "Oswaldo M",
          fotoUrl: null,
          rating: 4.15,
        },
      });
    const joinSpy = jest
      .spyOn(flexPublicConvocatoriaModule, "joinFlexConvocatoria")
      .mockResolvedValue({
        ok: true,
        card: {
          jugadorId: "p1",
          rivieraId: "RIV-00000630",
          nombre: "Oswaldo M",
          fotoUrl: null,
          rating: 4.15,
        },
      });

    const detalle = buildMockDetalle();
    detalle.canchas_disponibles = 3;
    detalle.jornadas[0] = {
      ...detalle.jornadas[0]!,
      partidos: [],
      parejas: [],
      estado: "upcoming",
    };
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "6ª alta / 5ª baja",
        horarioSugerido: null,
        inscripcionTemporadaMxn: null,
        participacionJornadaMxn: null,
        premioCampeon: null,
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [
        {
          jornadaId: "j1",
          ligaId: "liga-flex-1",
          canchas: 3,
          rondas: 5,
          duracionRondaMin: 20,
          descansoMin: 3,
          horaInicio: "19:00",
          horaFin: "21:00",
          seed: null,
          programacionEstado: "vacia",
          advertencia: null,
          esFinal: false,
          calidad: null,
        },
      ],
      participantes: { j1: [] },
      posiciones: [],
      honores: null,
    });

    try {
      render(<FlexPublicJornada detalle={detalle} numero={1} />);

      expect(await screen.findByRole("heading", { name: "Riviera Flex League Test" })).toBeInTheDocument();
      expect(screen.getByTestId("brand-identity")).toBeInTheDocument();
      expect(screen.queryByText(/clasificación general/i)).toBeNull();
      expect(screen.queryByRole("button", { name: /compartir|copiar/i })).toBeNull();
      expect(screen.getAllByText(/convocatoria abierta/i)).toHaveLength(1);
      expect(screen.getAllByText(/jornada 1/i)).toHaveLength(1);
      expect(screen.getByRole("link", { name: "← Ver liga y tabla" })).toHaveAttribute(
        "href",
        expect.stringContaining("/public/liga/liga-flex-1")
      );
      expect(screen.getAllByText(/Club Test/)).toHaveLength(1);
      expect(screen.getAllByText(/23 nov/)).toHaveLength(1);
      expect(screen.getByText("6ª alta / 5ª baja")).toBeInTheDocument();
      expect(screen.getAllByText("0 jugadores").length).toBeGreaterThan(0);
      expect(screen.queryByText(/disponibles|0 \/ 12|mínimo|máximo/i)).toBeNull();
      expect(screen.queryByText(/16/)).toBeNull();

      fireEvent.change(screen.getByLabelText("Riviera ID"), {
        target: { value: "00000630" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Continuar" }));

      expect(await screen.findByRole("button", { name: "Confirmar asistencia" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Confirmar asistencia" }));

      const writeText = jest.fn<Promise<void>, [string]>(async () => undefined);
      Object.assign(navigator, {
        clipboard: { writeText },
      });

      expect(await screen.findByText(/ya tiene lugar en esta jornada/i)).toBeInTheDocument();
      expect(screen.getByText("¡Ya estás apuntado!")).toBeInTheDocument();
      expect(screen.queryByRole("textbox")).toBeNull();
      const copyBtn = screen.getByRole("button", {
        name: "Copiar lista actualizada",
      });
      expect(copyBtn).toBeInTheDocument();
      fireEvent.click(copyBtn);
      expect(await screen.findByText(/Lista copiada/)).toBeInTheDocument();
      const updatedMsg = writeText.mock.calls[0][0] as string;
      expect(updatedMsg).toContain("1. Oswaldo M");
      expect(updatedMsg).toContain("Reserva:\n1.-\n2.-");
      expect(updatedMsg).toContain("/public/liga/liga-flex-1/jornada/1?confirmados=1");
      expect(screen.getAllByText("1 jugador").length).toBeGreaterThan(0);
      expect(screen.queryByText(/disponibles|1 \/ 12/i)).toBeNull();
      expect(previewSpy).toHaveBeenCalledWith("j1", "RIV-00000630");
      expect(joinSpy).toHaveBeenCalledWith("j1", "RIV-00000630");
    } finally {
      previewSpy.mockRestore();
      joinSpy.mockRestore();
    }
  });

  it.each([
    { propio: 250.5, base: 300, esperado: "$250.50 MXN" },
    { propio: null, base: 300, esperado: "$300 MXN" },
    { propio: 0, base: 300, esperado: "Gratis" },
    { propio: null, base: null, esperado: "Por confirmar" },
  ])("la convocatoria usa el cupo propio y muestra solo $esperado", async ({ propio, base, esperado }) => {
    const viewSpy = jest.spyOn(convocatoriaViewModule, "FlexPublicConvocatoria");
    const detalle = buildMockDetalle();
    detalle.jornadas[0] = {
      ...detalle.jornadas[0]!,
      partidos: [],
      parejas: [],
      estado: "upcoming",
    };
    const jornadaFlex = {
      ligaId: "liga-flex-1",
      canchas: 4,
      rondas: 5,
      duracionRondaMin: 20,
      descansoMin: 3,
      horaInicio: "19:00",
      horaFin: "21:00",
      seed: null,
      programacionEstado: "vacia" as const,
      advertencia: null,
      esFinal: false,
      calidad: null,
    };
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "6ª alta",
        horarioSugerido: null,
        inscripcionTemporadaMxn: null,
        participacionJornadaMxn: base,
        premioCampeon: null,
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [
        { ...jornadaFlex, jornadaId: "j0", cupoMax: 16, costoMxn: 475 },
        { ...jornadaFlex, jornadaId: "j1", cupoMax: 12, costoMxn: propio },
      ],
      participantes: { j1: [] },
      posiciones: [],
      honores: null,
    });

    try {
      render(<FlexPublicJornada detalle={detalle} numero={1} />);
      await waitFor(() => expect(screen.getAllByText(esperado)).toHaveLength(1));
      expect(screen.getAllByText("Costo por jugador")).toHaveLength(1);
      expect(screen.queryByText("$475 MXN")).not.toBeInTheDocument();
      const props = viewSpy.mock.calls[viewSpy.mock.calls.length - 1][0];
      expect(props.maxJugadores).toBe(12);
      expect(props.minJugadores).toBe(12);
    } finally {
      viewSpy.mockRestore();
    }
  });

  it("la convocatoria cerrada oculta el formulario de Riviera ID", async () => {
    const detalle = buildMockDetalle({ jornadaCompleted: true });
    detalle.jornadas[0] = {
      ...detalle.jornadas[0]!,
      partidos: [],
      parejas: [],
      estado: "completed",
    };
    mockLoadFlexLeague.mockResolvedValue({
      config: {
        ligaId: "liga-flex-1",
        jornadasPlaneadas: 12,
        jugadoresMin: 12,
        jugadoresMax: 16,
        rondasSugeridas: 5,
        duracionRondaMin: 20,
        descansoMin: 3,
        categoria: "6ª alta",
        horarioSugerido: null,
        inscripcionTemporadaMxn: null,
        participacionJornadaMxn: null,
        premioCampeon: null,
        premioSubcampeon: null,
        premioTercer: null,
        jornadaFinalId: null,
        cerradoAt: null,
      },
      jornadas: [],
      participantes: { j1: [] },
      posiciones: [],
      honores: null,
    });

    render(<FlexPublicJornada detalle={detalle} numero={1} />);

    expect(await screen.findByText(/ya cerró/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Riviera ID")).toBeNull();
    expect(screen.queryByText(/clasificación general/i)).toBeNull();
  });

  it("en Clasificación General muestra podio Top 3 sin badges sobre la foto, tabla #4+ sin duplicar Top 3 y buscador en memoria (>15 jugadores)", async () => {
    const base = buildMockDetalle({ round1Scored: true, jornadaCompleted: true });
    const extraPlayers = Array.from({ length: 6 }, (_, idx) => {
      const n = 13 + idx;
      return {
        id: `p${n}`,
        nombre: `Jugador ${n}`,
        email: null,
        telefono: null,
        genero: null,
        nivel: null,
        estado: "activo" as const,
        organizador_id: "org-1",
        created_at: "2026-11-01T00:00:00Z",
      };
    });
    const allPlayers = [...base.jugadores, ...extraPlayers];
    const detalle: LigaDetalle = {
      ...base,
      jugadores: allPlayers,
      jornadas: [
        base.jornadas[0]!,
        {
          ...base.jornadas[0]!,
          id: "j2",
          numero: 2,
          estado: "completed",
        },
      ],
    };

    const profiles: Record<string, { fotoUrl: string | null; rivieraId: string }> = {};
    for (let i = 1; i <= 18; i += 1) {
      profiles[`p${i}`] = {
        fotoUrl: i === 1 ? "https://cdn.example.com/leader.jpg" : null,
        rivieraId: `RIV-${String(i).padStart(8, "0")}`,
      };
    }
    mockResolveProfiles.mockResolvedValue(profiles);

    const ptsTable = [100, 90, 80, 70, 65, 60, 55, 50, 45, 40, 35, 30];
    const j1Posiciones = ptsTable.map((puntos, idx) => ({
      jornadaId: "j1",
      jugadorId: `p${idx + 1}`,
      posicion: idx + 1,
      puntos,
      partidos: 5,
      gamesFavor: 25 - idx,
      gamesContra: 12 + idx,
    }));
    // Jornada 2 agrega jugadores p13..p18 (total 18 jugadores en general) y refuerza podio p1..p3
    const j2Ids = ["p1", "p2", "p3", "p13", "p14", "p15", "p16", "p17", "p18"];
    const j2Posiciones = j2Ids.map((jugadorId, idx) => ({
      jornadaId: "j2",
      jugadorId,
      posicion: idx + 1,
      puntos: ptsTable[idx]!,
      partidos: 5,
      gamesFavor: 24 - idx,
      gamesContra: 13 + idx,
    }));

    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [],
      participantes: { j1: Array.from({ length: 12 }, (_, idx) => `p${idx + 1}`) },
      posiciones: [...j1Posiciones, ...j2Posiciones],
      honores: null,
    });

    window.history.replaceState(
      null,
      "",
      "/public/liga/liga-flex-1/jornada/1?tab=general"
    );

    const { container } = render(
      <FlexPublicJornada detalle={detalle} numero={1} />
    );

    await waitFor(() => {
      expect(screen.getByTestId("flex-general-podium")).toBeInTheDocument();
    });

    // Badge numérico discreto en la pestaña Clasificación General
    const generalTab = screen.getByRole("tab", { name: /Clasificación General/i });
    expect(generalTab).toHaveAttribute("aria-selected", "true");
    expect(generalTab).toHaveTextContent("18");

    // Podio Top 3: 3 tarjetas, badge de posición FUERA del contenedor de retrato
    const podium = screen.getByTestId("flex-general-podium");
    expect(podium).toHaveAttribute("data-podium-count", "3");
    expect(
      podium.querySelectorAll(".flex-pub-podium-card__media .flex-pub-podium-card__rank")
    ).toHaveLength(0);
    expect(screen.getByTestId("flex-general-podium-card-1")).toHaveTextContent("Líder general");
    expect(screen.getByTestId("flex-general-podium-card-1")).toHaveTextContent("Jugador 1");
    expect(screen.getByTestId("flex-general-podium-card-1")).toHaveTextContent("200");
    expect(screen.getByTestId("flex-general-podium-card-2")).toHaveTextContent("Jugador 2");
    expect(screen.getByTestId("flex-general-podium-card-3")).toHaveTextContent("Jugador 3");
    // Monograma elegante en tarjetas sin foto (#2 y #3)
    expect(within(podium).getAllByTestId("flex-general-podium-fallback")).toHaveLength(2);
    // Fallback al fallar carga de foto en #1
    const leaderImg = within(podium).getByAltText("Retrato de Jugador 1");
    fireEvent.error(leaderImg);
    expect(within(podium).getAllByTestId("flex-general-podium-fallback")).toHaveLength(3);

    // La tabla acumulada muestra #4 a #18 (15 filas) sin duplicar Top 3
    const tableBlock = screen.getByTestId("flex-general-table-block");
    const bodyRows = tableBlock.querySelectorAll("tbody tr");
    expect(bodyRows).toHaveLength(15);
    expect(bodyRows[0]?.textContent).toContain("#4");
    const tablePositions = Array.from(
      container.querySelectorAll(
        ".flex-pub-standings-table--general tbody .flex-pub-standings-pos"
      )
    ).map((el) => el.textContent?.trim());
    expect(tablePositions).not.toContain("#1");
    expect(tablePositions).not.toContain("#2");
    expect(tablePositions).not.toContain("#3");
    const tableNames = Array.from(
      container.querySelectorAll(
        ".flex-pub-standings-table--general tbody .flex-pub-standings-player__name"
      )
    ).map((el) => el.textContent?.trim());
    expect(tableNames).not.toContain("Jugador 1");
    expect(tableNames).not.toContain("Jugador 2");
    expect(tableNames).not.toContain("Jugador 3");

    // Buscador en memoria (>15 jugadores) encuentra cualquier jugador incluido el #1
    const searchInput = screen.getByPlaceholderText("Buscar jugador…");
    fireEvent.change(searchInput, { target: { value: "Jugador 18" } });
    expect(tableBlock.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(tableBlock.querySelector("tbody tr")?.textContent).toContain("Jugador 18");

    fireEvent.change(searchInput, { target: { value: "inexistente" } });
    expect(screen.getByText(/No se encontraron jugadores/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Limpiar búsqueda" }));
    expect(tableBlock.querySelectorAll("tbody tr")).toHaveLength(15);
  });

  it("en Clasificación General maneja el caso borde de menos de 3 jugadores sin slots vacíos ni tabla duplicada", async () => {
    const detalle = buildMockDetalle({ round1Scored: true, jornadaCompleted: true });
    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [],
      participantes: { j1: ["p1", "p2"] },
      posiciones: [
        {
          jornadaId: "j1",
          jugadorId: "p1",
          posicion: 1,
          puntos: 100,
          partidos: 3,
          gamesFavor: 18,
          gamesContra: 8,
        },
        {
          jornadaId: "j1",
          jugadorId: "p2",
          posicion: 2,
          puntos: 90,
          partidos: 3,
          gamesFavor: 15,
          gamesContra: 11,
        },
      ],
      honores: null,
    });

    window.history.replaceState(
      null,
      "",
      "/public/liga/liga-flex-1/jornada/1?tab=general"
    );

    render(<FlexPublicJornada detalle={detalle} numero={1} />);

    const podium = await screen.findByTestId("flex-general-podium");
    expect(podium).toHaveAttribute("data-podium-count", "2");
    expect(screen.getByTestId("flex-general-podium-card-1")).toBeInTheDocument();
    expect(screen.getByTestId("flex-general-podium-card-2")).toBeInTheDocument();
    expect(screen.queryByTestId("flex-general-podium-card-3")).toBeNull();
    expect(screen.queryByTestId("flex-general-table-block")).toBeNull();
  });

  it("en Clasificación General maneja el caso borde de 1 solo jugador sin slots vacíos", async () => {
    const detalle = buildMockDetalle({ round1Scored: true, jornadaCompleted: true });
    mockLoadFlexLeague.mockResolvedValue({
      config: null,
      jornadas: [],
      participantes: { j1: ["p1"] },
      posiciones: [
        {
          jornadaId: "j1",
          jugadorId: "p1",
          posicion: 1,
          puntos: 100,
          partidos: 3,
          gamesFavor: 18,
          gamesContra: 8,
        },
      ],
      honores: null,
    });

    window.history.replaceState(
      null,
      "",
      "/public/liga/liga-flex-1/jornada/1?tab=general"
    );

    render(<FlexPublicJornada detalle={detalle} numero={1} />);

    const podium = await screen.findByTestId("flex-general-podium");
    expect(podium).toHaveAttribute("data-podium-count", "1");
    expect(screen.getByTestId("flex-general-podium-card-1")).toBeInTheDocument();
    expect(screen.queryByTestId("flex-general-podium-card-2")).toBeNull();
    expect(screen.queryByTestId("flex-general-podium-card-3")).toBeNull();
    expect(screen.queryByTestId("flex-general-table-block")).toBeNull();
  });
});
