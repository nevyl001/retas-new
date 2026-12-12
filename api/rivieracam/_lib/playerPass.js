/**
 * Loader de perfil Riviera ID y comunidad activa para el Home de Riviera Cam.
 * Falla de manera segura: si alguna consulta falla, devuelve fallback mínimo sin bloquear login/sesión.
 */

function cleanText(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

function cleanHttpOrPathUrl(raw) {
  const s = cleanText(raw);
  if (!s) return null;
  if (s.startsWith("/")) return s;
  if (/^https:\/\//i.test(s) || /^http:\/\//i.test(s)) return s;
  return null;
}

function buildHandleFromName(fullName) {
  const clean = cleanText(fullName) || "Jugador";
  const firstToken = clean.split(/\s+/)[0] || "Jugador";
  return firstToken.startsWith("@") ? firstToken : `@${firstToken}`;
}

async function safePromise(fn, fallback) {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

async function loadRivieraCamHomeMemberPass(
  admin,
  jugadorId,
  { rivieraIdHint = null, displayNameHint = null } = {}
) {
  const fallbackName = cleanText(displayNameHint) || "Jugador";
  const fallbackPass = {
    jugadorId: jugadorId ? String(jugadorId) : null,
    rivieraId: cleanText(rivieraIdHint),
    fullName: fallbackName,
    handle: buildHandleFromName(fallbackName),
    photoUrl: null,
    category: null,
    clubName: null,
    rating: null,
    clipsCount: 0,
    matchesCount: 0,
  };

  if (!admin || typeof admin.from !== "function" || !jugadorId) {
    return { playerPass: fallbackPass, communityPlayers: [] };
  }

  const normalizedId = String(jugadorId);

  const [playerRes, identityRes, statsRes, clipsRes, communityRes] =
    await Promise.all([
      safePromise(
        () =>
          admin
            .from("riviera_jugadores")
            .select(
              "id, nombre, foto_url, categoria, club, organizador_id, rating, rating_partidos"
            )
            .eq("id", normalizedId)
            .maybeSingle(),
        { data: null }
      ),
      cleanText(rivieraIdHint)
        ? Promise.resolve({ data: { riviera_id: cleanText(rivieraIdHint) } })
        : safePromise(
            () =>
              admin
                .from("riviera_official_player_identity")
                .select("riviera_id")
                .eq("canonical_riviera_jugador_id", normalizedId)
                .limit(1)
                .maybeSingle(),
            { data: null }
          ),
      safePromise(
        () =>
          admin
            .from("jugador_stats")
            .select("total_partidos")
            .eq("jugador_id", normalizedId)
            .maybeSingle(),
        { data: null }
      ),
      safePromise(
        () =>
          admin
            .from("rivieracam_assignment_audit")
            .select("id", { count: "exact", head: true })
            .eq("action", "player_clip_requested")
            .contains("meta", { jugadorId: normalizedId }),
        { count: 0 }
      ),
      safePromise(
        () =>
          admin
            .from("riviera_jugadores")
            .select("id, nombre, foto_url, rating_partidos")
            .eq("estado", "activo")
            .not("foto_url", "is", null)
            .neq("foto_url", "")
            .order("rating_partidos", { ascending: false, nullsFirst: false })
            .limit(14),
        { data: [] }
      ),
    ]);

  const playerRow = playerRes?.data || null;
  let clubName = cleanText(playerRow?.club);
  if (!clubName && playerRow?.organizador_id) {
    const orgRes = await safePromise(
      () =>
        admin
          .from("users")
          .select("name")
          .eq("id", playerRow.organizador_id)
          .maybeSingle(),
      { data: null }
    );
    clubName = cleanText(orgRes?.data?.name);
  }

  const fullName = cleanText(playerRow?.nombre) || fallbackName;
  const ratingRaw = Number(playerRow?.rating);
  const matchesFromStats = Number(statsRes?.data?.total_partidos ?? 0);
  const matchesFromProfile = Number(playerRow?.rating_partidos ?? 0);
  const matchesCount = Math.max(
    0,
    Number.isFinite(matchesFromStats) ? Math.round(matchesFromStats) : 0,
    Number.isFinite(matchesFromProfile) ? Math.round(matchesFromProfile) : 0
  );
  const clipsCount = Math.max(0, Number(clipsRes?.count ?? 0) || 0);

  const playerPass = {
    jugadorId: normalizedId,
    rivieraId: cleanText(identityRes?.data?.riviera_id) || cleanText(rivieraIdHint),
    fullName,
    handle: buildHandleFromName(fullName),
    photoUrl: cleanHttpOrPathUrl(playerRow?.foto_url),
    category: cleanText(playerRow?.categoria),
    clubName,
    rating: Number.isFinite(ratingRaw) && ratingRaw > 0 ? ratingRaw : null,
    clipsCount,
    matchesCount,
  };

  const communityRows = Array.isArray(communityRes?.data)
    ? communityRes.data
    : [];
  const seenUrls = new Set();
  const communityPlayers = [];
  for (const row of communityRows) {
    const photoUrl = cleanHttpOrPathUrl(row?.foto_url);
    const id = row?.id ? String(row.id) : "";
    const name = cleanText(row?.nombre) || "Jugador";
    if (!photoUrl || !id || seenUrls.has(photoUrl)) continue;
    seenUrls.add(photoUrl);
    communityPlayers.push({ id, name, photoUrl });
    if (communityPlayers.length >= 5) break;
  }

  return { playerPass, communityPlayers };
}

module.exports = {
  loadRivieraCamHomeMemberPass,
  buildHandleFromName,
};
