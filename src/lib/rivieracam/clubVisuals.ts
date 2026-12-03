/**
 * Identidad visual de clubes Riviera Cam (logo / foto oficial).
 * Prioridad de logo: Riviera Cam configurado → logo oficial del branding → null (inicial en UI).
 * Reutiliza bindings y manifiestos de club-experience sin tocar branding runtime.
 */
import {
  findOrganizerClubBinding,
  getManifestByKey,
} from "../../club-experience";
import type { RivieraCamClub } from "./types";

function firstCourtPhoto(club: RivieraCamClub): string | null {
  for (const court of club.courts) {
    if (court.photoUrl && court.photoUrl.trim()) return court.photoUrl.trim();
  }
  return null;
}

function countCameras(club: RivieraCamClub): number {
  return club.courts.reduce(
    (sum, court) => sum + (court.cameras?.length || 0),
    0
  );
}

/** Logo oficial del manifiesto de club-experience para el organizador. */
export function resolveOfficialClubLogoUrl(clubId: string): string | null {
  const binding = findOrganizerClubBinding(clubId);
  if (!binding?.brandingKey) return null;
  try {
    const manifest = getManifestByKey(binding.brandingKey);
    return (
      manifest.logos.dark ??
      manifest.logos.light ??
      manifest.logos.square ??
      null
    );
  } catch {
    return null;
  }
}

/**
 * Prioridad: logo Riviera Cam (API) → logo oficial → null.
 * El valor de `configuredLogoUrl` debe venir asociado al club_id estable.
 */
export function resolveRivieraCamDisplayLogoUrl(input: {
  clubId: string;
  configuredLogoUrl?: string | null;
}): string | null {
  const configured = input.configuredLogoUrl?.trim() || null;
  if (configured) return configured;
  return resolveOfficialClubLogoUrl(input.clubId);
}

/** Completa logo/foto/conteos a partir del catálogo + branding del organizador. */
export function enrichRivieraCamClub(club: RivieraCamClub): RivieraCamClub {
  const courtPhoto = firstCourtPhoto(club);
  const configuredLogo = club.logoUrl?.trim() || null;
  const logoUrl = resolveRivieraCamDisplayLogoUrl({
    clubId: club.id,
    configuredLogoUrl: configuredLogo,
  });
  let photoUrl = club.photoUrl ?? courtPhoto;

  const binding = findOrganizerClubBinding(club.id);
  if (binding?.brandingKey) {
    try {
      const manifest = getManifestByKey(binding.brandingKey);
      if (!photoUrl) {
        photoUrl =
          manifest.images.hero ??
          manifest.images.heroBackground ??
          manifest.images.loginBackground ??
          null;
      }
    } catch {
      /* manifiesto desconocido — conservar lo que venga del API */
    }
  }

  return {
    ...club,
    logoUrl,
    photoUrl,
    courtCount: club.courtCount ?? club.courts.length,
    cameraCount: club.cameraCount ?? countCameras(club),
  };
}

export function enrichRivieraCamClubs(
  clubs: RivieraCamClub[]
): RivieraCamClub[] {
  return clubs.map(enrichRivieraCamClub);
}
