import React, { useEffect, useMemo, useRef, useState } from "react";
import * as clubExperience from "../../club-experience";
import type { LigaDetalle, LigaJornada, LigaJugadorPoolItem, LigaPartido } from "../../lib/liga/types";
import {
  FLEX_MAX_ROUNDS,
  FLEX_MAX_SEASON_JORNADAS,
  FLEX_MIN_SEASON_JORNADAS,
} from "../../lib/liga/flex/constants";
import { clampFlexSeasonJornadas } from "../../lib/liga/flex/season";
import { resolveFlexJornadaCupo } from "../../lib/liga/flex/cupo";
import { costoJornadaLabel, parseCostoJornada, resolveCostoJornada } from "../../lib/liga/flex/costoJornada";
import {
  adjustFlexTarget,
  flexActiveRound,
  flexRoundActionVisible,
  flexRoundEditMode,
  flexScoredRoundFloor,
  nextFlexRoundAction,
  resetFlexJornadaGuard,
} from "../../lib/liga/flex/roundControl";
import {
  generateFlexNextRound,
  officialFlexLayout,
  scheduleHasCapturedResults,
  type FlexPlannedMatch,
} from "../../lib/liga/flex/schedule";
import { rankFlexJornada } from "../../lib/liga/flex/standings";
import { honorResolution, rankFlexSeason } from "../../lib/liga/flex/season";
import { windowMinutes } from "../../lib/liga/flex/time";
import { JUGADOR_CATEGORIA_LABELS } from "../../lib/rivieraJugadores/constants";
import { aplicarRatingsPendientesFlex } from "../../lib/rivieraJugadores/aplicarRatingPartido";
import {
  adjustFlexRounds,
  applyFlexJornada,
  confirmFlexRound,
  correctFlexMatch,
  loadFlexConfirmedRounds,
  loadFlexLeague,
  computeAutoPromotedParticipantes,
  promoteFlexReserva,
  removeFlexReserva,
  reopenFlexLeague,
  resizeFlexCalendar,
  resetFlexJornada,
  saveFlexJornadaSetup,
  saveFlexMatchScore,
  saveFlexRound,
  setFlexParticipantes,
  startFlexJornada,
  updateFlexConvocatoriaCupo,
  type FlexBundle,
  type FlexJornadaRow,
} from "../../services/ligaFlexService";
import { Button } from "../ui";
import { Modal } from "../ui/Modal";
import { TablerIcon } from "../ui/TablerIcon";
import { LigaPageShell } from "./LigaPageShell";
import { navigateJugadoresLista } from "../jugadores/jugadoresGeneroNav";
import { navigateLiga } from "./ligaNav";
import { publicLigaJornadaUrl, publicLigaUrl } from "../../services/ligaService";
import { FlexConvocatoriaWhatsAppPanel } from "./FlexConvocatoriaWhatsAppPanel";
import { FlexLeagueEditor } from "./FlexLeagueEditor";
import "./liga-flex.css";

type Props = {
  detalle: LigaDetalle;
  pool: LigaJugadorPoolItem[];
  onReload: () => void;
  onDatosGuardados?: (datos: Pick<LigaDetalle, "nombre" | "fecha_inicio">) => void;
};

export type FlexAdminTab = "jornadas" | "clasificacion" | "jugadores" | "resumen";
export type FlexJornadaSubTab = "partidos" | "convocatoria" | "config";
export type FlexMatchFilter = "todos" | "pendientes" | "jugados";

export type FlexJornadaVisualState =
  | "pendiente"
  | "configurada"
  | "en_curso"
  | "finalizada";

export function resolveFlexJornadaVisualState(
  jornada: LigaJornada,
  flexRow: FlexJornadaRow | null | undefined,
  participantCount: number
): {
  key: FlexJornadaVisualState;
  label: string;
} {
  if (jornada.estado === "completed") {
    return { key: "finalizada", label: "Finalizada" };
  }
  if (jornada.estado === "in_progress") {
    return { key: "en_curso", label: "En curso" };
  }
  const hasConfirmedSchedule =
    flexRow?.programacionEstado === "confirmada" ||
    (jornada.partidos?.length ?? 0) > 0;
  const hasSetupData =
    hasConfirmedSchedule ||
    Boolean(jornada.fecha) ||
    participantCount >= 12;
  if (hasSetupData) {
    return { key: "configurada", label: "Configurada" };
  }
  return { key: "pendiente", label: "Pendiente" };
}

function formatShortDate(fecha: string | null | undefined): string | null {
  if (!fecha) return null;
  const parts = fecha.split("-").map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return fecha;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(d.getTime())) return fecha;
  return d.toLocaleDateString("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function FlexPlayerAvatar({
  fotoUrl,
  nombre,
  size = "md",
  className = "",
}: {
  fotoUrl?: string | null;
  nombre: string;
  size?: "xs" | "sm" | "md";
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [fotoUrl]);

  const showPhoto = Boolean(fotoUrl && !failed);
  const classes = ["liga-flex-avatar", `is-${size}`, showPhoto ? "has-photo" : "is-fallback", className]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes}>
      {showPhoto ? (
        <img
          src={fotoUrl ?? undefined}
          alt={nombre}
          className="liga-flex-avatar__img"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <img
          src="/riviera-open-isotipo-white.png"
          alt={nombre}
          className="liga-flex-avatar__fallback"
        />
      )}
    </span>
  );
}

