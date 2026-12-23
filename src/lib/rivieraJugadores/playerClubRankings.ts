import { buildPublicRankingUrl } from "../../components/jugadores/jugadoresPublicNav";
import { getOrganizerDisplayNameSync } from "../organizer/organizerDisplayName";
import { getClubRankingPosicionForJugador } from "./clubRankingPosicion";
import { normalizeRivieraGenero } from "./genero";
import type { JugadorParticipacion, RivieraJugadorWithStats } from "./types";

function isValidClubDisplayName(name: string | null | undefined): name is string {
  if (!name) return false;
  const clean = name.trim();
  return clean.length > 0 && clean.toLowerCase() !== "club";
}

const DEFAULT_CLUB_TEST_ORGANIZADOR_ID = "cd45cea7-a8ac-4596-b0ee-24959b4cbb5d";

/** Club Test es cuenta de pruebas y nunca debe aparecer en rankings de jugadores. */
function isTestClubRankingAccount(
  organizadorId: string,
  clubName?: string | null
): boolean {
  const cleanId = organizadorId.trim().toLowerCase();
  const envTestId = (process.env.REACT_APP_CLUB_TEST_ORGANIZADOR_ID ?? "")
    .trim()
    .toLowerCase();
  if (
    cleanId === DEFAULT_CLUB_TEST_ORGANIZADOR_ID ||
    (envTestId.length > 0 && cleanId === envTestId)
  ) {
    return true;
  }
  return (clubName ?? "").trim().toLowerCase() === "club test";
}

export interface PlayerClubRankingEntry {
  organizadorId: string;
  clubName: string;
  points: number;
  posicion: number | null;
  posicionLoading: boolean;
  rankingUrl: string;
  isContextClub: boolean;
  isRegistrationClub: boolean;
}

function addPointsEntry(
  map: Map<string, { points?: number; hint: string; hasActivity: boolean }>,
  orgId: string | null | undefined,
  opts: { points?: number; hint?: string; hasActivity?: boolean }
): void {
  const cleanId = orgId?.trim();
  if (!cleanId) return;
  const prev = map.get(cleanId);
  const nextPoints =
    opts.points != null && Number.isFinite(opts.points)
      ? prev?.points ?? opts.points
      : prev?.points;
  const nextHint =
    opts.hint && isValidClubDisplayName(opts.hint)
      ? opts.hint.trim()
      : prev?.hint ?? "";
  map.set(cleanId, {
    points: nextPoints,
    hint: nextHint,
    hasActivity: Boolean(prev?.hasActivity || opts.hasActivity),
  });
}

/**
 * Agrupa todas las cuentas/clubes donde el jugador tiene historial, puntos o
 * acceso concedido, conservando sus puntos independientes por cuenta.
 */
export function collectPlayerRankingAccounts(
  jugador: RivieraJugadorWithStats,
  options: {
    viewingOrgId?: string | null;
    registrationOrgId?: string | null;
    historial?: JugadorParticipacion[];
    historialOtrosClubes?: JugadorParticipacion[];
  } = {}
): PlayerClubRankingEntry[] {
  const viewOrg = options.viewingOrgId?.trim() || null;
  const regOrg = options.registrationOrgId?.trim() || null;
  const genero = normalizeRivieraGenero(jugador.genero) ?? "M";

  const byOrg = new Map<
    string,
    { points?: number; hint: string; hasActivity: boolean }
  >();

  // El ledger nacional solo identifica clubes. No sustituye los puntos locales.
  for (const club of jugador.pointsBreakdown?.pointsByClub ?? []) {
    addPointsEntry(byOrg, club.organizador_id, {
      points: club.points,
      hint: club.club_name,
      hasActivity: club.points !== 0,
    });
  }
  for (const club of jugador.pointsBreakdown?.officialPointsByClub ?? []) {
    addPointsEntry(byOrg, club.organizador_id, {
      hint: club.club_name,
      hasActivity: true,
    });
  }

  // 2) Carrera por club y grants multiclub
  for (const club of jugador.careerPuntosByClub ?? []) {
    addPointsEntry(byOrg, club.organizadorId, {
      points: club.puntos,
      hasActivity: club.puntos !== 0,
    });
  }
  for (const club of jugador.multiclubGranteePuntos ?? []) {
    addPointsEntry(byOrg, club.organizadorId, {
      points: club.puntosTotales,
      hasActivity: club.puntosTotales !== 0,
    });
  }

  // 3) Historial completo de participaciones (cualquier modalidad)
  const allHist = [
    ...(options.historial ?? []),
    ...(options.historialOtrosClubes ?? []),
  ];
  for (const row of allHist) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const orgId =
      (typeof meta.source_organizer_id === "string" && meta.source_organizer_id.trim()) ||
      (typeof meta.organizador_id === "string" && meta.organizador_id.trim()) ||
      null;
    const clubHint =
      (typeof meta.source_club_name === "string" && meta.source_club_name.trim()) ||
      (typeof meta.club_name === "string" && meta.club_name.trim()) ||
      undefined;
    if (orgId) {
      addPointsEntry(byOrg, orgId, {
        hint: clubHint,
        hasActivity: true,
      });
    }
  }

  // 4) Club de registro / acceso origen / contexto actual si ya tiene actividad o puntaje
  const fallbackPts = jugador.stats?.puntos_totales ?? 0;
  if (regOrg && (byOrg.has(regOrg) || fallbackPts !== 0 || byOrg.size > 0)) {
    addPointsEntry(byOrg, regOrg, {
      points: byOrg.get(regOrg)?.points ?? (jugador.organizador_id === regOrg ? fallbackPts : 0),
      hasActivity: Boolean(byOrg.get(regOrg)?.hasActivity || fallbackPts !== 0 || byOrg.size > 0),
    });
  }
  if (viewOrg && (byOrg.has(viewOrg) || fallbackPts !== 0)) {
    addPointsEntry(byOrg, viewOrg, {
      points: byOrg.get(viewOrg)?.points ?? jugador.pointsBreakdown?.currentClubPoints ?? 0,
      hasActivity: Boolean(byOrg.get(viewOrg)?.hasActivity || fallbackPts !== 0),
    });
  }

  const entries: PlayerClubRankingEntry[] = [];
  for (const [organizadorId, info] of Array.from(byOrg.entries())) {
    if (
      !info.hasActivity &&
      !info.points &&
      organizadorId !== viewOrg &&
      organizadorId !== regOrg
    ) {
      continue;
    }
    const cachedName = getOrganizerDisplayNameSync(organizadorId);
    const clubName = isValidClubDisplayName(cachedName)
      ? cachedName
      : isValidClubDisplayName(info.hint)
        ? info.hint
        : "Club";
    if (isTestClubRankingAccount(organizadorId, clubName)) {
      continue;
    }

    entries.push({
      organizadorId,
      clubName,
      points: info.points ?? 0,
      posicion: null,
      posicionLoading: false,
      rankingUrl: buildPublicRankingUrl(organizadorId, genero),
      isContextClub: organizadorId === viewOrg,
      isRegistrationClub: organizadorId === regOrg,
    });
  }

  return sortPlayerClubRankingAccounts(entries);
}

