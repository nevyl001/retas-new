import { computeJornadaPublicStats } from "../../liga/jornadaStats";
import { isEquiposModalidad, isFlexLeague } from "../../liga/ligaModalidad";
import {
  ligaPodioLugarLabel,
  ligaPodioPlacement,
  resolveLigaPodio,
  type LigaPodioEntry,
} from "../../liga/ligaPodioRanking";
import { latestIsoTimestamp } from "../../matchDate";
import { getLigaById } from "../../../services/ligaService";
import { supabase } from "../../supabaseClient";
import { formatLugarOrdinal } from "../historialDisplay";
import { buildLigaJornadaPartidosDetalleByJugadorId } from "../buildLigaJornadaPartidosDetalle";
import {
  resolveJugadorForEventSync,
  runParallelPlayerParticipacionSync,
  toExcludedJugadorIdSet,
  type PlayerParticipacionSyncResult,
} from "../careerEventPipeline/careerEventPlayerSync";
import type { CareerEventAssertionFailure } from "../careerEventPipeline/types";
import {
  enrichMetadataWithPartidosDetalle,
  summarizePartidosDetalle,
} from "../../shared/buildPartidosDetalle";
import type { JugadorResultado } from "../types";
import {
  type CareerEventSyncOutcome,
  type CareerEventSyncOptions,
  type PlayerAgg,
  hostClubMetadata,
  playerSyncFromPersist,
  registrarPuntosRanking,
  refreshJugadorStatsBatch,
} from "./core";

// ---------------------------------------------------------------------------
// Liga
// ---------------------------------------------------------------------------

