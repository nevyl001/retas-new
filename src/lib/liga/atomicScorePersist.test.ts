import {
  AtomicScoreConflictError,
  persistScoreAndAcumuladoAtomic,
  persistScoreThenAcumuladoLegacy,
  publishedRankingFromStore,
  type LeagueStore,
} from "./atomicScorePersist";

const EDDIE = "eddie";
const OSCAR = "oscar";

function baseStore(puntos: Record<string, number>): LeagueStore {
  return {
    match: {
      id: "j4r1",
      score1: 1,
      score2: 6,
      estado: "completed",
    },
    puntos,
  };
}

describe("atomicScorePersist — interrupción entre escrituras", () => {
  it("LEGACY: si se interrumpe tras el marcador, una sesión nueva aún ve acumulado stale", () => {
    const stale = baseStore({ [EDDIE]: 85, [OSCAR]: 68 });
    const vigente = { [EDDIE]: 80, [OSCAR]: 73 };

    expect(() =>
      persistScoreThenAcumuladoLegacy(
        stale,
        { score1: 6, score2: 1, force: true, puntosDesdeMarcadores: vigente },
        {
          afterScoreBeforePuntos: () => {
            throw new Error("admin cerró la pestaña");
          },
        }
      )
    ).toThrow(/cerró la pestaña/);

    // Simula lo que quedó en BD si solo alcanzó a escribir el marcador.
    const interrupted: LeagueStore = {
      match: { id: "j4r1", score1: 6, score2: 1, estado: "completed" },
      puntos: { [EDDIE]: 85, [OSCAR]: 68 },
    };

    const sesionNuevaSiConfiaEnInsc = publishedRankingFromStore(interrupted, {
      trustStoredPuntos: true,
      puntosDesdeMarcadores: vigente,
    });
    expect(sesionNuevaSiConfiaEnInsc[EDDIE]).toBe(85);

    // Lectores actuales (getRanking / getLigaById) ya no confían en insc.puntos.
    const sesionNuevaOverlay = publishedRankingFromStore(interrupted, {
      trustStoredPuntos: false,
      puntosDesdeMarcadores: vigente,
    });
    expect(sesionNuevaOverlay[EDDIE]).toBe(80);
    expect(sesionNuevaOverlay[OSCAR]).toBe(73);
  });

  it("ATÓMICO: tras el RPC, sesión nueva ve tabla/podio/acumulado alineados sin intervención", () => {
    const stale = baseStore({ [EDDIE]: 85, [OSCAR]: 68 });
    const vigente = { [EDDIE]: 80, [OSCAR]: 73 };

    const committed = persistScoreAndAcumuladoAtomic(
      stale,
      { score1: 6, score2: 1, force: true, puntosDesdeMarcadores: vigente },
      {
        afterScoreBeforePuntos: () => {
          throw new Error("cliente murió tras el RPC");
        },
      }
    );

    expect(committed.match.score1).toBe(6);
    expect(committed.match.score2).toBe(1);
    expect(committed.puntos[EDDIE]).toBe(80);
    expect(committed.puntos[OSCAR]).toBe(73);

    const sesionNueva = publishedRankingFromStore(committed, {
      trustStoredPuntos: true,
      puntosDesdeMarcadores: vigente,
    });
    expect(sesionNueva[EDDIE]).toBe(80);
    expect(sesionNueva[OSCAR]).toBe(73);
  });
});

describe("atomicScorePersist — dos administradores misma versión", () => {
  it("el segundo sin force no sobrescribe el marcador ya confirmado", () => {
    let store = baseStore({ [EDDIE]: 85, [OSCAR]: 68 });
    const afterA = { [EDDIE]: 80, [OSCAR]: 73 };
    const afterBWrong = { [EDDIE]: 85, [OSCAR]: 68 };

    store = persistScoreAndAcumuladoAtomic(store, {
      score1: 6,
      score2: 1,
      force: true,
      puntosDesdeMarcadores: afterA,
    });

    expect(() =>
      persistScoreAndAcumuladoAtomic(store, {
        score1: 1,
        score2: 6,
        force: false,
        puntosDesdeMarcadores: afterBWrong,
      })
    ).toThrow(AtomicScoreConflictError);

    expect(store.match.score1).toBe(6);
    expect(store.match.score2).toBe(1);
    expect(store.puntos[EDDIE]).toBe(80);
  });

  it("force explícito sí permite la corrección consciente del segundo admin", () => {
    let store = baseStore({ [EDDIE]: 80, [OSCAR]: 73 });
    store = persistScoreAndAcumuladoAtomic(store, {
      score1: 6,
      score2: 1,
      force: true,
      puntosDesdeMarcadores: { [EDDIE]: 80, [OSCAR]: 73 },
    });
    store = persistScoreAndAcumuladoAtomic(store, {
      score1: 5,
      score2: 2,
      force: true,
      puntosDesdeMarcadores: { [EDDIE]: 81, [OSCAR]: 72 },
    });
    expect(store.match.score1).toBe(5);
    expect(store.puntos[EDDIE]).toBe(81);
  });
});
