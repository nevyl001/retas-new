import { useEffect, useMemo, useState } from "react";
import { useClubExperience } from "../club-experience";
import { resolvePlayerPublicProfiles } from "../lib/rivieraJugadores/publicPlayerAvatars";
import {
  collectPairPlayerEntries,
  type TEPublicPairSide,
} from "../components/torneo-express/public/TEPublicPairIdentity";

export function usePublicTorneoPlayerProfiles(
  sides: readonly TEPublicPairSide[],
  extra: ReadonlyArray<{ id?: string | null; name?: string | null }> = []
): {
  photos: Record<string, string | null>;
  ratings: Record<string, number | null>;
} {
  const { organizadorId } = useClubExperience();
  const [lookups, setLookups] = useState<{
    photos: Record<string, string | null>;
    ratings: Record<string, number | null>;
  }>({ photos: {}, ratings: {} });

  const lookupKey = useMemo(
    () => JSON.stringify(collectPairPlayerEntries(sides, extra)),
    [extra, sides]
  );

  useEffect(() => {
    if (!organizadorId || lookupKey === "[]") {
      setLookups({ photos: {}, ratings: {} });
      return;
    }
    const entries = JSON.parse(lookupKey) as Array<{ id: string; name: string }>;
    let cancelled = false;
    void resolvePlayerPublicProfiles(organizadorId, entries, { publicOnly: true })
      .then((profiles) => {
        if (cancelled) return;
        const photos: Record<string, string | null> = {};
        const ratings: Record<string, number | null> = {};
        for (const entry of entries) {
          const profile = profiles[entry.id];
          photos[entry.id] = profile?.fotoUrl ?? null;
          ratings[entry.id] =
            profile?.rating != null && Number.isFinite(profile.rating)
              ? profile.rating
              : null;
        }
        setLookups({ photos, ratings });
      })
      .catch(() => {
        if (!cancelled) setLookups({ photos: {}, ratings: {} });
      });
    return () => {
      cancelled = true;
    };
  }, [organizadorId, lookupKey]);

  return lookups;
}