export const LigaFlexAdmin: React.FC<Props> = ({ detalle, pool, onReload, onDatosGuardados }) => {
  const clubEyebrow =
    typeof clubExperience.useClubModeEyebrow === "function"
      ? clubExperience.useClubModeEyebrow()
      : undefined;
  const branding =
    typeof clubExperience.useBranding === "function"
      ? clubExperience.useBranding()
      : undefined;
  const clubName = branding?.nombre || clubEyebrow || "Riviera Open";

  const [activeTab, setActiveTab] = useState<FlexAdminTab>("jornadas");
  const [jornadaSubTab, setJornadaSubTab] = useState<FlexJornadaSubTab>("partidos");
  const [matchFilter, setMatchFilter] = useState<FlexMatchFilter>("todos");
  const [courtFilter, setCourtFilter] = useState<string>("todas");
  const [bundle, setBundle] = useState<FlexBundle | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pickedRound, setPickedRound] = useState<number | null>(null);
  const [confirmedRounds, setConfirmedRounds] = useState<number[]>([]);
  const [resetOpen, setResetOpen] = useState(false);
  const [editingLeague, setEditingLeague] = useState(false);
  const [resetText, setResetText] = useState("");
  const [query, setQuery] = useState("");
  const [directoryQuery, setDirectoryQuery] = useState("");
  const [directoryShown, setDirectoryShown] = useState(12);
  const [poolShown, setPoolShown] = useState(12);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cupoText, setCupoText] = useState("");
  const [correctionMotivo, setCorrectionMotivo] = useState("");
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const autoCloseAttempted = useRef<string | null>(null);
  const [correction, setCorrection] = useState<{
    partido: LigaPartido;
    scoreA: number;
    scoreB: number;
  } | null>(null);
  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [savedMatchId, setSavedMatchId] = useState<string | null>(null);
  const [confirmedScores, setConfirmedScores] = useState<Record<string, LigaPartido>>({});
  const [reopenMotivo, setReopenMotivo] = useState("");
  const [calendarTarget, setCalendarTarget] = useState(FLEX_MIN_SEASON_JORNADAS);
  const [copiedLinkKey, setCopiedLinkKey] = useState<"liga" | "jornada" | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const sortedJornadas = useMemo(
    () => detalle.jornadas.slice().sort((a, b) => a.numero - b.numero),
    [detalle.jornadas]
  );

  const refresh = async () => {
    const next = await loadFlexLeague(detalle.id);
    setBundle(next);
    setSelectedId((current) => current ?? sortedJornadas[0]?.id ?? null);
  };

  useEffect(() => {
    const organizadorId = detalle.organizador_id;
    if (!organizadorId) return;
    void aplicarRatingsPendientesFlex(detalle.id, organizadorId).catch((error) => {
      console.warn("[rating] flex pendientes:", error);
    });
  }, [detalle.id, detalle.organizador_id]);

  useEffect(() => {
    let active = true;
    void loadFlexLeague(detalle.id)
      .then((next) => {
        if (!active) return;
        setBundle(next);
        setSelectedId((current) => current ?? sortedJornadas[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "No se pudo cargar Flex League.");
      });
    return () => {
      active = false;
    };
  }, [detalle.id, detalle.estado, sortedJornadas]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const player of pool) map.set(player.id, player.nombre);
    for (const player of detalle.jugadores) map.set(player.id, player.nombre);
    return map;
  }, [pool, detalle.jugadores]);

  const playerDetailsById = useMemo(() => {
    const map = new Map<string, LigaJugadorPoolItem>();
    for (const player of detalle.jugadores) {
      map.set(player.id, {
        ...player,
        categoria: null,
        riviera_id: null,
        foto_url: null,
      });
    }
    for (const player of pool) {
      map.set(player.id, player);
    }
    return map;
  }, [pool, detalle.jugadores]);

  const jornada = sortedJornadas.find((item) => item.id === selectedId) ?? sortedJornadas[0] ?? null;
  // Hasta que el padre entregue el detalle actualizado, mostrar el resultado
  // confirmado por la RPC sin mutar las props ni adelantar cambios al servidor.
  useEffect(() => setConfirmedScores({}), [detalle.jornadas]);
  const partidos = useMemo(
    () => hydrateFlexPartidos(
      (jornada?.partidos ?? []).map((p) => confirmedScores[p.id] ?? p),
      jornada?.parejas ?? []
    ),
    [jornada, confirmedScores]
  );
  const flex = bundle?.jornadas.find((item) => item.jornadaId === jornada?.id) ?? null;
  const participantIds = useMemo(
    () => (jornada ? bundle?.participantes[jornada.id] ?? [] : []),
    [jornada, bundle]
  );
  const reserveIds = useMemo(
    () => (jornada ? bundle?.reservas?.[jornada.id] ?? [] : []),
    [jornada, bundle]
  );
  const layout = officialFlexLayout(participantIds.length, flex?.canchas ?? 0);
  const hasScores = scheduleHasCapturedResults(
    (jornada?.partidos ?? []).map((partido) => ({
      scoreA: partido.score_pareja1,
      scoreB: partido.score_pareja2,
    }))
  );
  const generatedRounds = useMemo(
    () => Array.from(new Set(partidos.map((partido) => partido.ronda))).sort((a, b) => a - b),
    [partidos]
  );
  const roundScores = useMemo(
    () =>
      partidos.map((partido) => ({
        round: partido.ronda,
        scoreA: partido.score_pareja1,
        scoreB: partido.score_pareja2,
      })),
    [partidos]
  );
  const openRound =
    generatedRounds.find((ronda) =>
      roundScores
        .filter((match) => match.round === ronda)
        .some((match) => match.scoreA == null || match.scoreB == null)
    ) ?? generatedRounds[generatedRounds.length - 1] ?? null;
  const shownRound =
    pickedRound != null && generatedRounds.includes(pickedRound) ? pickedRound : openRound;
  const shownMatches = partidos
    .filter((partido) => partido.ronda === shownRound)
    .slice()
    .sort((a, b) => (a.cancha ?? 0) - (b.cancha ?? 0));
  const roundAction =
    flex == null
      ? null
      : nextFlexRoundAction({
          target: flex.rondas,
          generatedRounds,
          confirmedRounds,
          matches: roundScores,
        });
  const seasonClosed = detalle.estado === "completed";
  const jornadaCompleted = jornada?.estado === "completed";
  const roundEditMode = flexRoundEditMode({
    round: shownRound,
    confirmedRounds,
    jornadaCompleted,
    seasonClosed,
  });
  const activeRound = flexActiveRound(roundAction, generatedRounds);
  const roundActionShown = flexRoundActionVisible(
    roundAction,
    shownRound,
    generatedRounds
  );

  // Cambiar de ronda o de jornada cancela cualquier edición en curso.
  useEffect(() => {
    setEditingMatchId(null);
  }, [shownRound, jornada?.id]);

  useEffect(() => {
    setMatchFilter("todos");
  }, [jornada?.id]);

  const closeCorrection = () => {
    setCorrection(null);
    setCorrectionMotivo("");
    setCorrectionError(null);
  };

  const submitCorrection = async () => {
    if (busy || !correction) return;
    setBusy(true);
    setCorrectionError(null);
    try {
      const outcome = await correctFlexMatch({
        partidoId: correction.partido.id,
        scoreA: correction.scoreA,
        scoreB: correction.scoreB,
        motivo: correctionMotivo,
      });
      if (outcome.needsResolution) {
        setCorrectionError(
          outcome.error || "No se pudo actualizar la clasificación de la jornada."
        );
        return;
      }
      const partidoId = correction.partido.id;
      setConfirmedScores((prev) => ({
        ...prev,
        [partidoId]: {
          ...correction.partido,
          score_pareja1: correction.scoreA,
          score_pareja2: correction.scoreB,
          estado: "completed",
        },
      }));
      closeCorrection();
      setEditingMatchId(null);
      setSavedMatchId(partidoId);
      setError(null);
      setNotice(null);
      try {
        await refresh();
        setNotice(jornadaCompleted
          ? "Marcador corregido. Se actualizaron la clasificación y los puntos."
          : "Marcador corregido. Clasificación provisional actualizada.");
      } catch {
        setError("El marcador se guardó. No se pudo actualizar la clasificación. Vuelve a abrir la jornada para consultarla.");
      }
      onReload();
    } catch (err) {
      setCorrectionError(
        err instanceof Error ? err.message : "No se pudo corregir el marcador."
      );
    } finally {
      setBusy(false);
    }
  };
  const scoredFloor = flexScoredRoundFloor(roundScores);
  const matchesWithResult = roundScores.filter(
    (match) => match.scoreA != null || match.scoreB != null
  ).length;
  const resetGuard = resetFlexJornadaGuard({
    seasonClosed: detalle.estado === "completed",
    championJornada: bundle?.honores?.jornadaFinalId === jornada?.id,
  });
  const officialPoints = (bundle?.posiciones ?? []).filter(
    (row) => row.jornadaId === jornada?.id
  ).length;

  useEffect(() => {
    if (!jornada?.id) return;
    let active = true;
    void loadFlexConfirmedRounds(jornada.id)
      .then((rounds) => {
        if (active) setConfirmedRounds(rounds);
      })
      .catch(() => {
        if (active) setConfirmedRounds([]);
      });
    return () => {
      active = false;
    };
  }, [jornada?.id, bundle]);

  const season = useMemo(() => {
    if (!bundle) return null;
    return rankFlexSeason({
      awards: bundle.posiciones.map((row) => ({
        jornadaNumero: detalle.jornadas.find((j) => j.id === row.jornadaId)?.numero ?? 0,
        jugadorId: row.jugadorId,
        posicion: row.posicion,
        puntos: row.puntos,
      })),
      resolution: honorResolution(bundle.honores),
    });
  }, [bundle, detalle.jornadas]);

  const provisional = useMemo(() => {
    if (!jornada || jornada.estado === "completed") return null;
    const ids = bundle?.participantes[jornada.id] ?? [];
    return rankFlexJornada({
      players: ids.map((id) => ({ id, name: names.get(id) ?? "Jugador" })),
      matches: partidos.map(toScored),
    });
  }, [jornada, bundle, names, partidos]);

  // Métricas reales del header y temporada
  const completedJornadasCount = useMemo(
    () => sortedJornadas.filter((j) => j.estado === "completed").length,
    [sortedJornadas]
  );

  const nextJornada = useMemo(
    () =>
      sortedJornadas.find((j) => j.estado === "in_progress") ??
      sortedJornadas.find((j) => j.estado !== "completed") ??
      null,
    [sortedJornadas]
  );

  const nextJornadaFlex = useMemo(
    () => (nextJornada ? bundle?.jornadas.find((r) => r.jornadaId === nextJornada.id) ?? null : null),
    [nextJornada, bundle]
  );

  const seasonParticipantSet = useMemo(() => {
    const ids = new Set<string>();
    for (const p of detalle.jugadores) ids.add(p.id);
    for (const i of detalle.inscripciones) ids.add(i.jugador_id);
    if (bundle) {
      Object.values(bundle.participantes).forEach((list) => {
        list.forEach((id) => ids.add(id));
      });
      bundle.posiciones.forEach((pos) => ids.add(pos.jugadorId));
    }
    return ids;
  }, [detalle.jugadores, detalle.inscripciones, bundle]);

  const registeredPlayersCount =
    seasonParticipantSet.size > 0 ? seasonParticipantSet.size : pool.length;

  const convocatoriasByPlayer = useMemo(() => {
    const map = new Map<string, number[]>();
    if (!bundle) return map;
    for (const j of sortedJornadas) {
      const list = bundle.participantes[j.id] ?? [];
      for (const pid of list) {
        const arr = map.get(pid) ?? [];
        arr.push(j.numero);
        map.set(pid, arr);
      }
    }
    return map;
  }, [bundle, sortedJornadas]);

  const seasonPointsByPlayer = useMemo(() => {
    const map = new Map<string, { puntos: number; jj: number; posicion: number | null }>();
    if (season?.ok) {
      for (const row of season.rows) {
        map.set(row.jugadorId, {
          puntos: row.puntos,
          jj: row.jornadasJugadas,
          posicion: row.posicion,
        });
      }
    }
    return map;
  }, [season]);

  const copyLink = async (url: string, key: "liga" | "jornada" = "jornada") => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkKey(key);
      if (copyTimerRef.current != null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedLinkKey((prev) => (prev === key ? null : prev));
      }, 2000);
      setNotice("Enlace copiado.");
      setError(null);
    } catch {
      setError("No se pudo copiar el enlace.");
    }
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      await refresh();
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  };

  const playersOf = (ids: string[]) =>
    ids.map((id) => ({ id, name: names.get(id) ?? "Jugador" }));

  const availablePool = useMemo(() => {
    const selected = new Set([...participantIds, ...reserveIds]);
    const q = query.trim().toLowerCase();
    return pool.filter((player) => {
      if (selected.has(player.id)) return false;
      if (!q) return true;
      const text = `${player.nombre} ${player.riviera_id ?? ""} ${player.email ?? ""}`.toLowerCase();
      return text.includes(q);
    });
  }, [pool, query, participantIds, reserveIds]);

  useEffect(() => {
    setPoolShown(12);
  }, [query, selectedId]);

  useEffect(() => {
    setCourtFilter("todas");
  }, [selectedId, shownRound]);

  useEffect(() => {
    setDirectoryShown(12);
  }, [directoryQuery]);

  const visiblePool = availablePool.slice(0, poolShown);
  const poolRemaining = availablePool.length - visiblePool.length;

  const directoryPlayers = useMemo(() => {
    const q = directoryQuery.trim().toLowerCase();
    const allPlayers = Array.from(playerDetailsById.values());
    return allPlayers
      .filter((player) => {
        if (!q) return true;
        const text = `${player.nombre} ${player.riviera_id ?? ""} ${player.email ?? ""}`.toLowerCase();
        return text.includes(q);
      })
      .sort((a, b) => {
        const ptsA = seasonPointsByPlayer.get(a.id)?.puntos ?? -1;
        const ptsB = seasonPointsByPlayer.get(b.id)?.puntos ?? -1;
        if (ptsA !== ptsB) return ptsB - ptsA;
        const convA = convocatoriasByPlayer.get(a.id)?.length ?? 0;
        const convB = convocatoriasByPlayer.get(b.id)?.length ?? 0;
        if (convA !== convB) return convB - convA;
        return a.nombre.localeCompare(b.nombre, "es");
      });
  }, [playerDetailsById, directoryQuery, seasonPointsByPlayer, convocatoriasByPlayer]);

  const leagueStatusMeta = useMemo(() => {
    if (detalle.estado === "completed") {
      return { key: "completed", label: "Finalizada" };
    }
    if (detalle.estado === "archived") {
      return { key: "archived", label: "Archivada" };
    }
    if (detalle.estado === "in_progress" || completedJornadasCount > 0) {
      return { key: "in_progress", label: "En curso" };
    }
    return { key: "upcoming", label: "Publicada" };
  }, [detalle.estado, completedJornadasCount]);

  const cupoMax = useMemo(
    () =>
      resolveFlexJornadaCupo({
        jornadaCupo: flex?.cupoMax,
        ligaCupo: bundle?.config.jugadoresMax,
        canchas: flex?.canchas ?? detalle.canchas_disponibles,
      }),
    [flex?.cupoMax, bundle?.config.jugadoresMax, flex?.canchas, detalle.canchas_disponibles]
  );

  useEffect(() => {
    setCupoText(String(cupoMax));
  }, [cupoMax, jornada?.id]);

  const saveCupo = () => {
    const next = Number(cupoText);
    if (!Number.isInteger(next) || next < 4 || next > 16) {
      setCupoText(String(cupoMax));
      setError("El cupo de la convocatoria debe ser un número entre 4 y 16.");
      return;
    }
    if (!jornada || next === cupoMax) return;
    const jornadaId = jornada.id;
    const numero = jornada.numero;
    void run(async () => {
      await updateFlexConvocatoriaCupo(jornadaId, next);
      if (
        jornada.estado === "upcoming" &&
        partidos.length === 0 &&
        participantIds.length < next &&
        reserveIds.length > 0
      ) {
        const { nextParticipantes, promotedIds } =
          computeAutoPromotedParticipantes({
            participantes: participantIds,
            reservas: reserveIds,
            cupoMax: next,
          });
        if (promotedIds.length > 0) {
          await setFlexParticipantes(jornadaId, nextParticipantes);
          for (const promotedId of promotedIds) {
            await removeFlexReserva(jornadaId, promotedId);
          }
          const promotedNames = promotedIds
            .map((id) => names.get(id) ?? "Jugador")
            .join(", ");
          setNotice(
            `La convocatoria de la Jornada ${numero} queda en ${next} jugadores y ${promotedNames} ${
              promotedIds.length === 1
                ? "subió automáticamente de reserva a confirmado."
                : "subieron automáticamente de reserva a confirmados."
            }`
          );
          return;
        }
      }
      setNotice(`La convocatoria de la Jornada ${numero} queda en ${next} jugadores.`);
    });
  };

  const pendingMatchesCount = useMemo(
    () =>
      partidos.filter(
        (match) => match.score_pareja1 == null || match.score_pareja2 == null
      ).length,
    [partidos]
  );

  const scoredMatchesCount = partidos.length - pendingMatchesCount;
  const matchesProgressPercent =
    partidos.length > 0 ? Math.round((scoredMatchesCount / partidos.length) * 100) : 0;

  const courtOptions = useMemo(
    () =>
      Array.from(
        new Set(
          shownMatches
            .map((m) => m.cancha)
            .filter((c): c is number => typeof c === "number" && c > 0)
        )
      ).sort((a, b) => a - b),
    [shownMatches]
  );

  const filteredMatches = useMemo(() => {
    let base = shownMatches;
    if (courtFilter !== "todas") {
      const targetCourt = Number(courtFilter);
      base = base.filter((m) => m.cancha === targetCourt);
    }
    if (matchFilter === "pendientes") {
      return base.filter(
        (m) => m.score_pareja1 == null || m.score_pareja2 == null
      );
    }
    if (matchFilter === "jugados") {
      return base.filter(
        (m) => m.score_pareja1 != null && m.score_pareja2 != null
      );
    }
    return base;
  }, [shownMatches, matchFilter, courtFilter]);

  const pendingInShownRound = useMemo(
    () =>
      shownMatches.filter(
        (m) => m.score_pareja1 == null || m.score_pareja2 == null
      ).length,
    [shownMatches]
  );

  const scoredInShownRound = shownMatches.length - pendingInShownRound;

  const confirmedParticipantRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return participantIds
      .map((pid) => {
        const info = playerDetailsById.get(pid);
        const nombre = info?.nombre ?? names.get(pid) ?? "Jugador";
        return {
          id: pid,
          nombre,
          riviera_id: info?.riviera_id ?? null,
          categoria: info?.categoria ?? null,
          foto_url: info?.foto_url ?? null,
          email: info?.email ?? null,
        };
      })
      .filter((p) => {
        if (!q) return true;
        return `${p.nombre} ${p.riviera_id ?? ""} ${p.email ?? ""}`
          .toLowerCase()
          .includes(q);
      });
  }, [participantIds, playerDetailsById, names, query]);

  const reserveParticipantRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reserveIds
      .map((pid) => {
        const info = playerDetailsById.get(pid);
        const nombre = info?.nombre ?? names.get(pid) ?? "Jugador";
        return {
          id: pid,
          nombre,
          riviera_id: info?.riviera_id ?? null,
          categoria: info?.categoria ?? null,
          foto_url: info?.foto_url ?? null,
          email: info?.email ?? null,
        };
      })
      .filter((p) => {
        if (!q) return true;
        return `${p.nombre} ${p.riviera_id ?? ""} ${p.email ?? ""}`
          .toLowerCase()
          .includes(q);
      });
  }, [reserveIds, playerDetailsById, names, query]);

  const totalJornadas =
    sortedJornadas.length || bundle?.config.jornadasPlaneadas || FLEX_MIN_SEASON_JORNADAS;
  const progressPercent = Math.round(
    (completedJornadasCount / Math.max(1, totalJornadas)) * 100
  );
  const lastJornada = sortedJornadas[sortedJornadas.length - 1] ?? null;
  const lastJornadaHasOfficialResults = Boolean(
    lastJornada &&
      (bundle?.posiciones ?? []).some((row) => row.jornadaId === lastJornada.id)
  );
  const calendarLocked = detalle.estado === "completed";

  useEffect(() => {
    setCalendarTarget(
      clampFlexSeasonJornadas(
        sortedJornadas.length || bundle?.config.jornadasPlaneadas || FLEX_MIN_SEASON_JORNADAS
      )
    );
  }, [sortedJornadas.length, bundle?.config.jornadasPlaneadas]);

  const jornadaResizePayload = () =>
    detalle.jornadas.map((item) => ({
      id: item.id,
      numero: item.numero,
      hasOfficialResults: (bundle?.posiciones ?? []).some(
        (row) => row.jornadaId === item.id
      ),
    }));

  const applyCalendarTarget = (targetCount: number) => {
    const next = clampFlexSeasonJornadas(targetCount);
    setCalendarTarget(next);
    return resizeFlexCalendar({
      ligaId: detalle.id,
      targetCount: next,
      canchas: detalle.canchas_disponibles,
      jornadas: jornadaResizePayload(),
    });
  };

  const autoPromoteKeyRef = useRef<string | null>(null);

  const toggleParticipant = (jugadorId: string, selected: boolean) => {
    if (!jornada) return;
    if (selected) {
      const removedName = names.get(jugadorId) ?? "El jugador";
      const withoutRemoved = participantIds.filter((id) => id !== jugadorId);
      const { nextParticipantes, promotedIds } =
        computeAutoPromotedParticipantes({
          participantes: withoutRemoved,
          reservas: reserveIds,
          cupoMax,
        });
      void run(async () => {
        await setFlexParticipantes(jornada.id, nextParticipantes);
        for (const promotedId of promotedIds) {
          await removeFlexReserva(jornada.id, promotedId);
        }
        if (promotedIds.length > 0) {
          const promotedNames = promotedIds
            .map((id) => names.get(id) ?? "Jugador")
            .join(", ");
          setNotice(
            `${removedName} salió de la lista y ${promotedNames} ${
              promotedIds.length === 1
                ? "subió automáticamente de reserva a confirmado."
                : "subieron automáticamente de reserva a confirmados."
            }`
          );
        }
      });
      return;
    }

    const next = participantIds.includes(jugadorId)
      ? participantIds
      : [...participantIds, jugadorId];
    void run(async () => {
      await setFlexParticipantes(jornada.id, next);
      if (reserveIds.includes(jugadorId)) {
        await removeFlexReserva(jornada.id, jugadorId);
      }
    });
  };

  useEffect(() => {
    if (
      !jornada ||
      jornada.estado !== "upcoming" ||
      partidos.length > 0 ||
      busy ||
      seasonClosed ||
      participantIds.length >= cupoMax ||
      reserveIds.length === 0
    ) {
      return;
    }
    const key = `${jornada.id}|${cupoMax}|${participantIds.join(",")}|${reserveIds.join(",")}`;
    if (autoPromoteKeyRef.current === key) return;
    autoPromoteKeyRef.current = key;
    const { nextParticipantes, promotedIds } =
      computeAutoPromotedParticipantes({
        participantes: participantIds,
        reservas: reserveIds,
        cupoMax,
      });
    if (promotedIds.length === 0) return;
    void run(async () => {
      await setFlexParticipantes(jornada.id, nextParticipantes);
      for (const promotedId of promotedIds) {
        await removeFlexReserva(jornada.id, promotedId);
      }
      const promotedNames = promotedIds
        .map((id) => names.get(id) ?? "Jugador")
        .join(", ");
      setNotice(
        `${promotedNames} ${
          promotedIds.length === 1
            ? "subió automáticamente de reserva a confirmado."
            : "subieron automáticamente de reserva a confirmados."
        }`
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jornada?.id, jornada?.estado, partidos.length, busy, seasonClosed, cupoMax, participantIds, reserveIds]);

  const currentJornadaState = jornada
    ? resolveFlexJornadaVisualState(jornada, flex, participantIds.length)
    : null;

  const jornadaUpcoming = jornada?.estado === "upcoming";
  const jornadaStarted = jornada?.estado === "in_progress";
  const canStartJornada =
    Boolean(jornada) && jornadaUpcoming && !seasonClosed && layout.ok;

  const canGenerateRound =
    Boolean(jornada && flex) &&
    jornadaStarted &&
    !seasonClosed &&
    layout.ok &&
    (roundAction?.kind === "generate" || roundAction?.kind === "replace");

  const handleStartJornada = () => {
    if (!jornada || !canStartJornada) return;
    void run(async () => {
      await startFlexJornada(jornada.id, detalle.id);
      setNotice(
        `Jornada ${jornada.numero} iniciada. Ya puedes generar los enfrentamientos.`
      );
    });
  };

  const programmedRoundsReady =
    Boolean(jornada && flex) &&
    jornada?.estado === "in_progress" &&
    officialPoints === 0 &&
    flex != null &&
    flex.rondas > 0 &&
    Array.from({ length: flex.rondas }, (_, index) => index + 1).every((round) =>
      confirmedRounds.includes(round)
    ) &&
    partidos
      .filter((partido) => partido.ronda >= 1 && partido.ronda <= (flex?.rondas ?? 0))
      .every(
        (partido) => partido.score_pareja1 != null && partido.score_pareja2 != null
      ) &&
    partidos.some((partido) => partido.ronda >= 1 && partido.ronda <= (flex?.rondas ?? 0));

  const canConfirmOrCloseRound =
    Boolean(jornada) &&
    !jornadaCompleted &&
    (roundAction?.kind === "confirm" || programmedRoundsReady);

  useEffect(() => {
    if (!jornada || !programmedRoundsReady || busy || detalle.estado === "completed") return;
    if (autoCloseAttempted.current === jornada.id) return;
    autoCloseAttempted.current = jornada.id;
    void run(async () => {
      const outcome = await applyFlexJornada({ jornadaId: jornada.id });
      if (outcome.needsResolution) {
        throw new Error(outcome.error || "No se pudo cerrar la jornada.");
      }
      setNotice(
        outcome.seasonClosed
          ? "Temporada finalizada. El campeón quedó registrado."
          : "Jornada finalizada. Los puntos ya están en la clasificación."
      );
    });
    // Cierra jornadas que quedaron abiertas esperando un orden manual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jornada?.id, programmedRoundsReady, busy, detalle.estado]);

  const handleGenerateRound = () => {
    if (
      !jornada ||
      !flex ||
      !jornadaStarted ||
      seasonClosed ||
      !layout.ok ||
      !roundAction ||
      (roundAction.kind !== "generate" && roundAction.kind !== "replace")
    ) {
      return;
    }
    const round = roundAction.round;
    void run(async () => {
      const schedule = generateFlexNextRound({
        players: playersOf(participantIds),
        courts: flex.canchas,
        seed: Date.now() % 100000,
        history: plannedHistory(
          partidos,
          roundAction.kind === "replace" ? round : undefined
        ),
      });
      if (!schedule.ok) throw new Error(schedule.error);
      await saveFlexRound({
        jornadaId: jornada.id,
        round,
        schedule,
      });
      setPickedRound(round);
      setJornadaSubTab("partidos");
      setNotice(
        schedule.quality.needsConfirmation
          ? schedule.quality.limitations.join(" ")
          : `Ronda ${round} lista.`
      );
    });
  };

  const handleConfirmRound = (round: number) => {
    if (!jornada) return;
    void run(async () => {
      const outcome = await confirmFlexRound(jornada.id, round);
      if (outcome.needsResolution) {
        throw new Error(outcome.error || "No se pudo cerrar la jornada.");
      }
      setNotice(
        outcome.seasonClosed
          ? "Temporada finalizada. El campeón quedó registrado."
          : outcome.closed
            ? "Jornada finalizada. Los puntos ya están en la clasificación."
            : `Ronda ${round} confirmada.`
      );
    });
  };

  const handleCloseOrConfirmJornada = () => {
    if (!jornada || jornadaCompleted) return;
    if (roundAction?.kind === "confirm") {
      handleConfirmRound(roundAction.round);
      return;
    }
    if (!programmedRoundsReady) return;
    void run(async () => {
      const outcome = await applyFlexJornada({ jornadaId: jornada.id });
      if (outcome.needsResolution) {
        throw new Error(outcome.error || "No se pudo cerrar la jornada.");
      }
      setNotice(
        outcome.seasonClosed
          ? "Temporada finalizada. El campeón quedó registrado."
          : "Jornada finalizada. Los puntos ya están en la clasificación."
      );
    });
  };

  const adjustProgrammedRounds = (next: number) => {
    if (!jornada || !flex) return;
    const check = adjustFlexTarget({
      current: flex.rondas,
      next,
      matches: roundScores,
    });
    if (!check.ok) {
      setError(check.error);
      return;
    }
    void run(async () => {
      const removed = await adjustFlexRounds(jornada.id, next);
      setNotice(
        removed > 0
          ? `Objetivo en ${next}. Se retiraron ${removed} partidos sin marcador.`
          : `Objetivo en ${next} rondas.`
      );
    });
  };

  const leagueUrl = publicLigaUrl(detalle.id);
  // Una URL estable y versionada evita reutilizar la tarjeta anterior al compartir.
  const leagueShareUrl = leagueUrl + "?v=flex2";
  const headerEyebrow =
    detalle.nombre.trim().toLowerCase() === "riviera league flex"
      ? "Liga Flexible · Temporada Oficial"
      : "Riviera League Flex";

  return (
    <LigaPageShell className="liga-flex">
      <div className="liga-flex-console">
        {/* ═══════════════════════════════════════════════════════════
            1. HEADER LIMPIO + 4 KPIs COMPACTOS
            ═══════════════════════════════════════════════════════════ */}
        <header className="liga-flex-header">
          <div className="liga-flex-header__topbar">
            <Button
              type="button"
              variant="back"
              className="liga-flex-header__back"
              onClick={() => navigateLiga("/liga")}
            >
              <TablerIcon name="arrow-left" size={16} />
              <span>Volver</span>
            </Button>

            <div className="liga-flex-header__top-actions">
              <button
                type="button"
                className="liga-flex-header__add-btn"
                disabled={busy}
                aria-haspopup="dialog"
                onClick={() => setEditingLeague(true)}
              >
                <TablerIcon name="pencil" size={15} />
                <span>Editar liga</span>
              </button>
              <a
                className="liga-flex-public-btn"
                href={leagueUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <TablerIcon name="external-link" size={14} />
                <span>Vista pública</span>
              </a>
              <button
                type="button"
                className={`liga-flex-copy-btn${copiedLinkKey === "liga" ? " is-copied" : ""}`}
                aria-label="Copiar enlace público de la liga"
                onClick={() => void copyLink(leagueShareUrl, "liga")}
              >
                <TablerIcon
                  name={copiedLinkKey === "liga" ? "check" : "copy"}
                  size={14}
                />
                <span>{copiedLinkKey === "liga" ? "Copiado" : "Copiar enlace"}</span>
              </button>
              <button
                type="button"
                className="liga-flex-header__add-btn"
                disabled={
                  busy || calendarLocked || totalJornadas >= FLEX_MAX_SEASON_JORNADAS
                }
                onClick={() =>
                  void run(async () => {
                    await applyCalendarTarget(totalJornadas + 1);
                    setNotice("Se agregó una jornada.");
                  })
                }
              >
                <TablerIcon name="plus" size={14} />
                <span>Agregar jornada</span>
              </button>
              <span
                className={`liga-flex-status-pill liga-flex-status-pill--${leagueStatusMeta.key}`}
              >
                <span className="liga-flex-status-pill__dot" aria-hidden />
                {leagueStatusMeta.label}
              </span>
            </div>
          </div>

          <div className="liga-flex-header__main">
            <div className="liga-flex-header__identity">
              <p className="liga-flex__kicker">{headerEyebrow}</p>
              <h1 className="liga-flex-header__title">
                {detalle.nombre || "Riviera League Flex"}
              </h1>
              <p className="liga-flex-header__meta">
                <span>{clubName}</span>
                <span className="liga-flex-header__meta-sep" aria-hidden>
                  ·
                </span>
                <span>{bundle?.config.categoria || "Categoría abierta"}</span>
                <span className="liga-flex-header__meta-sep" aria-hidden>
                  ·
                </span>
                <span>
                  Formato Flex ({bundle?.config.rondasSugeridas ?? 5} rondas ·{" "}
                  {bundle?.config.jugadoresMin ?? 12}–{bundle?.config.jugadoresMax ?? 16} jugadores)
                </span>
              </p>
            </div>
          </div>

          <div className="liga-flex-kpis" aria-label="Indicadores de la liga">
            <article className="liga-flex-kpi">
              <span className="liga-flex-kpi__label">Jugadores inscritos</span>
              <strong className="liga-flex-kpi__value">
                {registeredPlayersCount}
              </strong>
              <span className="liga-flex-kpi__sub">
                {pool.length} activos en {clubName}
              </span>
            </article>

            <article className="liga-flex-kpi">
              <span className="liga-flex-kpi__label">Jornada actual</span>
              <strong className="liga-flex-kpi__value">
                {jornada ? `J${jornada.numero}` : "—"}
              </strong>
              <span className="liga-flex-kpi__sub">
                {jornada
                  ? `${currentJornadaState?.label ?? ""}${
                      formatShortDate(jornada.fecha)
                        ? ` · ${formatShortDate(jornada.fecha)}`
                        : ""
                    }`
                  : "Sin calendario"}
              </span>
            </article>

            <article className="liga-flex-kpi">
              <span className="liga-flex-kpi__label">Partidos de jornada</span>
              <strong className="liga-flex-kpi__value">{partidos.length}</strong>
              <span className="liga-flex-kpi__sub">
                {partidos.length > 0
                  ? `${scoredMatchesCount}/${partidos.length} jugados (${matchesProgressPercent}%)`
                  : "Pendiente generar"}
              </span>
              <div className="liga-flex-kpi__progress" aria-hidden>
                <div
                  className="liga-flex-kpi__progress-fill"
                  style={{ width: `${matchesProgressPercent}%` }}
                />
              </div>
            </article>

            <article className="liga-flex-kpi">
              <span className="liga-flex-kpi__label">Estado de cupo</span>
              <strong className="liga-flex-kpi__value">
                {participantIds.length}/{cupoMax}
              </strong>
              <span className="liga-flex-kpi__sub">
                {layout.ok
                  ? `Completo · ${layout.courtsUsed} canchas`
                  : participantIds.length > 0
                    ? `Faltan ${Math.max(0, 12 - participantIds.length)} para mínimo`
                    : "Mínimo 12 jugadores"}
              </span>
            </article>
          </div>
        </header>

        {/* Alertas y avisos de operación */}
        {error ? (
          <div className="liga-flex-alert liga-flex-alert--error" role="alert">
            <TablerIcon name="alert-circle" size={18} />
            <span>{error}</span>
          </div>
        ) : null}
        {notice ? (
          <div className="liga-flex-alert liga-flex-alert--notice" role="status">
            <TablerIcon name="circle-check" size={18} />
            <span>{notice}</span>
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════
            2. NAVEGACIÓN PRINCIPAL POR PESTAÑAS
            ═══════════════════════════════════════════════════════════ */}
        <nav className="liga-flex-tabs" role="tablist" aria-label="Secciones de Riviera League Flex">
          {(
            [
              {
                id: "jornadas" as const,
                label: "Jornadas",
                icon: "calendar-event",
                count: sortedJornadas.length,
              },
              {
                id: "clasificacion" as const,
                label: "Clasificación",
                icon: "trophy",
                count: season?.ok ? season.rows.length : null,
              },
              {
                id: "jugadores" as const,
                label: "Jugadores",
                icon: "users",
                count: pool.length,
              },
              {
                id: "resumen" as const,
                label: "Resumen",
                icon: "layout-dashboard",
                count: null,
              },
            ] as const
          ).map((t) => {
            const isActive = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`liga-flex-tab${isActive ? " is-active" : ""}`}
                onClick={() => setActiveTab(t.id)}
              >
                <TablerIcon name={t.icon} size={16} />
                <span>{t.label}</span>
                {t.count != null && t.count > 0 ? (
                  <span className="liga-flex-tab__badge">{t.count}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* ═══════════════════════════════════════════════════════════
            3. PESTAÑA: RESUMEN DE TEMPORADA
            ═══════════════════════════════════════════════════════════ */}
        {activeTab === "resumen" ? (
          <div className="liga-flex-overview-grid" role="tabpanel" aria-label="Resumen de temporada">
            <section className="liga-flex-card">
              <div className="liga-flex-card__head">
                <div>
                  <span className="liga-flex-card__eyebrow">Control de temporada</span>
                  <h2 className="liga-flex-card__title">Estado general y progreso</h2>
                </div>
                <span className="liga-flex-pill">
                  {completedJornadasCount} de {sortedJornadas.length} completadas
                </span>
              </div>

              <p className="liga-flex-card__desc">
                Temporada de {totalJornadas} jornada{totalJornadas === 1 ? "" : "s"}. Puedes sumar o quitar fechas desde aquí. La asistencia de cada fecha es voluntaria y los puntos se suman por posición oficial en cada jornada cerrada.
              </p>

              <div className="liga-flex-progress">
                <div className="liga-flex-progress__bar">
                  <div
                    className="liga-flex-progress__fill"
                    style={{ width: `${Math.min(100, Math.max(0, progressPercent))}%` }}
                  />
                </div>
                <div className="liga-flex-progress__labels">
                  <span>Progreso de jornadas</span>
                  <strong>{progressPercent}%</strong>
                </div>
              </div>

              <div className="liga-flex-calendar-controls">
                <label className="liga-flex-calendar-controls__label" htmlFor="flex-jornadas-count">
                  Jornadas de la temporada
                </label>
                <div className="liga-flex-calendar-controls__row">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      busy ||
                      calendarLocked ||
                      totalJornadas <= FLEX_MIN_SEASON_JORNADAS ||
                      lastJornadaHasOfficialResults
                    }
                    onClick={() =>
                      void run(async () => {
                        await applyCalendarTarget(totalJornadas - 1);
                        setNotice("Se quitó la última jornada.");
                      })
                    }
                  >
                    Quitar jornada
                  </Button>
                  <input
                    id="flex-jornadas-count"
                    className="liga-flex-input liga-flex-calendar-controls__input"
                    type="number"
                    min={FLEX_MIN_SEASON_JORNADAS}
                    max={FLEX_MAX_SEASON_JORNADAS}
                    value={calendarTarget}
                    disabled={busy || calendarLocked}
                    onChange={(event) =>
                      setCalendarTarget(
                        clampFlexSeasonJornadas(Number(event.target.value))
                      )
                    }
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      busy ||
                      calendarLocked ||
                      totalJornadas >= FLEX_MAX_SEASON_JORNADAS
                    }
                    onClick={() =>
                      void run(async () => {
                        await applyCalendarTarget(totalJornadas + 1);
                        setNotice("Se agregó una jornada.");
                      })
                    }
                  >
                    Agregar jornada
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={
                      busy || calendarLocked || calendarTarget === totalJornadas
                    }
                    onClick={() =>
                      void run(async () => {
                        await applyCalendarTarget(calendarTarget);
                        setNotice(`Calendario actualizado a ${calendarTarget} jornadas.`);
                      })
                    }
                  >
                    Aplicar
                  </Button>
                </div>
              </div>

              <div className="liga-flex-season-actions">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => window.open(leagueUrl, "_blank", "noopener")}
                >
                  Ver liga pública
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void copyLink(leagueShareUrl, "liga")}
                >
                  Copiar enlace de liga
                </Button>
                {detalle.estado === "completed" ? (
                  <div className="liga-flex-reopen-bar">
                    <input
                      className="liga-flex-input"
                      value={reopenMotivo}
                      placeholder="Motivo de reapertura"
                      onChange={(event) => setReopenMotivo(event.target.value)}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void run(() => reopenFlexLeague(detalle.id, reopenMotivo))}
                    >
                      Reabrir liga
                    </Button>
                  </div>
                ) : (
                  <p className="liga-flex-ops__status">
                    El campeón se define solo cuando terminan las jornadas de la temporada.
                  </p>
                )}
              </div>
            </section>

            <div className="liga-flex-overview-side">
              {/* Tarjeta de próxima jornada y accesos directos */}
              <section className="liga-flex-card">
                <div className="liga-flex-card__head">
                  <div>
                    <span className="liga-flex-card__eyebrow">Operación inmediata</span>
                    <h2 className="liga-flex-card__title">
                      {nextJornada
                        ? `Próxima: Jornada ${String(nextJornada.numero).padStart(2, "0")}`
                        : "Calendario de jornadas"}
                    </h2>
                  </div>
                  {nextJornada ? (
                    <span
                      className={`liga-flex-jornada-badge liga-flex-jornada-badge--${
                        resolveFlexJornadaVisualState(
                          nextJornada,
                          nextJornadaFlex,
                          (bundle?.participantes[nextJornada.id] ?? []).length
                        ).key
                      }`}
                    >
                      {
                        resolveFlexJornadaVisualState(
                          nextJornada,
                          nextJornadaFlex,
                          (bundle?.participantes[nextJornada.id] ?? []).length
                        ).label
                      }
                    </span>
                  ) : null}
                </div>

                {nextJornada ? (
                  <div className="liga-flex-next-summary">
                    <div className="liga-flex-next-summary__grid">
                      <div>
                        <span className="liga-flex-next-summary__label">Fecha y horario</span>
                        <strong>
                          {formatShortDate(nextJornada.fecha) || "Sin fecha asignada"}
                          {nextJornadaFlex?.horaInicio ? ` · ${nextJornadaFlex.horaInicio}` : ""}
                        </strong>
                      </div>
                      <div>
                        <span className="liga-flex-next-summary__label">Convocados</span>
                        <strong>
                          {(bundle?.participantes[nextJornada.id] ?? []).length} / 16 jugadores
                        </strong>
                      </div>
                      <div>
                        <span className="liga-flex-next-summary__label">Formato</span>
                        <strong>
                          {nextJornadaFlex?.canchas ?? detalle.canchas_disponibles} canchas ·{" "}
                          {nextJornadaFlex?.rondas ?? 5} rondas
                        </strong>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      onClick={() => {
                        setSelectedId(nextJornada.id);
                        setActiveTab("jornadas");
                      }}
                    >
                      Gestionar Jornada {String(nextJornada.numero).padStart(2, "0")}
                    </Button>
                  </div>
                ) : (
                  <p className="liga-flex-card__desc">
                    Todas las jornadas del calendario se encuentran completadas.
                  </p>
                )}

                <div className="liga-flex-quick-links">
                  <button
                    type="button"
                    className="liga-flex-quick-link"
                    onClick={() => setActiveTab("jornadas")}
                  >
                    <TablerIcon name="calendar-event" size={16} />
                    <span>Ir a gestión de jornadas</span>
                    <TablerIcon name="chevron-right" size={15} />
                  </button>
                  <button
                    type="button"
                    className="liga-flex-quick-link"
                    onClick={() => setActiveTab("clasificacion")}
                  >
                    <TablerIcon name="trophy" size={16} />
                    <span>Consultar clasificación general</span>
                    <TablerIcon name="chevron-right" size={15} />
                  </button>
                  <button
                    type="button"
                    className="liga-flex-quick-link"
                    onClick={() => setActiveTab("jugadores")}
                  >
                    <TablerIcon name="users" size={16} />
                    <span>Abrir directorio de jugadores</span>
                    <TablerIcon name="chevron-right" size={15} />
                  </button>
                </div>
              </section>

              {/* Podio o Top 5 en Resumen */}
              <section className="liga-flex-card">
                <div className="liga-flex-card__head">
                  <div>
                    <span className="liga-flex-card__eyebrow">Rendimiento acumulado</span>
                    <h2 className="liga-flex-card__title">Líderes de la temporada</h2>
                  </div>
                  <button
                    type="button"
                    className="liga-flex-link-btn"
                    onClick={() => setActiveTab("clasificacion")}
                  >
                    Ver tabla completa
                  </button>
                </div>

                {bundle?.honores ? (
                  <ol className="liga-flex__podio">
                    <li>
                      <span className="liga-flex__kicker">1º Campeón</span>
                      <strong>{names.get(bundle.honores.campeonId) ?? "Jugador"}</strong>
                    </li>
                    <li>
                      <span className="liga-flex__kicker">2º Subcampeón</span>
                      <strong>{names.get(bundle.honores.subcampeonId) ?? "Jugador"}</strong>
                    </li>
                    <li>
                      <span className="liga-flex__kicker">3º Tercer lugar</span>
                      <strong>
                        {bundle.honores.tercerId
                          ? names.get(bundle.honores.tercerId) ?? "Jugador"
                          : "—"}
                      </strong>
                    </li>
                  </ol>
                ) : null}

                {season?.ok && season.rows.length > 0 ? (
                  <ul className="liga-flex-mini-standings">
                    {season.rows.slice(0, 5).map((row) => (
                      <li key={row.jugadorId} className="liga-flex-mini-standings__row">
                        <span className="liga-flex-mini-standings__pos">{row.posicion}º</span>
                        <span className="liga-flex-mini-standings__name">
                          {names.get(row.jugadorId) ?? "Jugador"}
                        </span>
                        <span className="liga-flex-mini-standings__jj">
                          {row.jornadasJugadas} JJ
                        </span>
                        <strong className="liga-flex-mini-standings__pts">
                          {row.puntos} pts
                        </strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="liga-flex__empty">
                    {season && !season.ok
                      ? season.reason
                      : "Todavía no hay jornadas cerradas con puntos oficiales."}
                  </p>
                )}
              </section>
            </div>
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════
            4. PESTAÑA: GESTIÓN DE JORNADAS (2 COLUMNAS 65% / 35%)
            ═══════════════════════════════════════════════════════════ */}
        {activeTab === "jornadas" ? (
          <div className="liga-flex-jornadas-section" role="tabpanel" aria-label="Gestión de jornadas">
            {/* Selector compacto de jornadas J1–J14 */}
            <div className="liga-flex-selector-card">
              <div className="liga-flex-selector-card__head">
                <div className="liga-flex-selector-card__title-group">
                  <span className="liga-flex-card__eyebrow">Jornadas</span>
                  <div className="liga-flex-selector-legend">
                    <span className="liga-flex-legend-item is-pendiente">Pendiente</span>
                    <span className="liga-flex-legend-item is-configurada">Configurada</span>
                    <span className="liga-flex-legend-item is-en_curso">En curso</span>
                    <span className="liga-flex-legend-item is-finalizada">Finalizada</span>
                  </div>
                </div>

                <div className="liga-flex-calendar-controls liga-flex-calendar-controls--inline">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      busy ||
                      calendarLocked ||
                      totalJornadas <= FLEX_MIN_SEASON_JORNADAS ||
                      lastJornadaHasOfficialResults
                    }
                    onClick={() =>
                      void run(async () => {
                        await applyCalendarTarget(totalJornadas - 1);
                        setNotice("Se quitó la última jornada.");
                      })
                    }
                  >
                    Quitar última
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={
                      busy || calendarLocked || totalJornadas >= FLEX_MAX_SEASON_JORNADAS
                    }
                    onClick={() =>
                      void run(async () => {
                        await applyCalendarTarget(totalJornadas + 1);
                        setNotice("Se agregó una jornada.");
                      })
                    }
                  >
                    + Agregar jornada
                  </Button>
                </div>
              </div>

              <div className="liga-flex__jornadas" role="tablist" aria-label="Selector de jornadas">
                {sortedJornadas.map((item) => {
                  const itemFlex = bundle?.jornadas.find((row) => row.jornadaId === item.id);
                  const itemParticipants = (bundle?.participantes[item.id] ?? []).length;
                  const visualState = resolveFlexJornadaVisualState(
                    item,
                    itemFlex,
                    itemParticipants
                  );
                  const isSelected = item.id === jornada?.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-label={`J${item.numero} ${visualState.label}`}
                      className={`liga-flex-jornada-pill is-${visualState.key}${
                        isSelected ? " is-selected" : ""
                      }`}
                      onClick={() => {
                        setSelectedId(item.id);
                        setPickedRound(null);
                        setResetOpen(false);
                        setResetText("");
                      }}
                    >
                      <span className="liga-flex-jornada-pill__dot" aria-hidden />
                      <span className="liga-flex-jornada-pill__code">
                        J{item.numero}
                      </span>
                      {itemFlex?.esFinal ? (
                        <span className="liga-flex-jornada-pill__final">Final</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {jornada && flex ? (
              <div className="liga-flex-workspace">
                {/* ── ÁREA PRINCIPAL: 3 SUB-PESTAÑAS INTERNAS ── */}
                <div className="liga-flex-workspace__main">
                  <section className="liga-flex-card">
                    <div className="liga-flex-card__head">
                      <div>
                        <span className="liga-flex-card__eyebrow">
                          Jornada {jornada.numero}
                          {formatShortDate(jornada.fecha)
                            ? ` · ${formatShortDate(jornada.fecha)}`
                            : ""}
                        </span>
                        <h2 className="liga-flex-card__title">
                          {jornadaSubTab === "partidos"
                            ? "Partidos de la jornada"
                            : jornadaSubTab === "convocatoria"
                              ? "Convocatoria de jugadores"
                              : "Configuración de Jornada"}
                        </h2>
                      </div>
                      <div className="liga-flex-card__head-actions">
                        {currentJornadaState ? (
                          <span
                            className={`liga-flex-jornada-badge liga-flex-jornada-badge--${currentJornadaState.key}`}
                          >
                            {currentJornadaState.label}
                          </span>
                        ) : null}
                        <a
                          className="liga-flex-public-btn"
                          href={publicLigaJornadaUrl(detalle.id, jornada.numero)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <TablerIcon name="external-link" size={14} />
                          <span>Vista pública</span>
                        </a>
                        <button
                          type="button"
                          className={`liga-flex-copy-btn${copiedLinkKey === "jornada" ? " is-copied" : ""}`}
                          aria-label="Copiar enlace de la jornada"
                          onClick={() =>
                            void copyLink(
                              publicLigaJornadaUrl(detalle.id, jornada.numero),
                              "jornada"
                            )
                          }
                        >
                          <TablerIcon
                            name={copiedLinkKey === "jornada" ? "check" : "copy"}
                            size={14}
                          />
                          <span>{copiedLinkKey === "jornada" ? "Copiado" : "Copiar enlace"}</span>
                        </button>
                      </div>
                    </div>

                    {/* 3 Sub-pestañas internas: Configuración -> Convocatoria -> Partidos */}
                    <div
                      className="liga-flex-subtabs"
                      role="tablist"
                      aria-label="Opciones de la jornada"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={jornadaSubTab === "config"}
                        className={`liga-flex-subtab${
                          jornadaSubTab === "config" ? " is-active" : ""
                        }`}
                        onClick={() => setJornadaSubTab("config")}
                      >
                        <span>Configuración de Jornada</span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={jornadaSubTab === "convocatoria"}
                        className={`liga-flex-subtab${
                          jornadaSubTab === "convocatoria" ? " is-active" : ""
                        }`}
                        onClick={() => setJornadaSubTab("convocatoria")}
                      >
                        <span>Convocatoria</span>
                        <span className="liga-flex-subtab__badge">
                          {participantIds.length}/{cupoMax}
                        </span>
                      </button>

                      <button
                        type="button"
                        role="tab"
                        aria-selected={jornadaSubTab === "partidos"}
                        className={`liga-flex-subtab${
                          jornadaSubTab === "partidos" ? " is-active" : ""
                        }`}
                        onClick={() => setJornadaSubTab("partidos")}
                      >
                        <span>Partidos</span>
                        <span className="liga-flex-subtab__badge">{partidos.length}</span>
                      </button>
                    </div>

                    {/* ─── SUB-PESTAÑA 1: PARTIDOS (ACTIVA POR DEFECTO) ─── */}
                    {jornadaSubTab === "partidos" ? (
                      <div
                        className="liga-flex-subpanel"
                        role="tabpanel"
                        aria-label="Partidos"
                      >
                        <div className="liga-flex-matches-toolbar">
                          <div className="liga-flex-round-stepper">
                            <span>Rondas</span>
                            <div className="liga-flex-round-stepper__control">
                              <button
                                type="button"
                                aria-label="Quitar una ronda programada"
                                disabled={
                                  busy ||
                                  jornadaCompleted ||
                                  flex.rondas <= Math.max(1, scoredFloor)
                                }
                                onClick={() => adjustProgrammedRounds(flex.rondas - 1)}
                              >
                                −
                              </button>
                              <strong>{flex.rondas}</strong>
                              <button
                                type="button"
                                aria-label="Sumar una ronda programada"
                                disabled={
                                  busy ||
                                  jornadaCompleted ||
                                  flex.rondas >= FLEX_MAX_ROUNDS
                                }
                                onClick={() => adjustProgrammedRounds(flex.rondas + 1)}
                              >
                                +
                              </button>
                            </div>
                          </div>

                          {generatedRounds.length > 0 ? (
                            <div className="liga-flex-matches-toolbar__right">
                              {courtOptions.length > 1 ? (
                                <label className="liga-flex-court-filter">
                                  <span className="liga-flex-court-filter__label">Cancha</span>
                                  <select
                                    aria-label="Filtrar por cancha"
                                    value={courtFilter}
                                    onChange={(e) => setCourtFilter(e.target.value)}
                                  >
                                    <option value="todas">Todas</option>
                                    {courtOptions.map((c) => (
                                      <option key={c} value={String(c)}>
                                        Cancha {c}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ) : null}
                              <div
                                className="liga-flex-match-filters"
                                role="group"
                                aria-label="Filtrar partidos"
                              >
                                {(
                                  [
                                    { id: "todos" as const, label: `Todos (${shownMatches.length})` },
                                    { id: "pendientes" as const, label: `Pendientes (${pendingInShownRound})` },
                                    { id: "jugados" as const, label: `Jugados (${scoredInShownRound})` },
                                  ] as const
                                ).map((f) => (
                                  <button
                                    key={f.id}
                                    type="button"
                                    className={`liga-flex-filter-pill${
                                      matchFilter === f.id ? " is-active" : ""
                                    }`}
                                    onClick={() => setMatchFilter(f.id)}
                                  >
                                    {f.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <span className="liga-flex-matches-readiness">
                              {participantIds.length}/{cupoMax} jugadores · {flex.canchas}{" "}
                              {flex.canchas === 1 ? "cancha" : "canchas"}
                            </span>
                          )}
                        </div>

                        {generatedRounds.length > 0 ? (
                          <div
                            className="liga-flex-round-nav"
                            role="tablist"
                            aria-label="Rondas de la jornada"
                          >
                            {generatedRounds.map((ronda) => {
                              const isConfirmed =
                                jornadaCompleted || confirmedRounds.includes(ronda);
                              const isActive =
                                !jornadaCompleted &&
                                activeRound === ronda &&
                                !confirmedRounds.includes(ronda);
                              const isSelected = ronda === shownRound;
                              return (
                                <button
                                  key={ronda}
                                  type="button"
                                  role="tab"
                                  aria-selected={isSelected}
                                  className={[
                                    isSelected ? "is-selected" : "",
                                    isConfirmed ? "is-confirmed" : "",
                                    isActive ? "is-active" : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" ")}
                                  onClick={() => setPickedRound(ronda)}
                                >
                                  <span>R{String(ronda).padStart(2, "0")}</span>
                                  {isConfirmed ? (
                                    <span
                                      className="liga-flex-round-nav__check"
                                      aria-label={`Ronda ${ronda} confirmada`}
                                    >
                                      <TablerIcon name="check" size={11} />
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="liga-flex-stage-card">
                            <ol className="liga-flex-stage-steps" aria-label="Pasos para generar partidos">
                              <li
                                className={`liga-flex-stage-step ${
                                  layout.ok ? "is-done" : "is-current"
                                }`}
                              >
                                <span className="liga-flex-stage-step__num">
                                  {layout.ok ? "✓" : "1"}
                                </span>
                                <span>Convocatoria ({participantIds.length}/12 mín.)</span>
                              </li>
                              <li
                                className={`liga-flex-stage-step ${
                                  jornadaStarted || jornadaCompleted
                                    ? "is-done"
                                    : layout.ok
                                      ? "is-current"
                                      : "is-locked"
                                }`}
                              >
                                <span className="liga-flex-stage-step__num">
                                  {jornadaStarted || jornadaCompleted ? "✓" : "2"}
                                </span>
                                <span>Iniciar jornada</span>
                              </li>
                              <li
                                className={`liga-flex-stage-step ${
                                  jornadaStarted && layout.ok ? "is-current" : "is-locked"
                                }`}
                              >
                                <span className="liga-flex-stage-step__num">3</span>
                                <span>Generar enfrentamientos</span>
                              </li>
                            </ol>

                            <div className="liga-flex-stage-card__body">
                              <div className="liga-flex-stage-card__info">
                                <span className="liga-flex-stage-card__icon" aria-hidden>
                                  <TablerIcon
                                    name={
                                      !layout.ok
                                        ? "users"
                                        : jornadaUpcoming
                                          ? "player-play"
                                          : jornadaStarted
                                            ? "sparkles"
                                            : "lock"
                                    }
                                    size={18}
                                  />
                                </span>
                                <div className="liga-flex-stage-card__copy">
                                  <h3 className="liga-flex-stage-card__title">
                                    {jornadaCompleted
                                      ? "Jornada finalizada sin partidos"
                                      : !layout.ok
                                        ? "Completa la convocatoria"
                                        : jornadaUpcoming
                                          ? "Inicia la jornada para generar encuentros"
                                          : "Listo para generar la Ronda 1"}
                                  </h3>
                                  <p className="liga-flex-stage-card__desc">
                                    {jornadaCompleted
                                      ? "Esta jornada cerró sin enfrentamientos registrados."
                                      : !layout.ok
                                        ? `Reúne al menos 12 jugadores confirmados (${participantIds.length}/12) antes de iniciar la jornada.`
                                        : jornadaUpcoming
                                          ? `Tienes ${participantIds.length} jugadores confirmados en ${flex.canchas} ${
                                              flex.canchas === 1 ? "cancha" : "canchas"
                                            }. Inicia la jornada primero para habilitar el sorteo de cruces.`
                                          : `Se generarán los cruces iniciales para ${participantIds.length} jugadores en ${flex.canchas} ${
                                              flex.canchas === 1 ? "cancha" : "canchas"
                                            }.`}
                                  </p>
                                </div>
                              </div>

                              <div className="liga-flex-stage-card__cta">
                                {!jornadaCompleted && !layout.ok ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => setJornadaSubTab("convocatoria")}
                                  >
                                    Ir a Convocatoria ({participantIds.length}/{cupoMax})
                                  </Button>
                                ) : canStartJornada ? (
                                  <Button
                                    type="button"
                                    variant="primary"
                                    disabled={busy}
                                    onClick={handleStartJornada}
                                  >
                                    <TablerIcon name="player-play" size={15} />
                                    <span>Iniciar jornada</span>
                                  </Button>
                                ) : canGenerateRound ? (
                                  <Button
                                    type="button"
                                    variant="primary"
                                    disabled={busy}
                                    onClick={handleGenerateRound}
                                  >
                                    <TablerIcon name="sparkles" size={15} />
                                    <span>Generar enfrentamientos</span>
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        )}

                        {generatedRounds.length > 0 &&
                        roundActionShown &&
                        jornadaStarted &&
                        !seasonClosed ? (
                          <div className="liga-flex__actions liga-flex-schedule-actions">
                            {roundAction?.kind === "generate" || roundAction?.kind === "replace" ? (
                              <Button
                                type="button"
                                variant="primary"
                                disabled={busy || !layout.ok}
                                onClick={handleGenerateRound}
                              >
                                <TablerIcon name="sparkles" size={15} />
                                <span>
                                  {roundAction.kind === "replace"
                                    ? `Regenerar ronda ${roundAction.round}`
                                    : `Generar ronda ${roundAction.round}`}
                                </span>
                              </Button>
                            ) : null}

                            {roundAction?.kind === "confirm" ? (
                              <Button
                                type="button"
                                variant="primary"
                                disabled={busy}
                                onClick={() => handleConfirmRound(roundAction.round)}
                              >
                                <TablerIcon name="check" size={15} />
                                <span>Confirmar ronda {roundAction.round}</span>
                              </Button>
                            ) : null}

                            {roundAction?.kind === "blocked" ? (
                              <p className="liga-flex-card__desc">{roundAction.reason}</p>
                            ) : null}
                          </div>
                        ) : null}

                        {flex.advertencia ? (
                          <div className="liga-flex-warning-strip">
                            <TablerIcon name="alert-triangle" size={16} />
                            <span>{flex.advertencia}</span>
                          </div>
                        ) : null}

                        {shownMatches.length > 0 && filteredMatches.length === 0 ? (
                          <p className="liga-flex__empty">
                            {courtFilter !== "todas"
                              ? "No hay partidos que coincidan con la cancha y filtro seleccionados."
                              : matchFilter === "pendientes"
                              ? "No hay partidos pendientes en esta ronda."
                              : "Aún no hay partidos jugados en esta ronda."}
                          </p>
                        ) : (
                          <MatchEditor
                            partidos={filteredMatches}
                            names={names}
                            playersById={playerDetailsById}
                            mode={roundEditMode}
                            busy={busy}
                            savedId={savedMatchId}
                            editingId={editingMatchId}
                            onStartEdit={(partidoId) => setEditingMatchId(partidoId)}
                            onCancelEdit={() => setEditingMatchId(null)}
                            onSave={(partido, scoreA, scoreB) =>
                              void run(async () => {
                                await saveFlexMatchScore(partido.id, scoreA, scoreB);
                                setSavedMatchId(partido.id);
                                setNotice("Marcador actualizado.");
                              })
                            }
                            onRequestCorrection={(partido, scoreA, scoreB) => {
                              setCorrection({ partido, scoreA, scoreB });
                              setCorrectionMotivo("");
                              setCorrectionError(null);
                            }}
                          />
                        )}

                        <details className="liga-flex-advanced">
                          <summary>Acciones avanzadas</summary>
                          <button
                            type="button"
                            className="liga-flex-advanced__reset"
                            disabled={busy}
                            onClick={() => {
                              setResetText("");
                              setResetOpen(true);
                            }}
                          >
                            Reiniciar jornada
                          </button>
                        </details>

                        {provisional?.ok ? (
                          <div className="liga-flex-provisional-banner">
                            <TablerIcon name="circle-check" size={16} />
                            <span>
                              Clasificación provisional lista. El servidor vuelve a calcular los puntos al cerrar la jornada.
                            </span>
                          </div>
                        ) : null}

                        {jornada.estado === "completed" && detalle.estado === "completed" ? (
                          <p className="liga-flex-closed-hint">
                            Puedes corregir un marcador con motivo. El podio se actualizará sin reabrir la temporada.
                          </p>
                        ) : null}
                      </div>
                    ) : null}

                    {/* ─── SUB-PESTAÑA 2: JUGADORES / CONVOCATORIA (SIN CHIPS DUPLICADOS) ─── */}
                    {jornadaSubTab === "convocatoria" ? (
                      <div
                        className="liga-flex-subpanel"
                        role="tabpanel"
                        aria-label="Convocatoria de jugadores"
                      >
                        <section
                          className="liga-flex-conv-section"
                          aria-labelledby="flex-conv-launch-title"
                        >
                          <header className="liga-flex-conv-section__head">
                            <span className="liga-flex-conv-section__step" aria-hidden>
                              1
                            </span>
                            <div>
                              <h3 id="flex-conv-launch-title">Lanzar convocatoria</h3>
                              <p>Define el cupo, revisa el mensaje y cópialo para WhatsApp.</p>
                            </div>
                          </header>
                        <div className="liga-flex-cupo-row">
                          <label className="liga-flex-field liga-flex-cupo-field" htmlFor="flex-convocatoria-cupo">
                            <span>Jugadores de la convocatoria</span>
                            <input
                              id="flex-convocatoria-cupo"
                              className="liga-flex-input"
                              inputMode="numeric"
                              value={cupoText}
                              disabled={busy || jornadaCompleted || detalle.estado === "completed"}
                              onChange={(event) => setCupoText(event.target.value)}
                              onBlur={saveCupo}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  saveCupo();
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="liga-flex-cupo-save"
                            disabled={busy || jornadaCompleted || detalle.estado === "completed"}
                            onClick={saveCupo}
                          >
                            Guardar cupo
                          </button>
                        </div>
                        <p className="liga-flex-cupo-hint">
                          Los jugadores se suben hasta este número.
                        </p>
                        <FlexConvocatoriaWhatsAppPanel
                          costoMxn={resolveCostoJornada(flex?.costoMxn, bundle?.config?.participacionJornadaMxn)}
                          ligaId={detalle.id}
                          ligaNombre={detalle.nombre}
                          jornadaId={jornada.id}
                          jornadaNumero={jornada.numero}
                          totalJornadas={totalJornadas}
                          fecha={jornada.fecha}
                          horaInicio={flex?.horaInicio ?? null}
                          horaFin={flex?.horaFin ?? null}
                          sedeDefault={clubName}
                          categoriaDefault={bundle?.config.categoria ?? ""}
                          maxDefault={cupoMax}
                          confirmados={participantIds.map((id) => ({
                            id,
                            nombre: names.get(id) ?? "Jugador",
                            fotoUrl: playerDetailsById.get(id)?.foto_url ?? null,
                          }))}
                          reservas={reserveIds.map((id) => ({
                            id,
                            nombre: names.get(id) ?? "Jugador",
                            fotoUrl: playerDetailsById.get(id)?.foto_url ?? null,
                          }))}
                          standings={
                            season?.ok
                              ? season.rows.map((row) => ({
                                  jugadorId: row.jugadorId,
                                  nombre: names.get(row.jugadorId) ?? "Jugador",
                                  puntos: row.puntos,
                                  jornadasJugadas: row.jornadasJugadas,
                                  fotoUrl:
                                    playerDetailsById.get(row.jugadorId)?.foto_url ??
                                    null,
                                }))
                              : []
                          }
                          publicUrl={publicLigaJornadaUrl(detalle.id, jornada.numero)}
                          jornadas={sortedJornadas.map((item) => ({
                            id: item.id,
                            numero: item.numero,
                            estado: item.estado,
                          }))}
                          nextJornadaId={nextJornada?.id ?? null}
                          onSelectJornada={setSelectedId}
                          scheduleLocked={!flex || jornadaCompleted || seasonClosed || hasScores}
                          onPersistSchedule={async (schedule) => {
                            if (!flex || jornadaCompleted || seasonClosed || hasScores) return;
                            await saveFlexJornadaSetup(jornada.id, {
                              fecha: schedule.fecha,
                              horaInicio: schedule.horaInicio,
                              horaFin: schedule.horaFin,
                              canchas: flex.canchas,
                              rondas: flex.rondas,
                              duracionRondaMin: flex.duracionRondaMin,
                              descansoMin: flex.descansoMin,
                            });
                            setBundle((current) => current && ({
                              ...current,
                              jornadas: current.jornadas.map((item) => item.jornadaId === jornada.id
                                ? { ...item, horaInicio: schedule.horaInicio, horaFin: schedule.horaFin }
                                : item),
                            }));
                            if (schedule.fecha !== jornada.fecha) onReload();
                          }}
                        />
                        </section>

                        <section
                          className="liga-flex-conv-section"
                          aria-labelledby="flex-conv-roster-title"
                        >
                          <header className="liga-flex-conv-section__head">
                            <span className="liga-flex-conv-section__step" aria-hidden>
                              2
                            </span>
                            <div>
                              <h3 id="flex-conv-roster-title">Jugadores de la jornada</h3>
                              <p>
                                Se suben solos con su Riviera ID. Aquí puedes quitar o agregar a
                                última hora.
                              </p>
                            </div>
                          </header>
                        <div
                          className={`liga-flex-capacity-banner${
                            layout.ok
                              ? " is-valid"
                              : participantIds.length > 0
                                ? " is-warning"
                                : ""
                          }`}
                        >
                          <TablerIcon
                            name={layout.ok ? "circle-check" : "info-circle"}
                            size={16}
                          />
                          <span>
                            {layout.ok
                              ? `Cupo oficial validado: ${participantIds.length} jugadores en ${layout.courtsUsed} canchas simultáneas.`
                              : participantIds.length > 0
                                ? layout.error
                                : "Los jugadores se suben solos con su Riviera ID desde el enlace público. Cuando confirmen, aparecen aquí."}
                          </span>
                        </div>

                        <div className="liga-flex-pool-toolbar">
                          <div className="liga-flex-search-box">
                            <TablerIcon
                              name="search"
                              size={15}
                              className="liga-flex-search-box__icon"
                            />
                            <input
                              className="liga-flex-input liga-flex-search-box__input"
                              value={query}
                              placeholder="Buscar por nombre o Riviera ID"
                              onChange={(event) => setQuery(event.target.value)}
                            />
                            {query ? (
                              <button
                                type="button"
                                className="liga-flex-search-box__clear"
                                onClick={() => setQuery("")}
                                aria-label="Limpiar búsqueda"
                              >
                                <TablerIcon name="x" size={13} />
                              </button>
                            ) : null}
                          </div>

                          <p className="liga-flex-pool-count">
                            {participantIds.length}/{cupoMax} convocados
                          </p>
                        </div>

                        <div className="liga-flex-roster-block">
                          <div className="liga-flex-roster-block__head">
                            <h3>Convocados</h3>
                            <span>{confirmedParticipantRows.length} confirmados</span>
                          </div>

                          {confirmedParticipantRows.length === 0 ? (
                            <p className="liga-flex__empty">
                              {query.trim()
                                ? "Ningún jugador convocado coincide con esa búsqueda."
                                : "Aún no hay confirmados. Los jugadores se suben solos desde el enlace público."}
                            </p>
                          ) : (
                            <ul className="liga-flex__people liga-flex-people-grid">
                              {confirmedParticipantRows.map((player) => (
                                <li
                                  key={player.id}
                                  className="liga-flex-person-card is-selected"
                                >
                                  <FlexPlayerAvatar
                                    fotoUrl={player.foto_url}
                                    nombre={player.nombre}
                                  />
                                  <div className="liga-flex-person-card__info">
                                    <strong className="liga-flex-person-card__name">
                                      {player.nombre}
                                    </strong>
                                    <span className="liga-flex-person-card__meta">
                                      {player.riviera_id || "Confirmado"}
                                      {player.categoria
                                        ? ` · ${
                                            JUGADOR_CATEGORIA_LABELS[player.categoria] ||
                                            player.categoria
                                          }`
                                        : ""}
                                    </span>
                                  </div>
                                  <div className="liga-flex-person-card__actions">
                                    <span className="liga-flex-confirmed-pill">
                                      Confirmado
                                    </span>
                                    <button
                                      type="button"
                                      className="liga-flex-person-card__btn is-remove"
                                      disabled={busy || hasScores || jornadaCompleted}
                                      onClick={() => toggleParticipant(player.id, true)}
                                      aria-label={`Quitar a ${player.nombre}`}
                                    >
                                      Quitar
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        {reserveParticipantRows.length > 0 ? (
                          <div className="liga-flex-roster-block">
                            <div className="liga-flex-roster-block__head">
                              <h3>En reserva</h3>
                              <span>{reserveIds.length}/2 reserva</span>
                            </div>

                            <ul className="liga-flex__people liga-flex-people-grid">
                              {reserveParticipantRows.map((player, index) => (
                                <li key={player.id} className="liga-flex-person-card">
                                  <FlexPlayerAvatar
                                    fotoUrl={player.foto_url}
                                    nombre={player.nombre}
                                  />
                                  <div className="liga-flex-person-card__info">
                                    <strong className="liga-flex-person-card__name">
                                      {player.nombre}
                                    </strong>
                                    <span className="liga-flex-person-card__meta">
                                      {player.riviera_id || `Reserva ${index + 1}`}
                                      {player.categoria
                                        ? ` · ${
                                            JUGADOR_CATEGORIA_LABELS[player.categoria] ||
                                            player.categoria
                                          }`
                                        : ""}
                                    </span>
                                  </div>
                                  <div className="liga-flex-person-card__actions">
                                    <span className="liga-flex-confirmed-pill">
                                      Reserva {index + 1}
                                    </span>
                                    {participantIds.length < cupoMax ? (
                                      <button
                                        type="button"
                                        className="liga-flex-person-card__btn is-add"
                                        disabled={busy || hasScores || jornadaCompleted}
                                        onClick={() =>
                                          void run(() =>
                                            promoteFlexReserva(
                                              jornada.id,
                                              player.id,
                                              participantIds
                                            )
                                          )
                                        }
                                      >
                                        Subir
                                      </button>
                                    ) : null}
                                    <button
                                      type="button"
                                      className="liga-flex-person-card__btn is-remove"
                                      disabled={busy || hasScores || jornadaCompleted}
                                      onClick={() =>
                                        void run(() =>
                                          removeFlexReserva(jornada.id, player.id)
                                        )
                                      }
                                      aria-label={`Quitar de reserva a ${player.nombre}`}
                                    >
                                      Quitar
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        <details
                          className="liga-flex-roster-block liga-flex-pool-disclosure"
                          open={query.trim().length > 0 || undefined}
                        >
                          <summary className="liga-flex-pool-disclosure__summary">
                            <span className="liga-flex-pool-disclosure__title">
                              Agregar o cambiar jugador (última hora) · Jugadores del club
                            </span>
                            <span className="liga-flex-pool-disclosure__count">
                              {availablePool.length} disponibles
                            </span>
                          </summary>

                          <div className="liga-flex-pool-disclosure__body">
                            {visiblePool.length === 0 ? (
                              <p className="liga-flex__empty">
                                {query.trim()
                                  ? "Nadie más coincide con esa búsqueda, o ya está convocado."
                                  : "Todos los jugadores disponibles del club ya fueron convocados."}
                              </p>
                            ) : (
                              <ul className="liga-flex__people liga-flex-people-grid">
                                {visiblePool.map((player) => (
                                  <li key={player.id} className="liga-flex-person-card">
                                    <FlexPlayerAvatar
                                      fotoUrl={player.foto_url}
                                      nombre={player.nombre}
                                    />
                                    <div className="liga-flex-person-card__info">
                                      <strong className="liga-flex-person-card__name">
                                        {player.nombre}
                                      </strong>
                                      <span className="liga-flex-person-card__meta">
                                        {player.riviera_id || "Sin Riviera ID"}
                                        {player.categoria
                                          ? ` · ${
                                              JUGADOR_CATEGORIA_LABELS[player.categoria] ||
                                              player.categoria
                                            }`
                                          : ""}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      className="liga-flex-person-card__btn is-add"
                                      disabled={
                                        busy ||
                                        hasScores ||
                                        jornadaCompleted ||
                                        participantIds.length >= cupoMax
                                      }
                                      onClick={() => toggleParticipant(player.id, false)}
                                    >
                                      Añadir
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}

                            {availablePool.length > 0 ? (
                              <div className="liga-flex-pool-more">
                                <span>
                                  {visiblePool.length} de {availablePool.length}
                                </span>
                                {poolRemaining > 0 ? (
                                  <button
                                    type="button"
                                    className="liga-flex-pool-more__btn"
                                    onClick={() => setPoolShown((current) => current + 12)}
                                  >
                                    Ver {Math.min(12, poolRemaining)} más
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </details>

                        <FlexRegistroUnicoHint />
                        </section>
                      </div>
                    ) : null}

                    {/* ─── SUB-PESTAÑA 3: CONFIGURACIÓN DE JORNADA ─── */}
                    {jornadaSubTab === "config" ? (
                      <div
                        className="liga-flex-subpanel"
                        role="tabpanel"
                        aria-label="Configuración de Jornada"
                      >
                        <ConfigFields
                          key={jornada.id}
                          costoBase={bundle?.config?.participacionJornadaMxn ?? null}
                          jornadaNumero={jornada.numero}
                          participantCount={participantIds.length}
                          layoutOk={layout.ok}
                          layoutNote={
                            layout.ok
                              ? `Cupo completo: ${participantIds.length} de ${cupoMax} jugadores (${layout.courtsUsed} canchas).`
                              : layout.error ??
                                `Faltan ${Math.max(0, 12 - participantIds.length)} jugadores para completar el cupo mínimo.`
                          }
                          flex={flex}
                          fecha={jornada.fecha}
                          disabled={
                            busy ||
                            hasScores ||
                            jornadaCompleted ||
                            detalle.estado === "completed"
                          }
                          onSave={(patch) => void run(async () => {
                            await saveFlexJornadaSetup(jornada.id, patch);
                            setNotice(`Configuración guardada para la jornada ${jornada.numero}.`);
                          })}
                        />
                      </div>
                    ) : null}
                  </section>
                </div>

                {/* ── PANEL LATERAL DERECHO STICKY (320px): SOLO 2 BLOQUES ESENCIALES ── */}
                <aside className="liga-flex-workspace__side">
                  <section className="liga-flex-card">
                    <div className="liga-flex-card__head">
                      <div>
                        <span className="liga-flex-card__eyebrow">
                          Jornada {String(jornada.numero).padStart(2, "0")}
                        </span>
                        <h3 className="liga-flex-card__title">Resumen de Jornada</h3>
                      </div>
                      {currentJornadaState ? (
                        <span
                          className={`liga-flex-jornada-badge liga-flex-jornada-badge--${currentJornadaState.key}`}
                        >
                          {currentJornadaState.label}
                        </span>
                      ) : null}
                    </div>

                    <dl className="liga-flex-ops-summary">
                      <div className="liga-flex-ops-summary__row">
                        <dt>Estado</dt>
                        <dd>{currentJornadaState?.label ?? "Pendiente"}</dd>
                      </div>
                      <div className="liga-flex-ops-summary__row">
                        <dt>Inscritos</dt>
                        <dd>
                          {participantIds.length}/{cupoMax}
                        </dd>
                      </div>
                      <div className="liga-flex-ops-summary__row">
                        <dt>Partidos</dt>
                        <dd>{partidos.length}</dd>
                      </div>
                      <div className="liga-flex-ops-summary__row">
                        <dt>Pendientes</dt>
                        <dd>{pendingMatchesCount}</dd>
                      </div>
                    </dl>

                    <div className="liga-flex-ops__links-row">
                      <a
                        href={publicLigaJornadaUrl(detalle.id, jornada.numero)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <TablerIcon name="external-link" size={14} />
                        <span>Ver jornada pública</span>
                      </a>
                      <button
                        type="button"
                        className={copiedLinkKey === "jornada" ? "is-copied" : undefined}
                        aria-label="Copiar enlace de la jornada"
                        onClick={() =>
                          void copyLink(
                            publicLigaJornadaUrl(detalle.id, jornada.numero),
                            "jornada"
                          )
                        }
                      >
                        <TablerIcon
                          name={copiedLinkKey === "jornada" ? "check" : "copy"}
                          size={14}
                        />
                      </button>
                    </div>
                  </section>

                  <section className="liga-flex-card">
                    <div className="liga-flex-card__head">
                      <div>
                        <span className="liga-flex-card__eyebrow">Control operativo</span>
                        <h3 className="liga-flex-card__title">Acciones Rápidas</h3>
                      </div>
                    </div>

                    <div className="liga-flex-quick-actions">
                      {jornadaCompleted ? (
                        <Button
                          type="button"
                          variant="primary"
                          className="liga-flex-quick-actions__btn"
                          disabled
                        >
                          <TablerIcon name="sparkles" size={15} />
                          <span>Generar enfrentamientos</span>
                        </Button>
                      ) : jornadaUpcoming && jornadaSubTab !== "partidos" ? (
                        <Button
                          type="button"
                          variant="primary"
                          className="liga-flex-quick-actions__btn"
                          disabled={busy || !canStartJornada}
                          onClick={handleStartJornada}
                        >
                          <TablerIcon name="player-play" size={15} />
                          <span>Iniciar jornada</span>
                        </Button>
                      ) : jornadaStarted && canGenerateRound && jornadaSubTab !== "partidos" ? (
                        <Button
                          type="button"
                          variant="primary"
                          className="liga-flex-quick-actions__btn"
                          disabled={busy}
                          onClick={handleGenerateRound}
                        >
                          <TablerIcon name="sparkles" size={15} />
                          <span>
                            {roundAction?.kind === "replace"
                              ? `Regenerar ronda ${roundAction.round}`
                              : `Generar ronda ${roundAction?.round ?? 1}`}
                          </span>
                        </Button>
                      ) : null}

                      <Button
                        type="button"
                        variant={canConfirmOrCloseRound && jornadaStarted ? "primary" : "secondary"}
                        className="liga-flex-quick-actions__btn"
                        disabled={busy || !canConfirmOrCloseRound}
                        onClick={handleCloseOrConfirmJornada}
                      >
                        <TablerIcon name="check" size={15} />
                        <span>Cerrar jornada</span>
                      </Button>
                    </div>

                    <p className="liga-flex-ops__status">
                      {jornada.estado === "completed"
                        ? "Jornada cerrada. Los puntos oficiales ya impactaron la clasificación."
                        : jornadaUpcoming
                          ? !layout.ok
                            ? "Completa mínimo 12 jugadores en Convocatoria para poder iniciar la jornada."
                            : "Convocatoria lista. Inicia la jornada para habilitar la generación de encuentros."
                          : roundAction?.kind === "confirm"
                            ? `Ronda ${roundAction.round} lista para confirmar o cerrar.`
                            : pendingMatchesCount > 0
                              ? `Captura ${pendingMatchesCount} ${
                                  pendingMatchesCount === 1 ? "resultado pendiente" : "resultados pendientes"
                                } para avanzar.`
                              : roundAction?.kind === "blocked"
                                ? roundAction.reason
                                : generatedRounds.length === 0
                                  ? "Jornada en curso. Genera los enfrentamientos desde el panel de Partidos."
                                  : `Listo para generar la ronda ${roundAction?.round ?? generatedRounds.length + 1}.`}
                    </p>
                  </section>
                </aside>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════
            5A. PESTAÑA: CLASIFICACIÓN GENERAL
            ═══════════════════════════════════════════════════════════ */}
        {activeTab === "clasificacion" ? (
          <section className="liga-flex-card" role="tabpanel" aria-label="Clasificación">
            <div className="liga-flex-card__head">
              <div>
                <span className="liga-flex-card__eyebrow">Ranking oficial de temporada</span>
                <h2 className="liga-flex-card__title">Clasificación General</h2>
              </div>
              <span className="liga-flex-pill">
                {completedJornadasCount} jornadas contabilizadas
              </span>
            </div>

            {bundle?.honores ? (
              <ol className="liga-flex__podio">
                <li>
                  <p className="liga-flex__kicker">Campeón</p>
                  <strong>{names.get(bundle.honores.campeonId) ?? "Jugador"}</strong>
                </li>
                <li>
                  <p className="liga-flex__kicker">Subcampeón</p>
                  <strong>{names.get(bundle.honores.subcampeonId) ?? "Jugador"}</strong>
                </li>
                <li>
                  <p className="liga-flex__kicker">Tercer lugar</p>
                  <strong>
                    {bundle.honores.tercerId
                      ? names.get(bundle.honores.tercerId) ?? "Jugador"
                      : "Sin tercer lugar"}
                  </strong>
                </li>
              </ol>
            ) : null}

            {season?.ok && season.rows.length > 0 ? (
              <div className="liga-flex__table-wrap">
                <table className="liga-flex__table liga-flex-standings-table">
                  <thead>
                    <tr>
                      <th>Pos.</th>
                      <th>Jugador</th>
                      <th>Riviera ID</th>
                      <th>JJ</th>
                      <th>Puntos</th>
                      <th>Desempeño</th>
                    </tr>
                  </thead>
                  <tbody>
                    {season.rows.map((row) => {
                      const info = playerDetailsById.get(row.jugadorId);
                      const playerName = names.get(row.jugadorId) ?? "Jugador";
                      const wins = row.porPosicion[0] ?? 0;
                      const podiums =
                        (row.porPosicion[0] ?? 0) +
                        (row.porPosicion[1] ?? 0) +
                        (row.porPosicion[2] ?? 0);
                      const avg = Math.round(
                        row.puntos / Math.max(1, row.jornadasJugadas)
                      );

                      return (
                        <tr key={row.jugadorId} className="liga-flex-standings-row">
                          <td data-label="Posición">
                            <span
                              className={`liga-flex-pos-badge${
                                row.posicion <= 3 ? ` is-top-${row.posicion}` : ""
                              }`}
                            >
                              {row.posicion}º
                            </span>
                          </td>
                          <td data-label="Jugador">
                            <div className="liga-flex-standings-player">
                              <FlexPlayerAvatar
                                fotoUrl={info?.foto_url}
                                nombre={playerName}
                              />
                              <div className="liga-flex-standings-player__body">
                                <strong className="liga-flex-standings-player__name">
                                  {playerName}
                                </strong>
                                {info?.categoria ? (
                                  <span className="liga-flex-standings-player__cat">
                                    {JUGADOR_CATEGORIA_LABELS[info.categoria] ||
                                      info.categoria}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </td>
                          <td data-label="Riviera ID">
                            <span className="liga-flex-code-badge">
                              {info?.riviera_id || "—"}
                            </span>
                          </td>
                          <td data-label="Jornadas jugadas">
                            <strong>{row.jornadasJugadas}</strong>
                          </td>
                          <td data-label="Puntos">
                            <strong className="liga-flex-standings-points">
                              {row.puntos} pts
                            </strong>
                          </td>
                          <td data-label="Desempeño">
                            <div className="liga-flex-standings-perf">
                              <span className="liga-flex-perf-chip">
                                {wins} {wins === 1 ? "victoria" : "victorias"} (1º)
                              </span>
                              <span className="liga-flex-perf-chip">
                                {podiums} podios
                              </span>
                              <span className="liga-flex-perf-chip">
                                Prom. {avg} pts/J
                              </span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="liga-flex-empty-box">
                <TablerIcon name="trophy" size={32} />
                <p className="liga-flex__empty">
                  {season && !season.ok
                    ? season.reason
                    : "Todavía no hay jornadas con puntos oficiales."}
                </p>
              </div>
            )}
          </section>
        ) : null}

        {/* ═══════════════════════════════════════════════════════════
            5B. PESTAÑA: DIRECTORIO DE JUGADORES
            ═══════════════════════════════════════════════════════════ */}
        {activeTab === "jugadores" ? (
          <section className="liga-flex-card" role="tabpanel" aria-label="Jugadores">
            <div className="liga-flex-card__head">
              <div>
                <span className="liga-flex-card__eyebrow">Plantilla de la liga</span>
                <h2 className="liga-flex-card__title">Directorio de Jugadores</h2>
              </div>
              <span className="liga-flex-pill">
                {directoryPlayers.length} jugadores
              </span>
            </div>

            <div className="liga-flex-directory-toolbar">
              <div className="liga-flex-search-box">
                <TablerIcon name="search" size={15} className="liga-flex-search-box__icon" />
                <input
                  className="liga-flex-input liga-flex-search-box__input"
                  value={directoryQuery}
                  placeholder="Buscar jugador por nombre, Riviera ID o correo…"
                  onChange={(e) => setDirectoryQuery(e.target.value)}
                />
                {directoryQuery ? (
                  <button
                    type="button"
                    className="liga-flex-search-box__clear"
                    onClick={() => setDirectoryQuery("")}
                    aria-label="Limpiar búsqueda"
                  >
                    <TablerIcon name="x" size={13} />
                  </button>
                ) : null}
              </div>
            </div>

            <FlexRegistroUnicoHint />

            {directoryPlayers.length === 0 ? (
              <div className="liga-flex-empty-box">
                <TablerIcon name="users" size={32} />
                <p className="liga-flex__empty">
                  No se encontraron jugadores con el criterio de búsqueda actual.
                </p>
              </div>
            ) : (
              <>
                <div className="liga-flex-directory-grid">
                  {directoryPlayers.slice(0, directoryShown).map((player) => {
                    const convocatorias = convocatoriasByPlayer.get(player.id) ?? [];
                    const seasonStat = seasonPointsByPlayer.get(player.id);
                    const inCurrentJornada = jornada
                      ? (bundle?.participantes[jornada.id] ?? []).includes(player.id)
                      : false;

                    return (
                      <article key={player.id} className="liga-flex-directory-card">
                        <div className="liga-flex-directory-card__top">
                          <FlexPlayerAvatar
                            fotoUrl={player.foto_url}
                            nombre={player.nombre}
                          />
                          <div className="liga-flex-directory-card__identity">
                            <strong className="liga-flex-directory-card__name">
                              {player.nombre}
                            </strong>
                            <div className="liga-flex-directory-card__badges">
                              {player.riviera_id ? (
                                <span className="liga-flex-code-badge">
                                  {player.riviera_id}
                                </span>
                              ) : null}
                              {player.categoria ? (
                                <span className="liga-flex-perf-chip">
                                  {JUGADOR_CATEGORIA_LABELS[player.categoria] ||
                                    player.categoria}
                                </span>
                              ) : null}
                              {inCurrentJornada && jornada ? (
                                <span className="liga-flex-confirmed-pill">
                                  En J{String(jornada.numero).padStart(2, "0")}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <div className="liga-flex-directory-card__stats">
                          <div>
                            <span>Convocatorias</span>
                            <strong>{convocatorias.length} fechas</strong>
                          </div>
                          <div>
                            <span>Puntos temporada</span>
                            <strong>{seasonStat ? `${seasonStat.puntos} pts` : "0 pts"}</strong>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {directoryPlayers.length > directoryShown ? (
                  <div className="liga-flex-pool-more">
                    <span>
                      {Math.min(directoryShown, directoryPlayers.length)} de{" "}
                      {directoryPlayers.length}
                    </span>
                    <button
                      type="button"
                      className="liga-flex-pool-more__btn"
                      onClick={() => setDirectoryShown((current) => current + 12)}
                    >
                      Ver {Math.min(12, directoryPlayers.length - directoryShown)} más
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}
      </div>
      {editingLeague && (
        <FlexLeagueEditor
          key={detalle.id}
          liga={detalle}
          categoria={bundle?.config.ligaId === detalle.id ? bundle.config.categoria : undefined}
          onDetailsSaved={onDatosGuardados ?? onReload}
          onCategorySaved={(categoria) => {
            setBundle((current) => current && ({
              ...current, config: { ...current.config, categoria },
            }));
          }}
          onClose={(saved) => {
            setEditingLeague(false);
            if (saved) setNotice("Datos de la liga actualizados.");
          }}
        />
      )}
      <Modal
        open={resetOpen && jornada != null}
        onClose={() => {
          if (busy) return;
          setResetOpen(false);
          setResetText("");
        }}
        title="¿REINICIAR ESTA JORNADA?"
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setResetOpen(false);
                setResetText("");
              }}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={busy || resetText !== "REINICIAR" || !resetGuard.ok || jornada == null}
              onClick={() => {
                if (!jornada || !resetGuard.ok) return;
                void run(async () => {
                  await resetFlexJornada(jornada.id, "REINICIAR");
                  setResetOpen(false);
                  setResetText("");
                  setPickedRound(null);
                  setNotice("Jornada reiniciada. Los convocados y el horario se conservan.");
                });
              }}
            >
              Reiniciar jornada
            </Button>
          </>
        }
      >
        <div className="liga-flex-reset">
          <p>
            Se eliminará la programación deportiva y se restablecerán los resultados de esta jornada. Esta acción no afectará otras jornadas ni eliminará jugadores del Registro Único.
          </p>
          {jornada ? (
            <dl>
              <div><dt>Jornada</dt><dd>{String(jornada.numero).padStart(2, "0")}</dd></div>
              <div><dt>Rondas generadas</dt><dd>{generatedRounds.length}</dd></div>
              <div><dt>Partidos con resultados</dt><dd>{matchesWithResult}</dd></div>
              <div><dt>Rondas confirmadas</dt><dd>{confirmedRounds.length}</dd></div>
              <div><dt>Estado del cierre</dt><dd>{jornada.estado === "completed" ? "Cerrada" : "Abierta"}</dd></div>
              <div>
                <dt>Puntos oficiales de esta jornada</dt>
                <dd>{officialPoints}</dd>
              </div>
            </dl>
          ) : null}
          {resetGuard.ok ? (
            <p>
              Los puntos Flex de esta jornada se retiran de la clasificación. No se borran movimientos de otras jornadas ni del registro de clases.
            </p>
          ) : (
            <p className="liga-flex-reset__block">{resetGuard.error}</p>
          )}
          <label>
            <span>Escribe REINICIAR para continuar</span>
            <input
              value={resetText}
              disabled={busy || !resetGuard.ok}
              autoComplete="off"
              onChange={(event) => setResetText(event.target.value)}
            />
          </label>
        </div>
      </Modal>

      <Modal
        open={correction != null}
        onClose={() => {
          if (busy) return;
          closeCorrection();
        }}
        title="CONFIRMAR CORRECCIÓN DE RESULTADO"
        size="sm"
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={closeCorrection}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={busy || correctionMotivo.trim().length < 4}
              onClick={() => void submitCorrection()}
            >
              Confirmar corrección
            </Button>
          </>
        }
      >
        {correction ? (
          <div className="liga-flex-correction-modal">
            <dl className="liga-flex-correction-modal__summary">
              <div>
                <dt>Ronda y cancha</dt>
                <dd>
                  Ronda R{String(correction.partido.ronda).padStart(2, "0")} · Cancha{" "}
                  {correction.partido.cancha ?? "—"}
                </dd>
              </div>
              <div>
                <dt>Parejas participantes</dt>
                <dd>
                  {formatPairNames(correction.partido, "pareja1", names)} vs{" "}
                  {formatPairNames(correction.partido, "pareja2", names)}
                </dd>
              </div>
              <div>
                <dt>Resultado anterior</dt>
                <dd>
                  {correction.partido.score_pareja1 ?? "—"} -{" "}
                  {correction.partido.score_pareja2 ?? "—"}
                </dd>
              </div>
              <div>
                <dt>Resultado corregido</dt>
                <dd className="is-new-score">
                  {correction.scoreA} - {correction.scoreB}
                </dd>
              </div>
            </dl>

            <label className="liga-flex-correction-modal__field">
              <span>Motivo de la corrección</span>
              <input
                className="liga-flex-input"
                value={correctionMotivo}
                maxLength={300}
                disabled={busy}
                placeholder="Motivo de la corrección (mínimo 4 caracteres)"
                autoFocus
                onChange={(event) => setCorrectionMotivo(event.target.value)}
              />
            </label>

            {correctionError ? (
              <p className="liga-flex-correction-modal__error" role="alert">
                {correctionError}
              </p>
            ) : null}

            <p className="liga-flex-correction-modal__info">
              {jornadaCompleted
                ? "La clasificación se actualizará automáticamente. Los puntos anteriores se sustituirán sin duplicar registros."
                : "Se actualizará la clasificación provisional. Los puntos se asignarán al finalizar la jornada."}
            </p>
          </div>
        ) : null}
      </Modal>
    </LigaPageShell>
  );
};

function FlexRegistroUnicoHint() {
  return (
    <div className="liga-flex-registro-hint">
      <div>
        <p className="liga-flex-registro-hint__title">¿No encuentras al jugador?</p>
        <p className="liga-flex-registro-hint__copy">
          Para participar en Riviera Flex League, primero debe contar con un registro único en Riviera Open.
        </p>
      </div>
      <Button type="button" variant="secondary" onClick={() => navigateJugadoresLista()}>
        Ir al registro único
      </Button>
    </div>
  );
}

function retaEnd(inicio: string, minutes: number): string | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(inicio.trim());
  if (!match) return null;
  const total = Number(match[1]) * 60 + Number(match[2]) + Math.floor(minutes);
  if (total >= 24 * 60) return null;
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function ConfigFields({
  jornadaNumero,
  costoBase,
  participantCount,
  layoutOk,
  layoutNote,
  flex,
  fecha,
  disabled,
  onSave,
}: {
  jornadaNumero: number;
  costoBase: number | null;
  participantCount: number;
  layoutOk: boolean;
  layoutNote: string;
  flex: NonNullable<FlexBundle["jornadas"][number]>;
  fecha: string | null;
  disabled: boolean;
  onSave: (patch: {
    fecha: string | null;
    canchas: number;
    rondas: number;
    duracionRondaMin: number;
    descansoMin: number;
    horaInicio: string | null;
    horaFin: string | null;
    costoMxn?: number | null;
  }) => void;
}) {
  const [importe, setImporte] = useState(String(flex.costoMxn ?? ""));
  const costo = parseCostoJornada(importe);
  const costoInvalido = costo === undefined;
  const [dia, setDia] = useState(fecha ?? "");
  const [canchas, setCanchas] = useState(flex.canchas);
  const [rondas, setRondas] = useState(flex.rondas);
  const [inicio, setInicio] = useState(flex.horaInicio ?? "");
  const [tiempo, setTiempo] = useState(
    String(windowMinutes(flex.horaInicio, flex.horaFin) ?? "")
  );

  useEffect(() => {
    setDia(fecha ?? "");
    setCanchas(flex.canchas);
    setRondas(flex.rondas);
    setInicio(flex.horaInicio ?? "");
    setTiempo(String(windowMinutes(flex.horaInicio, flex.horaFin) ?? ""));
    setImporte(String(flex.costoMxn ?? ""));
  }, [flex, fecha]);

  const tiempoMin = Number(tiempo);
  const fin =
    inicio && Number.isFinite(tiempoMin) && tiempoMin > 0
      ? retaEnd(inicio, tiempoMin)
      : null;
  const cupoMaximo = Math.max(12, Math.min(16, canchas * 4));

  return (
    <div className="liga-flex-config-card">
      <div className="liga-flex-config-grid">
        <label className="liga-flex-field">
          <span>Nombre de jornada</span>
          <input
            className="liga-flex-input"
            type="text"
            value={`Jornada ${String(jornadaNumero).padStart(2, "0")}`}
            readOnly
          />
        </label>

        <label className="liga-flex-field">
          <span>Fecha</span>
          <input
            className="liga-flex-input"
            type="date"
            value={dia}
            disabled={disabled}
            onChange={(e) => setDia(e.target.value)}
          />
        </label>

        <label className="liga-flex-field">
          <span>Hora</span>
          <input
            className="liga-flex-input"
            type="time"
            value={inicio}
            disabled={disabled}
            onChange={(e) => setInicio(e.target.value)}
          />
        </label>

        <label className="liga-flex-field">
          <span>Cupo máximo</span>
          <select
            className="liga-flex-input"
            value={String(canchas)}
            disabled={disabled}
            onChange={(e) => setCanchas(Number(e.target.value) || 3)}
          >
            <option value="3">12 jugadores (3 canchas)</option>
            <option value="4">16 jugadores (4 canchas)</option>
          </select>
        </label>

        <label className="liga-flex-field">
          <span>Número de rondas</span>
          <input
            className="liga-flex-input"
            type="number"
            min={1}
            max={24}
            value={rondas}
            disabled={disabled}
            onChange={(e) => setRondas(Number(e.target.value) || 1)}
          />
        </label>

        <label className="liga-flex-field">
          <span>Tiempo de la reta (min)</span>
          <input
            className="liga-flex-input"
            type="number"
            min={1}
            max={480}
            value={tiempo}
            disabled={disabled}
            onChange={(e) => setTiempo(e.target.value)}
          />
        </label>

        <div className="liga-flex-cost">
          <div>
            <strong>Costo de la jornada</strong>
            <small>
              {costo === 0 ? "Gratis" : costo === null
                ? costoBase == null ? "Por confirmar" : `Precio base de la liga · ${costoJornadaLabel(costoBase)}`
                : "Visible en la convocatoria y en WhatsApp"}
            </small>
          </div>
          <label className="liga-flex-field">
            <span>Importe por jugador (MXN)</span>
            <input
              className="liga-flex-input"
              inputMode="decimal"
              aria-label="Importe por jugador (MXN)"
              placeholder="Ej. 250"
              value={importe}
              disabled={disabled}
              aria-invalid={costoInvalido}
              aria-describedby="flex-costo-ayuda"
              onChange={(event) => setImporte(event.target.value)}
            />
            <small id="flex-costo-ayuda">
              {costoInvalido
                ? "Usa de 0 a 99,999,999.99 MXN con hasta dos decimales."
                : "Escribe 0 si es gratis o déjalo vacío para usar el precio de la liga."}
            </small>
          </label>
        </div>
      </div>

      <div
        className={`liga-flex-capacity-banner${
          layoutOk ? " is-valid" : participantCount > 0 ? " is-warning" : ""
        }`}
      >
        <TablerIcon name={layoutOk ? "circle-check" : "info-circle"} size={16} />
        <span>
          {layoutNote} ({cupoMaximo} cupo · {canchas} canchas · {rondas} rondas
          {inicio && fin ? ` · ${inicio}–${fin}` : ""})
        </span>
      </div>

      <Button
        type="button"
        variant="primary"
        className="liga-flex-config-save-btn"
        disabled={disabled || costoInvalido}
        onClick={() =>
          onSave({
            ...(costo !== (flex.costoMxn ?? null) ? { costoMxn: costo } : {}),
            fecha: dia || null,
            canchas,
            rondas,
            duracionRondaMin: flex.duracionRondaMin,
            descansoMin: flex.descansoMin,
            horaInicio: inicio || null,
            horaFin: fin,
          })
        }
      >
        Guardar configuración
      </Button>

      <p className="liga-flex-config-tz">
        Horario en America/Mexico_City. Una jornada finalizada no se reprograma.
      </p>
    </div>
  );
}

function formatPairNames(
  partido: LigaPartido,
  side: "pareja1" | "pareja2",
  names: Map<string, string>
): string {
  const pair = side === "pareja1" ? partido.pareja1 : partido.pareja2;
  if (!pair) return "Pareja";
  return `${names.get(pair.jugador1_id) ?? "Jugador"} / ${
    names.get(pair.jugador2_id) ?? "Jugador"
  }`;
}

function plannedHistory(
  partidos: LigaPartido[],
  beforeRound?: number
): FlexPlannedMatch[] {
  return partidos.flatMap((partido) => {
    if (beforeRound != null && partido.ronda >= beforeRound) return [];
    const a1 = partido.pareja1?.jugador1_id;
    const a2 = partido.pareja1?.jugador2_id;
    const b1 = partido.pareja2?.jugador1_id;
    const b2 = partido.pareja2?.jugador2_id;
    if (!a1 || !a2 || !b1 || !b2) return [];
    return [
      {
        round: partido.ronda,
        court: partido.cancha ?? 1,
        pairA: [a1, a2],
        pairB: [b1, b2],
      },
    ];
  });
}

function MatchEditor({
  partidos,
  names,
  playersById,
  mode,
  busy,
  savedId,
  editingId,
  onStartEdit,
  onCancelEdit,
  onSave,
  onRequestCorrection,
}: {
  partidos: LigaPartido[];
  names: Map<string, string>;
  playersById: Map<string, LigaJugadorPoolItem>;
  mode: "capture" | "confirmed" | "locked";
  busy: boolean;
  savedId: string | null;
  editingId: string | null;
  onStartEdit: (partidoId: string) => void;
  onCancelEdit: () => void;
  onSave: (partido: LigaPartido, scoreA: number, scoreB: number) => void;
  onRequestCorrection: (partido: LigaPartido, scoreA: number, scoreB: number) => void;
}) {
  if (partidos.length === 0) return null;

  return (
    <div className="liga-flex-matches-list">
      {partidos.map((partido) => (
        <ScoreRow
          key={partido.id}
          partido={partido}
          names={names}
          playersById={playersById}
          mode={mode}
          busy={busy}
          saved={savedId === partido.id}
          editing={editingId === partido.id}
          onStartEdit={onStartEdit}
          onCancelEdit={onCancelEdit}
          onSave={onSave}
          onRequestCorrection={onRequestCorrection}
        />
      ))}
    </div>
  );
}

function PairAvatarStack({
  playerIds,
  names,
  playersById,
}: {
  playerIds: [string | undefined, string | undefined];
  names: Map<string, string>;
  playersById: Map<string, LigaJugadorPoolItem>;
}) {
  return (
    <span className="liga-flex-match-row__avatars" aria-hidden>
      {playerIds.map((playerId, index) => {
        const player = playerId ? playersById.get(playerId) : undefined;
        const playerName = (playerId ? names.get(playerId) : undefined) ?? "Jugador";
        return (
          <FlexPlayerAvatar
            key={`${playerId ?? "empty"}-${index}`}
            fotoUrl={player?.foto_url}
            nombre={playerName}
            size="xs"
            className="liga-flex-match-row__avatar"
          />
        );
      })}
    </span>
  );
}

function ScoreRow({
  partido,
  names,
  playersById,
  mode,
  busy,
  saved,
  editing,
  onStartEdit,
  onCancelEdit,
  onSave,
  onRequestCorrection,
}: {
  partido: LigaPartido;
  names: Map<string, string>;
  playersById: Map<string, LigaJugadorPoolItem>;
  mode: "capture" | "confirmed" | "locked";
  busy: boolean;
  saved: boolean;
  editing: boolean;
  onStartEdit: (partidoId: string) => void;
  onCancelEdit: () => void;
  onSave: (partido: LigaPartido, scoreA: number, scoreB: number) => void;
  onRequestCorrection: (partido: LigaPartido, scoreA: number, scoreB: number) => void;
}) {
  const capturedA = partido.score_pareja1?.toString() ?? "";
  const capturedB = partido.score_pareja2?.toString() ?? "";
  const [a, setA] = useState(capturedA);
  const [b, setB] = useState(capturedB);

  useEffect(() => {
    if (!editing) {
      setA(partido.score_pareja1?.toString() ?? "");
      setB(partido.score_pareja2?.toString() ?? "");
    }
  }, [partido.score_pareja1, partido.score_pareja2, editing]);

  const hasCaptured = capturedA !== "" && capturedB !== "";
  const dirty = a !== capturedA || b !== capturedB;
  const parsedA = Number(a);
  const parsedB = Number(b);
  const validScores =
    a.trim() !== "" &&
    b.trim() !== "" &&
    Number.isInteger(parsedA) &&
    parsedA >= 0 && parsedA <= 99 &&
    Number.isInteger(parsedB) &&
    parsedB >= 0 && parsedB <= 99;

  const canEditInputs =
    !busy && (mode === "capture" || (mode === "confirmed" && editing));

  return (
    <div
      className={[
        "liga-flex__score",
        "liga-flex-match-row",
        hasCaptured ? "is-captured" : "",
        editing ? "is-editing" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="liga-flex-match-row__meta">
        <span className="liga-flex-match-row__tag">
          R{String(partido.ronda).padStart(2, "0")} · C{partido.cancha ?? "—"}
        </span>
        <span
          className={`liga-flex-match-row__status ${
            hasCaptured ? "is-done" : "is-pending"
          }`}
        >
          {hasCaptured ? "Finalizado" : "Pendiente"}
        </span>
      </div>

      <div className="liga-flex-match-row__matchup">
        <div className="liga-flex-match-row__team is-local">
          <PairAvatarStack
            playerIds={[partido.pareja1?.jugador1_id, partido.pareja1?.jugador2_id]}
            names={names}
            playersById={playersById}
          />
          <span className="liga-flex-match-row__pair is-local">
            {formatPairNames(partido, "pareja1", names)}
          </span>
        </div>

        <div className="liga-flex-match-row__scores">
          <input
            className="liga-flex-score-input"
            inputMode="numeric"
            value={a}
            disabled={!canEditInputs}
            aria-label={`Marcador pareja 1 ronda ${partido.ronda} cancha ${partido.cancha ?? ""}`}
            onChange={(event) => setA(event.target.value)}
          />
          <span className="liga-flex-match-row__vs" aria-hidden>
            -
          </span>
          <input
            className="liga-flex-score-input"
            inputMode="numeric"
            value={b}
            disabled={!canEditInputs}
            aria-label={`Marcador pareja 2 ronda ${partido.ronda} cancha ${partido.cancha ?? ""}`}
            onChange={(event) => setB(event.target.value)}
          />
        </div>

        <div className="liga-flex-match-row__team is-visit">
          <PairAvatarStack
            playerIds={[partido.pareja2?.jugador1_id, partido.pareja2?.jugador2_id]}
            names={names}
            playersById={playersById}
          />
          <span className="liga-flex-match-row__pair is-visit">
            {formatPairNames(partido, "pareja2", names)}
          </span>
        </div>
      </div>

      <div className="liga-flex-match-row__controls">
        {mode === "capture" ? (
          <Button
            type="button"
            variant="secondary"
            className="liga-flex-match-row__save"
            disabled={busy || !validScores}
            onClick={() => onSave(partido, parsedA, parsedB)}
          >
            {saved && !dirty ? "Guardado" : "Guardar"}
          </Button>
        ) : null}

        {mode === "confirmed" && hasCaptured && !editing ? (
          <button
            type="button"
            className="liga-flex-match-row__edit"
            disabled={busy}
            aria-label={`Editar partido ronda ${partido.ronda} cancha ${partido.cancha ?? ""}`}
            onClick={() => {
              setA(capturedA);
              setB(capturedB);
              onStartEdit(partido.id);
            }}
          >
            <TablerIcon name="pencil" size={14} />
            <span>Editar</span>
          </button>
        ) : null}

        {mode === "confirmed" && editing ? (
          <div className="liga-flex-match-row__actions">
            <Button
              type="button"
              variant="primary"
              className="liga-flex-match-row__confirm-btn"
              disabled={busy || !validScores || !dirty}
              onClick={() => onRequestCorrection(partido, parsedA, parsedB)}
            >
              Guardar cambios
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="liga-flex-match-row__cancel-btn"
              disabled={busy}
              onClick={() => {
                setA(capturedA);
                setB(capturedB);
                onCancelEdit();
              }}
            >
              Cancelar
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function hydrateFlexPartidos(
  partidos: LigaPartido[],
  parejas: NonNullable<LigaDetalle["jornadas"][number]["parejas"]>
): LigaPartido[] {
  const byId = new Map(parejas.map((pareja) => [pareja.id, pareja]));
  return partidos.map((partido) => ({
    ...partido,
    pareja1: partido.pareja1 ?? byId.get(partido.pareja1_id),
    pareja2: partido.pareja2 ?? byId.get(partido.pareja2_id),
  }));
}

function toScored(partido: LigaPartido) {
  return {
    round: partido.ronda,
    pairA: [
      partido.pareja1?.jugador1_id ?? "",
      partido.pareja1?.jugador2_id ?? "",
    ] as [string, string],
    pairB: [
      partido.pareja2?.jugador1_id ?? "",
      partido.pareja2?.jugador2_id ?? "",
    ] as [string, string],
    scoreA: partido.score_pareja1,
    scoreB: partido.score_pareja2,
  };
}

