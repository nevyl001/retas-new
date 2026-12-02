/**
 * Lookup indistinguible de identidad oficial + correo.
 * Siempre ejecuta el mismo camino de consultas (sin early-return filtrado).
 */

const RIVIERA_ID_EXACT = /^RIV-[0-9]{8}$/;

function normalizeRivieraIdInput(input) {
  const trimmed = String(input ?? "").trim().toUpperCase();
  if (!trimmed || !RIVIERA_ID_EXACT.test(trimmed)) return null;
  return trimmed;
}

function normalizeEmailInput(raw) {
  return String(raw ?? "").trim().toLowerCase();
}

function isValidEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/**
 * @returns {{ ok: true, jugadorId: string, rivieraId: string, displayName: string, email: string }
 *   | { ok: false }}
 */
async function resolveOfficialIdentityMatch(admin, rivieraIdRaw, emailRaw) {
  const rivieraId = normalizeRivieraIdInput(rivieraIdRaw);
  const email = normalizeEmailInput(emailRaw);
  const emailOk = Boolean(email) && isValidEmailFormat(email);

  // Siempre consultar por Riviera ID (incluso si el formato es inválido → sentinela).
  const lookupId = rivieraId || "RIV-00000000";
  const { data: identityRows, error: identityError } = await admin
    .from("riviera_official_player_identity")
    .select("canonical_riviera_jugador_id, riviera_id")
    .eq("riviera_id", lookupId);

  const identities = !identityError && Array.isArray(identityRows) ? identityRows : [];
  const uniqueCanonical = Array.from(
    new Set(
      identities
        .map((r) => String(r.canonical_riviera_jugador_id || ""))
        .filter(Boolean)
    )
  );

  const canonicalId =
    uniqueCanonical.length === 1 ? uniqueCanonical[0] : null;

  // Siempre leer ficha canónica (o UUID sentinela).
  const playerIdQuery = canonicalId || "00000000-0000-4000-8000-000000000000";
  const { data: playerRow } = await admin
    .from("riviera_jugadores")
    .select("id, nombre, email")
    .eq("id", playerIdQuery)
    .maybeSingle();

  // Siempre consultar también por correo (mismo camino temporal).
  const emailLookup = emailOk ? email : "__invalid_email__@invalid.local";
  await admin
    .from("riviera_jugadores")
    .select("id")
    .eq("email", emailLookup)
    .limit(5);

  const storedEmail = normalizeEmailInput(playerRow?.email);
  const name = String(playerRow?.nombre || "").trim();

  const formatOk = Boolean(rivieraId) && emailOk;
  const identityOk = Boolean(canonicalId);
  const playerOk = Boolean(playerRow?.id) && playerRow.id === canonicalId;
  const emailExact = Boolean(storedEmail) && storedEmail === email;

  if (formatOk && identityOk && playerOk && emailExact) {
    return {
      ok: true,
      jugadorId: canonicalId,
      rivieraId,
      displayName: name || "Jugador",
      email: storedEmail,
    };
  }

  return { ok: false };
}

module.exports = {
  normalizeRivieraIdInput,
  normalizeEmailInput,
  isValidEmailFormat,
  resolveOfficialIdentityMatch,
};
