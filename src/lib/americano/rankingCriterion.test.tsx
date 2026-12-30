/* eslint-disable import/first -- jest.mock debe preceder imports */
jest.mock("../database", () => ({
  getTournaments: jest.fn(),
  upsertAmericanoLivePublic: jest.fn(async () => true),
  fetchAmericanoLivePublic: jest.fn(),
  setAmericanoRankingCriterion: jest.fn(),
  applyAmericanoLiveMatchScore: jest.fn(),
}));
jest.mock("../rivieraJugadores/aplicarRatingPartido", () => ({
  aplicarRatingAmericanoPartido: jest.fn(async () => true),
}));
jest.mock("../rivieraJugadores/careerEventPipeline/careerEventPlayerSync", () => ({
  ...jest.requireActual("../rivieraJugadores/careerEventPipeline/careerEventPlayerSync"),
  resolveJugadorForEventSync: jest.fn(async (p: { nombre: string }) => ({ jugadorId: p.nombre })),
}));
jest.mock("../rivieraJugadores/syncParticipaciones/core", () => ({
  ...jest.requireActual("../rivieraJugadores/syncParticipaciones/core"),
  hostClubMetadata: () => ({}),
  registrarPuntosRanking: jest.fn(async (p: { jugadorId: string }) => ({
    ok: true,
    jugadorId: p.jugadorId,
    participacionId: p.jugadorId,
  })),
}));

import React from "react";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { AmericanoPlayer, AmericanoRound } from "../db/types";
import * as db from "../database";
import { computeAmericanoLiveRanking, rebuildAmericanoLiveState } from "../americanoLiveStandings";
import { resolveAmericanoRankingFromSnapshot } from "../americanoSnapshotRoster";
import {
  buildAmericanoDinamicoSnapshot,
  buildRegistrationPrepSnapshot,
  loadAmericanoDinamicoSnapshot,
  saveAmericanoDinamicoSnapshot,
  type AmericanoDinamicoSnapshotV1,
} from "../americanoDinamicoStorage";
import { loadAmericanoDinamicoSnapshotMerged, resetAmericanoDinamicoRemote } from "../americanoDinamicoSync";
import { sortStandingsEntities } from "../unifiedStandings";
import { criterionRank, getDecidingCriterionBetween } from "../../utils/standingsCriterionHighlight";
import { syncAmericanoParticipaciones } from "../rivieraJugadores/syncParticipaciones/americano";
import { registrarPuntosRanking } from "../rivieraJugadores/syncParticipaciones/core";
import { resolveJugadorForEventSync } from "../rivieraJugadores/careerEventPipeline/careerEventPlayerSync";
import { useAmericanoDinamico } from "../../hooks/useAmericanoDinamico";
import { AmericanoRankingCriterionPanel } from "../../components/AmericanoDinamico/AmericanoRankingCriterionPanel";
import { LiveRanking } from "../../components/AmericanoDinamico/LiveRanking";
import { AmericanoTournamentSummary } from "../../components/AmericanoDinamico/AmericanoTournamentSummary";
import { PublicAmericanoStandingsSection } from "../../components/public/PublicAmericanoStandingsSection";
import {
  americanoCriterionShortOrder,
  getAmericanoRankingCriterionOption,
  normalizeAmericanoRankingCriterion,
  type AmericanoRankingCriterion,
} from "./rankingCriterion";

const fetchRemote = db.fetchAmericanoLivePublic as jest.Mock;
const setRemote = db.setAmericanoRankingCriterion as jest.Mock;
const applyScore = db.applyAmericanoLiveMatchScore as jest.Mock;
const upsert = db.upsertAmericanoLivePublic as jest.Mock;
const registrar = registrarPuntosRanking as jest.Mock;

const roster: AmericanoPlayer[] = ["A", "B", "C", "D"].map((id) => ({
  id,
  name: id,
  stats: { pointsFor: 0, pointsAgainst: 0, gamesPlayed: 0, roundsOnBench: 0 },
}));
const [A, B, C, D] = roster;
const round = (n: number, a: [AmericanoPlayer, AmericanoPlayer], b: [AmericanoPlayer, AmericanoPlayer], scoreA: number, scoreB: number): AmericanoRound => ({
  roundNumber: n,
  phase: 1,
  benchPlayers: [],
  matches: [{ id: `m${n}`, court: 1, teamA: a, teamB: b, scoreA, scoreB }],
});
// A: 1 PG, 13 FAV. C y D: 2 PG, 12 FAV.
const rounds = [
  round(1, [A, B], [C, D], 9, 0),
  round(2, [C, D], [A, B], 6, 4),
  round(3, [C, D], [A, B], 6, 0),
];
const snap = (criterion?: AmericanoRankingCriterion, phase: "playing" | "finished" = "playing"): AmericanoDinamicoSnapshotV1 =>
  buildAmericanoDinamicoSnapshot(roster, rounds, phase, 3, roster, criterion);
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

