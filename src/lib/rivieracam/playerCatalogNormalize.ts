import type { RivieraCamCamera, RivieraCamClub, RivieraCamCourt } from "./types";

/**
 * Normaliza el payload del catálogo jugador.
 * Cada cancha queda anclada a su club por id; cámaras son opcionales.
 */
export function normalizePlayerCatalogClubs(raw: unknown): RivieraCamClub[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((club) => {
    const c = club as Record<string, unknown>;
    const clubId = String(c.id || "");
    const courtsRaw = Array.isArray(c.courts) ? c.courts : [];
    const courts: RivieraCamCourt[] = courtsRaw.map((court) => {
      const ct = court as Record<string, unknown>;
      const cams = Array.isArray(ct.cameras) ? ct.cameras : [];
      const cameras: RivieraCamCamera[] = cams.map((cam) => {
        const cm = cam as Record<string, unknown>;
        return {
          id: String(cm.id),
          assignmentId: String(cm.assignmentId),
          name: String(cm.name || "Cámara"),
          angleLabel: (cm.angleLabel as string) || null,
          isPrimary: Boolean(cm.isPrimary),
          offersLive: Boolean(cm.offersLive),
          offersDvr: Boolean(cm.offersDvr),
        };
      });
      return {
        id: String(ct.id),
        name: String(ct.name || "Cancha"),
        photoUrl: (ct.photoUrl as string) || null,
        cameras,
      };
    });
    const cameraCount = courts.reduce(
      (sum, court) => sum + (court.cameras?.length || 0),
      0
    );
    return {
      id: clubId,
      name: String(c.name || "Club"),
      timeZone: String(c.timeZone || "America/Mexico_City"),
      logoUrl: (c.logoUrl as string) || null,
      photoUrl: (c.photoUrl as string) || null,
      courtCount:
        typeof c.courtCount === "number" ? c.courtCount : courts.length,
      cameraCount:
        typeof c.cameraCount === "number" ? c.cameraCount : cameraCount,
      courts,
    };
  });
}

/** Dos «Cancha 1» de clubes distintos deben resolverse por id, no por nombre. */
export function findCourtInClub(
  clubs: readonly RivieraCamClub[],
  clubId: string,
  courtId: string
): RivieraCamCourt | null {
  const club = clubs.find((c) => c.id === clubId);
  if (!club) return null;
  return club.courts.find((c) => c.id === courtId) || null;
}

export function formatCourtCount(count: number): string {
  return count === 1 ? "1 cancha" : `${count} canchas`;
}

export function formatClubCourtCount(club: RivieraCamClub): string {
  const courts = club.courtCount ?? club.courts.length;
  return formatCourtCount(courts);
}