export async function syncLigaJornada(
  ligaId: string,
  jornadaNumero: number,
  userId: string,
  options?: CareerEventSyncOptions
): Promise<CareerEventSyncOutcome> {
  try {
    const detalle = await getLigaById(ligaId);
    // Carrera Riviera pertenece al club dueño de la liga, no al actor de la sesión
    // (p. ej. master admin reparando). INSERT RLS acepta dueño o is_master_admin.
    const organizadorId =
      (detalle.organizador_id && String(detalle.organizador_id).trim()) ||
      userId;
    if (isFlexLeague(detalle.modalidad)) {
      const jornadaFlex = detalle.jornadas.find(
        (j) => j.numero === jornadaNumero
      );
      if (!jornadaFlex || jornadaFlex.estado !== "completed") {
        return { touchedJugadorIds: [], syncFailures: [] };
      }
      const { error: flexErr } = await supabase.rpc(
        "sync_flex_jornada_career_participaciones",
        { p_jornada_id: jornadaFlex.id }
      );
      if (flexErr) {
        console.error(
          "[riviera-jugadores] syncLigaJornada(flex): error",
          flexErr
        );
        return {
          touchedJugadorIds: [],
          syncFailures: [
            {
              code: "sync_failed",
              message: `No se pudo sincronizar historial de Liga Flex (Jornada ${jornadaNumero}): ${flexErr.message}`,
              severity: "critical",
            },
          ],
        };
      }
      if (typeof supabase.from === "function") {
        try {
          const { aplicarRatingsPendientesLiga } = await import(
            "../aplicarRatingPartido"
          );
          await aplicarRatingsPendientesLiga(ligaId, organizadorId, {
            jornadaId: jornadaFlex.id,
            force: true,
          });
        } catch (ratingErr) {
          console.warn("[rating] syncLigaJornada(flex):", ratingErr);
        }
      }
      return { touchedJugadorIds: [], syncFailures: [] };
    }
    const jornada = detalle.jornadas.find((j) => j.numero === jornadaNumero);
    if (!jornada) {
      console.error(
        "[riviera-jugadores] syncLigaJornada: jornada no encontrada",
        jornadaNumero
      );
      return {
        touchedJugadorIds: [],
        syncFailures: [
          {
            code: "sync_failed",
            message: `Jornada ${jornadaNumero} no encontrada en la liga.`,
            severity: "critical",
          },
        ],
      };
    }

    const jugadoresById = new Map(
      detalle.jugadores.map((j) => [j.id, j] as const)
    );
    for (const eq of detalle.equipos ?? []) {
      if (eq.jugador1) jugadoresById.set(eq.jugador1.id, eq.jugador1);
      if (eq.jugador2) jugadoresById.set(eq.jugador2.id, eq.jugador2);
    }

    const resolveJugador = (
      pareja: { jugador1_id: string; jugador2_id: string; jugador1?: { id: string; nombre: string } | null; jugador2?: { id: string; nombre: string } | null; equipo_id?: string | null },
      slot: 1 | 2
    ): { id: string; nombre: string } | null => {
      const nested = slot === 1 ? pareja.jugador1 : pareja.jugador2;
      if (nested?.id) {
        return { id: nested.id, nombre: nested.nombre || "Jugador" };
      }
      const legacyId = slot === 1 ? pareja.jugador1_id : pareja.jugador2_id;
      const fromMap = jugadoresById.get(legacyId);
      if (fromMap) return { id: fromMap.id, nombre: fromMap.nombre };
      if (pareja.equipo_id) {
        const eq = (detalle.equipos ?? []).find((e) => e.id === pareja.equipo_id);
        const fromEq = slot === 1 ? eq?.jugador1 : eq?.jugador2;
        if (fromEq) return { id: fromEq.id, nombre: fromEq.nombre };
      }
      if (legacyId) return { id: legacyId, nombre: "Jugador" };
      return null;
    };

    const parejas = jornada.parejas ?? [];
    const partidos = (jornada.partidos ?? []).filter(
      (p) => p.estado === "completed"
    );
    // Incluye parejas de otras jornadas por id (por si un partido apunta a
    // un UUID huérfano) — no inventa jugadores.
    const parejaMap = new Map(
      detalle.jornadas.flatMap((j) => j.parejas ?? []).map((p) => [p.id, p])
    );
    for (const p of parejas) parejaMap.set(p.id, p);

    const agg = new Map<string, PlayerAgg>();

    const bumpLigaPlayer = (
      jugadorId: string,
      nombre: string,
      won: boolean,
      drew: boolean,
      sf: number,
      sc: number,
      pts: number,
      parejaCon?: string
    ) => {
      if (!agg.has(jugadorId)) {
        agg.set(jugadorId, {
          wins: 0,
          losses: 0,
          draws: 0,
          setsFavor: 0,
          setsContra: 0,
          puntosObtenidos: 0,
          nombre,
          legacyLigaJugadorId: jugadorId,
        });
      }
      const st = agg.get(jugadorId)!;
      if (drew) st.draws += 1;
      else if (won) st.wins += 1;
      else st.losses += 1;
      st.setsFavor += sf;
      st.setsContra += sc;
      st.puntosObtenidos += pts;
      if (parejaCon) {
        (st as PlayerAgg & { lastPareja?: string }).lastPareja = parejaCon;
      }
    };

    let skippedUnresolved = 0;
    for (const m of partidos) {
      const par1 = parejaMap.get(m.pareja1_id);
      const par2 = parejaMap.get(m.pareja2_id);
      if (!par1 || !par2) {
        skippedUnresolved += 1;
        continue;
      }

      const j1 = resolveJugador(par1, 1);
      const j2 = resolveJugador(par1, 2);
      const j3 = resolveJugador(par2, 1);
      const j4 = resolveJugador(par2, 2);
      if (!j1 || !j2 || !j3 || !j4) {
        skippedUnresolved += 1;
        continue;
      }

      const s1 = Number(m.score_pareja1 ?? 0);
      const s2 = Number(m.score_pareja2 ?? 0);

      const pareja2Label = `${j3.nombre} / ${j4.nombre}`;
      const pareja1Label = `${j1.nombre} / ${j2.nombre}`;

      const localWins = s1 > s2;
      const visitWins = s2 > s1;
      const draw = s1 === s2;

      if (draw) {
        for (const j of [j1, j2]) {
          bumpLigaPlayer(j.id, j.nombre, false, true, s1, s2, s1, pareja2Label);
        }
        for (const j of [j3, j4]) {
          bumpLigaPlayer(j.id, j.nombre, false, true, s2, s1, s2, pareja1Label);
        }
      } else if (localWins) {
        for (const j of [j1, j2]) {
          bumpLigaPlayer(j.id, j.nombre, true, false, s1, s2, s1, pareja2Label);
        }
        for (const j of [j3, j4]) {
          bumpLigaPlayer(j.id, j.nombre, false, false, s2, s1, s2, pareja1Label);
        }
      } else if (visitWins) {
        for (const j of [j1, j2]) {
          bumpLigaPlayer(j.id, j.nombre, false, false, s1, s2, s1, pareja2Label);
        }
        for (const j of [j3, j4]) {
          bumpLigaPlayer(j.id, j.nombre, true, false, s2, s1, s2, pareja1Label);
        }
      }
    }

    // Fallback: partidos completed pero sin poder armar agg desde marcadores
    // (parejas huérfanas / jugadores sin join). Sembrar desde roster de la
    // jornada para no cerrar en silencio con 0 historial.
    if (agg.size === 0 && partidos.length > 0 && parejas.length > 0) {
      for (const p of parejas) {
        const a = resolveJugador(p, 1);
        const b = resolveJugador(p, 2);
        if (a) bumpLigaPlayer(a.id, a.nombre, false, false, 0, 0, 0);
        if (b) bumpLigaPlayer(b.id, b.nombre, false, false, 0, 0, 0);
      }
    }

    if (partidos.length > 0 && agg.size === 0) {
      return {
        touchedJugadorIds: [],
        participacionEventoId: jornada.id,
        syncFailures: [
          {
            code: "sync_failed",
            message:
              `Jornada ${jornadaNumero}: ${partidos.length} partidos completados ` +
              `pero no se resolvieron jugadores` +
              (skippedUnresolved > 0
                ? ` (${skippedUnresolved} partidos sin pareja/jugador).`
                : "."),
            severity: "critical",
          },
        ],
      };
    }

    const eventoNombre = `Liga ${detalle.nombre} - Jornada ${jornada.numero}`;
    const scheduledDay = jornada.fecha?.trim() ?? "";
    // La fecha de la jornada es un día civil. No se mezcla con created_at:
    // new Date("YYYY-MM-DD") es medianoche UTC y en México cae el día anterior.
    const eventoEn = /^\d{4}-\d{2}-\d{2}$/.test(scheduledDay)
      ? scheduledDay
      : latestIsoTimestamp(
          jornada.created_at,
          ...(jornada.partidos ?? []).map((partido) => partido.created_at)
        );
    const jornadaStats = computeJornadaPublicStats(jornada, {
      parejasFijas: isEquiposModalidad(detalle.modalidad),
    });
    const partidosDetalleByJugador =
      buildLigaJornadaPartidosDetalleByJugadorId(jornada);
    const posByJugador = new Map(
      jornadaStats.rankingJugadores.map((j) => [j.jugadorId, j.posicion])
    );
    const totalJugadores = Math.max(
      jornadaStats.rankingJugadores.length,
      agg.size
    );

    const ganadorPareja = jornadaStats.ganadorPareja;
    const jornadaWinnerIds = new Set<string>();
    if (ganadorPareja) {
      const gp = parejaMap.get(ganadorPareja.parejaId) ??
        parejas.find((p) => p.id === ganadorPareja.parejaId);
      if (gp) {
        const w1 = resolveJugador(gp, 1);
        const w2 = resolveJugador(gp, 2);
        if (w1) jornadaWinnerIds.add(w1.id);
        if (w2) jornadaWinnerIds.add(w2.id);
      }
    }

    const excluded = toExcludedJugadorIdSet(options?.excludeJugadorIds);

    const parallelOutcome = await runParallelPlayerParticipacionSync(
      Array.from(agg.values()).map((st) => ({
        ctx: { nombre: st.nombre, legacyPlayerId: st.legacyLigaJugadorId },
        fn: async (): Promise<PlayerParticipacionSyncResult> => {
          const { jugadorId, failure } = await resolveJugadorForEventSync(
            {
              nombre: st.nombre,
              organizadorId,
              legacyLigaJugadorId: st.legacyLigaJugadorId,
              tipoEvento: "liga",
              eventoId: jornada.id,
            },
            excluded,
            options?.identityCache
          );
          if (failure) {
            return { failure };
          }
          if (!jugadorId) {
            return {
              failure: {
                code: "sync_failed",
                message: `No se pudo resolver a «${st.nombre}» para la jornada ${jornada.numero}.`,
                severity: "critical",
                details: {
                  legacyLigaJugadorId: st.legacyLigaJugadorId,
                  jornada_id: jornada.id,
                },
              },
            };
          }

          const posicion = st.legacyLigaJugadorId
            ? posByJugador.get(st.legacyLigaJugadorId)
            : undefined;

          const ganoJornada =
            !!st.legacyLigaJugadorId &&
            jornadaWinnerIds.has(st.legacyLigaJugadorId);

          const partidosDetalle = st.legacyLigaJugadorId
            ? (partidosDetalleByJugador.get(st.legacyLigaJugadorId) ?? [])
            : [];
          const detSummary = summarizePartidosDetalle(partidosDetalle);
          const partidosJugados =
            detSummary.jugados > 0
              ? detSummary.jugados
              : st.wins + st.losses + st.draws;
          const setsFavorLiga =
            detSummary.jugados > 0 ? detSummary.setsFavor : st.setsFavor;
          const setsContraLiga =
            detSummary.jugados > 0 ? detSummary.setsContra : st.setsContra;

          const metadata = enrichMetadataWithPartidosDetalle(
            {
              subtipo: "liga_jornada",
              ...hostClubMetadata(organizadorId),
              liga_id: ligaId,
              liga_nombre: detalle.nombre,
              jornada_numero: jornada.numero,
              jornada_ganada: ganoJornada,
              ...(partidosDetalle.length === 0
                ? {
                    partidos_ganados: st.wins,
                    partidos_perdidos: st.losses,
                    partidos_jugados: partidosJugados,
                    partidos_empatados: st.draws,
                  }
                : {}),
              modalidad: "liga",
              modalidad_label: "Liga",
              posicion_jornada: posicion,
              total_participantes: totalJugadores,
              lugar:
                ganoJornada
                  ? `Ganador jornada ${jornada.numero}`
                  : posicion != null && posicion > 0
                    ? formatLugarOrdinal(posicion, totalJugadores)
                    : "Participación en jornada",
            },
            partidosDetalle
          );

          const persisted = await registrarPuntosRanking({
            jugadorId,
            tipoEvento: "liga",
            eventoId: jornada.id,
            eventoNombre,
            resultado: "participación",
            formato: "liga",
            calcParams: { jornadas_ganadas: ganoJornada ? 1 : 0 },
            setsFavor: setsFavorLiga,
            setsContra: setsContraLiga,
            parejaCon: (st as PlayerAgg & { lastPareja?: string }).lastPareja,
            upsertSubtipo: "liga_jornada",
            metadata,
            eventoEn,
          });

          if (!persisted) {
            return {
              failure: {
                code: "sync_failed",
                message: `No se persistió historial para «${st.nombre}» (jornada ${jornada.numero}).`,
                severity: "critical",
                jugadorId,
              },
            };
          }

          return playerSyncFromPersist(persisted);
        },
      }))
    );

    if (typeof supabase.from === "function") {
      try {
        const { aplicarRatingsPendientesLiga } = await import(
          "../aplicarRatingPartido"
        );
        await aplicarRatingsPendientesLiga(ligaId, organizadorId, {
          jornadaId: jornada.id,
          force: true,
        });
      } catch (ratingErr) {
        console.warn("[rating] syncLigaJornada:", ratingErr);
      }
    }

    if (
      partidos.length > 0 &&
      parallelOutcome.touchedJugadorIds.length === 0
    ) {
      return {
        touchedJugadorIds: [],
        participacionEventoId: jornada.id,
        syncFailures: [
          ...(parallelOutcome.syncFailures.length > 0
            ? parallelOutcome.syncFailures
            : [
                {
                  code: "sync_failed" as const,
                  message: `Jornada ${jornadaNumero}: no se escribió ninguna participación Riviera.`,
                  severity: "critical" as const,
                },
              ]),
        ],
      };
    }

    return {
      touchedJugadorIds: parallelOutcome.touchedJugadorIds,
      participacionEventoId: jornada.id,
      syncFailures:
        parallelOutcome.syncFailures.length > 0
          ? parallelOutcome.syncFailures
          : undefined,
    };
  } catch (e) {
    console.error("[riviera-jugadores] syncLigaJornada:", e);
    return {
      touchedJugadorIds: [],
      syncFailures: [
        {
          code: "sync_failed",
          message:
            e instanceof Error
              ? e.message
              : "Error sincronizando jornada de liga.",
          severity: "critical",
        },
      ],
    };
  }
}

