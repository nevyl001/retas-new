import React from "react";
import "@testing-library/jest-dom";
import fs from "fs";
import path from "path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { JugadorAjustePuntosModal } from "./JugadorAjustePuntosModal";
import type { RivieraJugadorWithStats } from "../../lib/rivieraJugadores/types";

const mockRpc = jest.fn();
const mockGetUser = jest.fn();

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: {
      getUser: (...args: unknown[]) => mockGetUser(...args),
    },
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: [], error: null }),
    })),
  },
}));

jest.mock("../../lib/admin/accountControls", () => ({
  fetchOrganizadorAccountSettings: () =>
    Promise.resolve({ permiteAjustePuntosManuales: true }),
}));

jest.mock("../../lib/rivieraJugadores/playersPoolCache", () => ({
  invalidatePlayersPool: jest.fn(),
  invalidateCareerIdentityCacheForPlayer: jest.fn(),
}));

interface SimParticipacion {
  id: string;
  jugador_id: string;
  evento_id: string;
  evento_nombre: string;
  puntos_obtenidos: number;
  metadata: Record<string, unknown>;
}

interface SimLedgerRow {
  participacion_id: string;
  official_player_key: string;
  source_organizer_id: string;
  points: number;
  metadata: Record<string, unknown>;
}

function makeJugador(
  id: string,
  nombre: string,
  puntos: number
): RivieraJugadorWithStats {
  return {
    id,
    organizador_id: "club-riviera",
    nombre,
    slug: id,
    categoria: "5ta_fuerza",
    genero: "M",
    estado: "activo",
    visible_publico: true,
    suma_ranking: true,
    stats: {
      jugador_id: id,
      puntos_totales: puntos,
      total_partidos: 10,
      victorias: 7,
      derrotas: 3,
      empates: 0,
      participaciones_solo: 0,
      pct_victorias: 70,
      total_retas: 5,
      total_torneos_express: 0,
      total_ligas: 5,
      total_americanos: 0,
      sets_favor_total: 40,
      sets_contra_total: 20,
      racha_actual: "",
      ultima_actividad: null,
      updated_at: "2026-11-28T00:00:00Z",
    },
  } as unknown as RivieraJugadorWithStats;
}