beforeEach(() => {
  localStorage.clear();
  upsert.mockResolvedValue(true);
  (resolveJugadorForEventSync as jest.Mock).mockImplementation(async (p) => ({ jugadorId: p.nombre }));
  registrar.mockImplementation(async (p) => ({ ok: true, jugadorId: p.jugadorId, participacionId: p.jugadorId }));
  fetchRemote.mockResolvedValue({ status: "ok", snapshot: snap() });
  setRemote.mockImplementation(async (_id, criterion) => ({ status: "ok", criterion }));
  applyScore.mockResolvedValue({ status: "ok", snapshot: snap() });
});

describe("orden", () => {
  it("sin criterio conserva FAV → DIF → PG", () => {
    expect(normalizeAmericanoRankingCriterion(undefined)).toBe("fav_dif_pg");
    expect(normalizeAmericanoRankingCriterion("otro")).toBe("fav_dif_pg");
    expect(ids(computeAmericanoLiveRanking(roster, rounds))).toEqual(["A", "B", "C", "D"]);
    expect(ids(computeAmericanoLiveRanking(roster, rounds, "fav_dif_pg"))).toEqual(["A", "B", "C", "D"]);
  });

  it("por partidos ganados ordena PG → FAV → DIF", () => {
    expect(americanoCriterionShortOrder("pg_fav_dif")).toBe("PG → FAV → DIF");
    expect(ids(computeAmericanoLiveRanking(roster, rounds, "pg_fav_dif"))).toEqual(["C", "D", "A", "B"]);
    const e = (id: string, pg: number, ptsFav: number, ptsCon: number) => ({
      id, label: id, stats: { pj: 5, pg, pe: 0, pp: 0, ptsFav, ptsCon, puntos: pg * 2 },
    });
    const sorted = sortStandingsEntities(
      [e("dif", 2, 20, 15), e("best", 2, 20, 10), e("fav", 2, 18, 0), e("wins", 3, 10, 20), e("tie", 2, 20, 15)],
      [],
      getAmericanoRankingCriterionOption("pg_fav_dif").order
    );
    expect(ids(sorted)).toEqual(["wins", "best", "dif", "tie", "fav"]);
  });

  it("la vista pública y el resumen usan el criterio guardado", () => {
    expect(ids(resolveAmericanoRankingFromSnapshot(snap()))[0]).toBe("A");
    expect(ids(resolveAmericanoRankingFromSnapshot(snap("pg_fav_dif")))[0]).toBe("C");
  });

  it("marca el criterio decisivo", () => {
    expect(criterionRank("pg", "americano-pg")).toBe(1);
    expect(criterionRank("dif", "americano-pg")).toBe(3);
    expect(getDecidingCriterionBetween({ id: "a", fav: 5, con: 5, pg: 2 }, { id: "b", fav: 9, con: 5, pg: 1 }, [], "americano-pg")).toBe("pg");
  });
});

describe("persistencia", () => {
  it("reconstruir, preparar o reiniciar conserva el criterio", async () => {
    saveAmericanoDinamicoSnapshot("t", snap("pg_fav_dif"));
    saveAmericanoDinamicoSnapshot("t", snap());
    expect(loadAmericanoDinamicoSnapshot("t")?.rankingCriterion).toBe("pg_fav_dif");
    expect(buildRegistrationPrepSnapshot("t", roster).rankingCriterion).toBe("pg_fav_dif");
    await resetAmericanoDinamicoRemote("t", { roster });
    expect(loadAmericanoDinamicoSnapshot("t")?.rankingCriterion).toBe("pg_fav_dif");
  });

  it("el servidor manda aunque la caché local sea más nueva", async () => {
    saveAmericanoDinamicoSnapshot("t", { ...snap("pg_fav_dif"), savedAt: "2030-01-01T00:00:00Z" });
    fetchRemote.mockResolvedValue({ status: "ok", snapshot: { ...snap("fav_dif_pg"), savedAt: "2026-01-01T00:00:00Z" } });
    const { snapshot, source } = await loadAmericanoDinamicoSnapshotMerged("t");
    expect(source).toBe("local");
    expect(snapshot?.rankingCriterion).toBe("fav_dif_pg");
    fetchRemote.mockResolvedValue({ status: "ok", snapshot: { ...snap(), savedAt: "2026-01-01T00:00:00Z" } });
    await loadAmericanoDinamicoSnapshotMerged("t");
    expect(loadAmericanoDinamicoSnapshot("t")?.rankingCriterion).toBeUndefined();
  });
});