/** +100 al inscribirse (una vez por temporada de liga). */
export async function syncLigaInscripcionRanking(
  ligaId: string,
  legacyLigaJugadorId: string,
  organizadorId: string,
  options?: CareerEventSyncOptions
): Promise<CareerEventSyncOutcome> {
  const syncFailures: CareerEventAssertionFailure[] = [];
  try {
    const detalle = await getLigaById(ligaId);
    const orgId =
      (detalle.organizador_id && String(detalle.organizador_id).trim()) ||
      organizadorId;
    const jugadorLiga = detalle.jugadores.find((j) => j.id === legacyLigaJugadorId);
    const nombre = jugadorLiga?.nombre ?? "Jugador";

    const { jugadorId, failure } = await resolveJugadorForEventSync(
      {
        nombre,
        organizadorId: orgId,
        legacyLigaJugadorId,
        tipoEvento: "liga",
        eventoId: ligaId,
      },
      toExcludedJugadorIdSet(options?.excludeJugadorIds),
      options?.identityCache
    );
    if (failure) {
      syncFailures.push(failure);
      return { touchedJugadorIds: [], syncFailures };
    }
    if (!jugadorId) return { touchedJugadorIds: [] };

    const persisted = await registrarPuntosRanking({
      jugadorId,
      tipoEvento: "liga",
      eventoId: ligaId,
      eventoNombre: `Liga ${detalle.nombre} — Inscripción`,
      resultado: "participación",
      formato: "liga",
      calcParams: { esNuevoEnLiga: true },
      metadata: {
        subtipo: "liga_inscripcion",
        ...hostClubMetadata(orgId),
        liga_id: ligaId,
        liga_nombre: detalle.nombre,
        modalidad: "liga",
        modalidad_label: "Liga",
        lugar: "Inscripción a la liga",
      },
      skipIfSubtipoExists: "liga_inscripcion",
    });
    if (!persisted) {
      return { touchedJugadorIds: [], participacionEventoId: ligaId };
    }
    return {
      touchedJugadorIds: [persisted.jugadorId],
      participacionEventoId: ligaId,
    };
  } catch (e) {
    console.error("[riviera-jugadores] syncLigaInscripcionRanking:", e);
    return { touchedJugadorIds: [] };
  }
}