describe("Regresión ajustes manuales de puntos → historial + ledger oficial + ranking público", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetUser.mockResolvedValue({
      data: { user: { id: "admin-1" } },
      error: null,
    });
  });

  it("1) ajuste positivo mete al jugador al podio, ajuste negativo lo saca, reintento no duplica y dos ajustes del mismo importe crean dos movimientos distintos", async () => {
    const participaciones: SimParticipacion[] = [];
    const ledgerByParticipacion = new Map<string, SimLedgerRow>();
    const playerKeyById: Record<string, string> = {
      "jug-test": "key-test",
      "jug-1": "key-1",
      "jug-2": "key-2",
      "jug-3": "key-3",
    };

    // Saldos base multi-club (jug-test arranca en #4 con 1,400 pts: 1,000 club A + 400 club B)
    ledgerByParticipacion.set("base-test-a", {
      participacion_id: "base-test-a",
      official_player_key: "key-test",
      source_organizer_id: "club-riviera",
      points: 1000,
      metadata: {},
    });
    ledgerByParticipacion.set("base-test-b", {
      participacion_id: "base-test-b",
      official_player_key: "key-test",
      source_organizer_id: "club-otro",
      points: 400,
      metadata: {},
    });
    ledgerByParticipacion.set("base-1", {
      participacion_id: "base-1",
      official_player_key: "key-1",
      source_organizer_id: "club-otro",
      points: 1740,
      metadata: {},
    });
    ledgerByParticipacion.set("base-2", {
      participacion_id: "base-2",
      official_player_key: "key-2",
      source_organizer_id: "club-otro",
      points: 1670,
      metadata: {},
    });
    ledgerByParticipacion.set("base-3", {
      participacion_id: "base-3",
      official_player_key: "key-3",
      source_organizer_id: "club-riviera",
      points: 1590,
      metadata: {},
    });

    const getOfficialTotal = (key: string) => {
      let sum = 0;
      ledgerByParticipacion.forEach((row) => {
        if (row.official_player_key === key) sum += row.points;
      });
      return Math.max(0, sum);
    };

    const getPublicPodium = () =>
      [
        { id: "jug-1", nombre: "Jugador Uno", pts: getOfficialTotal("key-1") },
        { id: "jug-2", nombre: "Jugador Dos", pts: getOfficialTotal("key-2") },
        { id: "jug-3", nombre: "Jugador Tres", pts: getOfficialTotal("key-3") },
        {
          id: "jug-test",
          nombre: "Jugador Prueba",
          pts: getOfficialTotal("key-test"),
        },
      ].sort((a, b) => b.pts - a.pts || a.nombre.localeCompare(b.nombre, "es"));

    let failNextCall = false;

    mockRpc.mockImplementation(async (fn: string, params: Record<string, unknown>) => {
      if (fn !== "registrar_participacion_jugador_con_ledger") {
        return { data: null, error: null };
      }
      if (failNextCall) {
        failNextCall = false;
        return { data: null, error: new Error("Timeout de red simulado") };
      }

      const jugadorId = String(params.p_jugador_id);
      const eventoId = String(params.p_evento_id);
      const puntos = Number(params.p_puntos_obtenidos ?? 0);
      const metadata = (params.p_metadata ?? {}) as Record<string, unknown>;

      // Idempotencia por (jugador_id, evento_id) como en registrar_participacion_jugador
      let existing = participaciones.find(
        (p) => p.jugador_id === jugadorId && p.evento_id === eventoId
      );
      if (!existing) {
        existing = {
          id: `part-${eventoId}`,
          jugador_id: jugadorId,
          evento_id: eventoId,
          evento_nombre: String(params.p_evento_nombre ?? ""),
          puntos_obtenidos: puntos,
          metadata,
        };
        participaciones.push(existing);
      }

      // Escritura atómica en ledger oficial con signo (ON CONFLICT participacion_id)
      ledgerByParticipacion.set(existing.id, {
        participacion_id: existing.id,
        official_player_key: playerKeyById[jugadorId],
        source_organizer_id: String(metadata.organizador_id ?? "club-riviera"),
        points: puntos,
        metadata,
      });

      return {
        data: { ok: true, participacion_id: existing.id },
        error: null,
      };
    });

    const onSaved = jest.fn().mockResolvedValue(undefined);
    const onClose = jest.fn();

    const { rerender } = render(
      <JugadorAjustePuntosModal
        open={true}
        jugador={makeJugador("jug-test", "Jugador Prueba", 1400)}
        organizadorId="club-riviera"
        onClose={onClose}
        onSaved={onSaved}
      />
    );

    // 1) Ajuste positivo (+400) con error transitorio seguido de reintento:
    //    debe reutilizar el mismo operationId y crear UN solo movimiento (+400 -> 1,800 pts -> #1 en podio!)
    failNextCall = true;
    fireEvent.change(screen.getByLabelText("Puntos a sumar o restar"), {
      target: { value: "400" },
    });
    fireEvent.change(screen.getByLabelText("Motivo (visible al jugador)"), {
      target: { value: "Bono torneo" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));

    await waitFor(() => {
      expect(screen.getByText(/Timeout de red simulado/i)).toBeInTheDocument();
    });

    // Reintentar misma operación
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    expect(mockRpc).toHaveBeenCalledTimes(2);
    const firstOpId = mockRpc.mock.calls[0][1].p_evento_id;
    const retryOpId = mockRpc.mock.calls[1][1].p_evento_id;
    expect(retryOpId).toBe(firstOpId);
    expect(participaciones).toHaveLength(1);
    expect(getOfficialTotal("key-test")).toBe(1800);
    expect(getPublicPodium().slice(0, 3).map((p) => p.nombre)).toEqual([
      "Jugador Prueba",
      "Jugador Uno",
      "Jugador Dos",
    ]);

    // 2) Ajuste negativo (-600): baja a 1,200 pts -> sale del podio (#4)!
    rerender(
      <JugadorAjustePuntosModal
        open={false}
        jugador={makeJugador("jug-test", "Jugador Prueba", 1800)}
        organizadorId="club-riviera"
        onClose={onClose}
        onSaved={onSaved}
      />
    );
    rerender(
      <JugadorAjustePuntosModal
        open={true}
        jugador={makeJugador("jug-test", "Jugador Prueba", 1800)}
        organizadorId="club-riviera"
        onClose={onClose}
        onSaved={onSaved}
      />
    );

    fireEvent.change(screen.getByLabelText("Puntos a sumar o restar"), {
      target: { value: "-600" },
    });
    fireEvent.change(screen.getByLabelText("Motivo (visible al jugador)"), {
      target: { value: "Correccion captura" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(2);
    });

    expect(getOfficialTotal("key-test")).toBe(1200);
    expect(getPublicPodium().slice(0, 3).map((p) => p.nombre)).toEqual([
      "Jugador Uno",
      "Jugador Dos",
      "Jugador Tres",
    ]);
    expect(getPublicPodium()[3]).toMatchObject({
      nombre: "Jugador Prueba",
      pts: 1200,
    });

    // 3) Dos ajustes legítimos del mismo importe (+50 y +50) -> dos movimientos distintos (+100 total)
    for (const motivo of ["Correccion A", "Correccion B"]) {
      rerender(
        <JugadorAjustePuntosModal
          open={false}
          jugador={makeJugador("jug-test", "Jugador Prueba", 1200)}
          organizadorId="club-riviera"
          onClose={onClose}
          onSaved={onSaved}
        />
      );
      rerender(
        <JugadorAjustePuntosModal
          open={true}
          jugador={makeJugador("jug-test", "Jugador Prueba", 1200)}
          organizadorId="club-riviera"
          onClose={onClose}
          onSaved={onSaved}
        />
      );
      fireEvent.change(screen.getByLabelText("Puntos a sumar o restar"), {
        target: { value: "50" },
      });
      fireEvent.change(screen.getByLabelText("Motivo (visible al jugador)"), {
        target: { value: motivo },
      });
      fireEvent.click(screen.getByRole("button", { name: "Aplicar ajuste" }));
      await waitFor(() => {
        expect(onClose).toHaveBeenCalled();
      });
    }

    expect(participaciones).toHaveLength(4);
    expect(getOfficialTotal("key-test")).toBe(1300);
    // Los otros jugadores conservan exactamente sus puntos intactos
    expect(getOfficialTotal("key-1")).toBe(1740);
    expect(getOfficialTotal("key-2")).toBe(1670);
    expect(getOfficialTotal("key-3")).toBe(1590);
  });

  it("2) contrato SQL de migración 0150: permite ajuste_manual con signo en ledger y reconciliación idempotente", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../../supabase/migrations/0150_manual_adjustments_official_ledger.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");

    expect(sql).toMatch(/DROP CONSTRAINT IF EXISTS riviera_official_points_ledger_points_check/i);
    expect(sql).toMatch(/subtipo'\)\s*=\s*'ajuste_manual'\s*AND\s*points\s*<>\s*0/i);
    expect(sql).not.toMatch(/RETURN jsonb_build_object\('status', 'skipped', 'reason', 'ajuste_manual'\)/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.reconcile_manual_adjustments_official_ledger/i);
    expect(sql).toMatch(/NOT EXISTS\s*\(\s*SELECT 1\s+FROM public\.riviera_official_points_ledger/i);
    expect(sql).toMatch(/ON CONFLICT \(participacion_id\) DO UPDATE/i);
  });
});