describe("hook", () => {
  async function mount() {
    const view = renderHook(() => useAmericanoDinamico("t"));
    await waitFor(() => expect(view.result.current.hydrating).toBe(false));
    return view;
  }

  it("aplica el cambio confirmado y lo respeta al cerrar", async () => {
    const view = await mount();
    await act(async () => {
      expect(await view.result.current.updateRankingCriterion("pg_fav_dif")).toBe(true);
    });
    expect(view.result.current.ranking[0].id).toBe("C");
    applyScore.mockResolvedValue({ status: "ok", snapshot: snap("pg_fav_dif") });
    await act(async () => {
      await view.result.current.nextRound();
    });
    expect(view.result.current.phase).toBe("finished");
    expect(upsert.mock.calls[0][1].ranking[0].id).toBe("C");
    await act(async () => {
      expect(await view.result.current.updateRankingCriterion("fav_dif_pg")).toBe(false);
    });
  });

  it("no cambia nada si el servidor falla", async () => {
    const view = await mount();
    setRemote.mockResolvedValue({ status: "error", message: "sin red" });
    await act(async () => {
      expect(await view.result.current.updateRankingCriterion("pg_fav_dif")).toBe(false);
    });
    expect(view.result.current.ranking[0].id).toBe("A");
    expect(view.result.current.rankingCriterionError).toBe("sin red");
  });

  it("al cerrar adopta el criterio cambiado en otro dispositivo", async () => {
    const view = await mount();
    applyScore.mockResolvedValue({ status: "ok", snapshot: snap("pg_fav_dif") });
    await act(async () => {
      await view.result.current.nextRound();
    });
    expect(view.result.current.ranking[0].id).toBe("C");
  });
});

describe("historial", () => {
  const rebuilt = rebuildAmericanoLiveState(roster, rounds);
  const sync = () => syncAmericanoParticipaciones("t", "Reta", rebuilt.players, rebuilt.rounds, "org");
  const winner = () => registrar.mock.calls.find(([p]) => p.calcParams.posicion_final === 1)?.[0].jugadorId;

  it("reparte el podio con el criterio del servidor", async () => {
    await sync();
    expect(winner()).toBe("A");
    registrar.mockClear();
    fetchRemote.mockResolvedValue({ status: "ok", snapshot: snap("pg_fav_dif", "finished") });
    await sync();
    expect(winner()).toBe("C");
  });

  it("no escribe puntos si no puede confirmar el criterio", async () => {
    fetchRemote.mockResolvedValue({ status: "fetch_error", message: "x" });
    const out = await sync();
    expect(registrar).not.toHaveBeenCalled();
    expect(out.syncFailures?.[0].code).toBe("sync_failed");
  });
});

describe("UI", () => {
  it("previsualiza y aplica el criterio", async () => {
    const onChange = jest.fn(async () => true);
    render(<AmericanoRankingCriterionPanel value="fav_dif_pg" onChange={onChange} roster={roster} rounds={rounds} />);
    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));
    expect((screen.getByRole("button", { name: "Aplicar criterio" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Partidos ganados/ }));
    expect(screen.getByText("4 jugadores cambian de posición.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Aplicar criterio" }));
    expect(onChange).toHaveBeenCalledWith("pg_fav_dif");
    expect(await screen.findByText(/Criterio guardado/)).toBeTruthy();
  });

  it("finalizado es solo lectura", () => {
    render(<AmericanoRankingCriterionPanel value="pg_fav_dif" onChange={jest.fn()} locked />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("las tablas explican el criterio elegido", () => {
    const { container, unmount } = render(
      <LiveRanking ranked={computeAmericanoLiveRanking(roster, rounds, "pg_fav_dif")} roster={roster} rounds={rounds} criterion="pg_fav_dif" />
    );
    expect(container.textContent).toContain("Orden: PG → FAV → DIF");
    unmount();

    const view = render(<AmericanoTournamentSummary snapshot={snap("pg_fav_dif", "finished")} />);
    expect(view.container.textContent).toContain("Orden: PG → FAV → DIF");
    expect(screen.getAllByRole("row")[1].textContent).toBe("1C21213-1");
    view.unmount();

    render(<PublicAmericanoStandingsSection rows={resolveAmericanoRankingFromSnapshot(snap("pg_fav_dif"))} criterion="pg_fav_dif" />);
    expect(screen.getByText("Gana quien tenga más partidos ganados")).toBeTruthy();
  });
});