function flattenPodioPlayers(entries: readonly LigaPodioEntry[]): Array<{
  posicion: LigaPodioEntry["posicion"];
  legacyLigaJugadorId: string;
  nombre: string;
  parejaCon: string | null;
}> {
  return entries.flatMap((entry) =>
    entry.players.map((player) => ({
      posicion: entry.posicion,
      legacyLigaJugadorId: player.legacyLigaJugadorId,
      nombre: player.nombre,
      parejaCon:
        entry.players.find(
          (other) => other.legacyLigaJugadorId !== player.legacyLigaJugadorId
        )?.nombre ?? null,
    }))
  );
}

/** Podio final al cerrar la liga (+500 / +250 / +100 por jugador). */
export async function syncLigaFinalPodio(
  ligaId: string,
  organizadorId: string,
  options?: CareerEventSyncOptions
): Promise<CareerEventSyncOutcome> {
  const excluded = toExcludedJugadorIdSet(options?.excludeJugadorIds);
  try {
    const detalle = await getLigaById(ligaId);
    const orgId =
      (detalle.organizador_id && String(detalle.organizador_id).trim()) ||
      organizadorId;
    const resolution = resolveLigaPodio(detalle);
    if (resolution.entries.length === 0) {
      return {
        touchedJugadorIds: [],
        syncFailures: [
          {
            code: "sync_failed",
            message:
              resolution.reason ??
              "No hay un podio oficial para registrar en la carrera.",
            severity: "critical",
          },
        ],
      };
    }

    const slotFailures: CareerEventAssertionFailure[] = resolution.missingSlots.map(
      (slot) => ({
        code: "sync_failed",
        message: `Podio posición ${slot.posicion}: pareja ${slot.parejaId} sin los dos jugadores.`,
        severity: "critical" as const,
        details: { posicion: slot.posicion, parejaId: slot.parejaId },
      })
    );

    const podioPlayers = flattenPodioPlayers(resolution.entries);
    const parallelOutcome = await runParallelPlayerParticipacionSync(
      podioPlayers.map(({ posicion, legacyLigaJugadorId, nombre, parejaCon }) => ({
        ctx: { nombre, legacyPlayerId: legacyLigaJugadorId },
        fn: async (): Promise<PlayerParticipacionSyncResult> => {
          const { jugadorId, failure } = await resolveJugadorForEventSync(
            {
              nombre,
              organizadorId: orgId,
              legacyLigaJugadorId,
              tipoEvento: "liga",
              eventoId: ligaId,
            },
            excluded,
            options?.identityCache
          );
          if (failure) {
            return { failure };
          }
          if (!jugadorId) {
            return {
              failure: {
                code: "missing_player_identity",
                message: `Sin Riviera ID para ${nombre} (${legacyLigaJugadorId}) en el podio.`,
                severity: "critical",
                jugadorId: legacyLigaJugadorId,
              },
            };
          }

          const resultado: JugadorResultado =
            posicion === 1 ? "victoria" : posicion === 2 ? "derrota" : "empate";
          const placement = ligaPodioPlacement(posicion);

          const persisted = await registrarPuntosRanking({
            jugadorId,
            tipoEvento: "liga",
            eventoId: ligaId,
            eventoNombre: `Liga ${detalle.nombre} — Podio final`,
            resultado,
            formato: "liga",
            calcParams: { posicion_final: posicion },
            parejaCon: parejaCon ?? undefined,
            metadata: {
              subtipo: "liga_podio_final",
              ...hostClubMetadata(orgId),
              liga_id: ligaId,
              liga_nombre: detalle.nombre,
              posicion_final: posicion,
              placement,
              campeon_torneo: posicion === 1,
              subcampeon_torneo: posicion === 2,
              // El título no es un partido: no suma victoria/derrota de cancha.
              partidos_ganados: 0,
              partidos_perdidos: 0,
              partidos_empatados: 0,
              modalidad: "liga",
              modalidad_label: "Liga",
              lugar: ligaPodioLugarLabel(posicion),
              podio_source: resolution.source,
            },
          });

          return playerSyncFromPersist(persisted);
        },
      }))
    );

    const syncFailures = [
      ...slotFailures,
      ...parallelOutcome.syncFailures,
    ];
    return {
      touchedJugadorIds: parallelOutcome.touchedJugadorIds,
      participacionEventoId: ligaId,
      syncFailures: syncFailures.length > 0 ? syncFailures : undefined,
    };
  } catch (e) {
    console.error("[riviera-jugadores] syncLigaFinalPodio:", e);
    return { touchedJugadorIds: [] };
  }
}

// ---------------------------------------------------------------------------
// Americano Dinámico
// ---------------------------------------------------------------------------

/** Re-sincroniza jornadas de liga completadas (metadata de partidos W/L + stats). */
export async function backfillLigaJornadaHistorial(
  organizadorId: string
): Promise<number> {
  let count = 0;
  try {
    const { data: ligas, error } = await supabase
      .from("ligas")
      .select("id")
      .eq("organizador_id", organizadorId);

    if (error || !ligas?.length) return 0;

    for (const liga of ligas) {
      const detalle = await getLigaById(String(liga.id));
      for (const jornada of detalle.jornadas) {
        if (jornada.estado !== "completed") continue;
        const outcome = await syncLigaJornada(
          String(liga.id),
          jornada.numero,
          organizadorId
        );
        await refreshJugadorStatsBatch(outcome.touchedJugadorIds);
        count += 1;
      }
    }
  } catch (e) {
    console.error("[riviera-jugadores] backfillLigaJornadaHistorial:", e);
  }
  return count;
}