/**
 * Orden obligatorio de rankings del jugador:
 * 1. Primer lugar: club de registro (origen del jugador).
 * 2. Después: resto de clubes donde ha jugado, por puntos descendentes.
 */
export function sortPlayerClubRankingAccounts(
  entries: PlayerClubRankingEntry[]
): PlayerClubRankingEntry[] {
  const hasRegistration = entries.some((e) => e.isRegistrationClub);
  return [...entries].sort((a, b) => {
    if (a.isRegistrationClub !== b.isRegistrationClub) {
      return a.isRegistrationClub ? -1 : 1;
    }
    if (!hasRegistration && a.isContextClub !== b.isContextClub) {
      return a.isContextClub ? -1 : 1;
    }
    if (b.points !== a.points) return b.points - a.points;
    if (a.isContextClub !== b.isContextClub) return a.isContextClub ? -1 : 1;
    return a.clubName.localeCompare(b.clubName, "es");
  });
}

/**
 * Obtiene la posición exacta (#X) y puntos de cada club donde participa el jugador.
 */
export async function fetchPositionsForPlayerClubs(
  accounts: PlayerClubRankingEntry[],
  jugador: Pick<RivieraJugadorWithStats, "id" | "categoria" | "genero">,
  options?: {
    linkedProfiles?: ReadonlyArray<{ jugadorId: string; organizadorId: string }>;
    canonicalJugadorId?: string | null;
  }
): Promise<Record<string, { posicion: number | null; puntos?: number }>> {
  if (!jugador.id || accounts.length === 0) return {};
  const genero = normalizeRivieraGenero(jugador.genero) ?? "M";
  const categoria = String(jugador.categoria ?? "").trim() || "open";
  const canonicalId = options?.canonicalJugadorId?.trim() || "";
  const idByOrg = new Map<string, string>();
  for (const profile of options?.linkedProfiles ?? []) {
    const org = profile.organizadorId?.trim();
    const jid = profile.jugadorId?.trim();
    if (org && jid && !idByOrg.has(org)) idByOrg.set(org, jid);
  }

  // Do not fan out every club at once on a public profile.
  const lookup = async (acc: PlayerClubRankingEntry) => {
      const candidates = Array.from(
        new Set(
          [idByOrg.get(acc.organizadorId), jugador.id, canonicalId].filter(
            (v): v is string => Boolean(v && v.trim())
          )
        )
      );
      let row = null;
      for (const candidateId of candidates) {
        row = await getClubRankingPosicionForJugador(
          acc.organizadorId,
          candidateId,
          categoria,
          genero
        );
        if (row && row.posicion > 0) break;
      }
      return {
        organizadorId: acc.organizadorId,
        posicion: row && row.posicion > 0 ? row.posicion : null,
        puntos: row && Number.isFinite(row.puntos) ? row.puntos : undefined,
      };
  };
  const results = [];
  for (let i = 0; i < accounts.length; i += 2) {
    results.push(...await Promise.allSettled(accounts.slice(i, i + 2).map(lookup)));
  }

  const out: Record<string, { posicion: number | null; puntos?: number }> = {};
  for (const r of results) {
    if (r.status === "fulfilled") {
      out[r.value.organizadorId] = {
        posicion: r.value.posicion,
        puntos: r.value.puntos,
      };
    }
  }
  return out;
}
