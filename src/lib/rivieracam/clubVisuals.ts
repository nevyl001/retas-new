/**
 * Identidad visual de clubes Riviera Cam (logo / foto oficial).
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

/** Completa logo/foto/conteos a partir del catálogo + branding del organizador. */
export function enrichRivieraCamClub(club: RivieraCamClub): RivieraCamClub {
  const courtPhoto = firstCourtPhoto(club);
  let logoUrl = club.logoUrl ?? null;
  let photoUrl = club.photoUrl ?? courtPhoto;

  const binding = findOrganizerClubBinding(club.id);
  if (binding?.brandingKey) {
    try {
      const manifest = getManifestByKey(binding.brandingKey);
      if (!logoUrl) {
        logoUrl =
          manifest.logos.dark ??
          manifest.logos.light ??
          manifest.logos.square ??
          null;
      }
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
