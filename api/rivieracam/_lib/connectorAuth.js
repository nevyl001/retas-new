const crypto = require("crypto");
const { buildClipDedupeKey } = require("./clipPolicy");

function hashConnectorToken(token) {
  return crypto
    .createHash("sha256")
    .update(`rcam_conn|${String(token || "")}`, "utf8")
    .digest("hex");
}

function bearerToken(req) {
  const h = String(req.headers.authorization || "");
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m ? m[1].trim() : "";
}

/**
 * Resuelve el conector activo a partir del Bearer token.
 * Retorna { connector } o null.
 */
async function loadConnectorFromRequest(admin, req, op) {
  const token = bearerToken(req);
  if (!token || token.length < 16) return null;
  const tokenHash = hashConnectorToken(token);
  const { data, error } = await admin
    .from("rivieracam_connectors")
    .select(op === "jobs"
      ? "id,club_id,capabilities:meta->capabilities,fast_poll_until:meta->fastPollUntil"
      : "id,club_id")
    .eq("token_hash", tokenHash)
    .is("revoked_at", null)
    .maybeSingle();
  if (error || !data) return null;
  return {
    id: data.id,
    clubId: data.club_id,
    meta: { capabilities: data.capabilities, fastPollUntil: data.fast_poll_until },
  };
}

function parseSourceRef(sourceRef) {
  const raw = String(sourceRef || "");
  const out = { connectorId: null, alias: null, channel: 0 };
  for (const part of raw.split("|")) {
    const [k, ...rest] = part.split(":");
    const v = rest.join(":");
    if (k === "connector") out.connectorId = v;
    if (k === "alias") out.alias = v;
    if (k === "ch") out.channel = Number(v) || 0;
  }
  return out;
}

function buildSourceRef({ connectorId, alias, channel }) {
  return `connector:${connectorId}|alias:${alias}|ch:${Number(channel) || 0}`;
}

/** dedupe_key estable versionado assignment|startISO|endISO|pv2[|wm2] */
function clipDedupeKey(assignmentId, startAt, endAt, origin = "history_mark") {
  return buildClipDedupeKey(assignmentId, startAt, endAt, origin);
}

/**
 * Convierte instante UTC + TZ a civil local sin offset (para reolink-cli).
 */
function utcToDeviceLocal(isoUtc, timeZone) {
  const d = new Date(isoUtc);
  if (!Number.isFinite(d.getTime())) return null;
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone || "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(d).map((p) => [p.type, p.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

function civilLocalToUtcGuess(localIso, timeZone) {
  // Approximation: interpret local wall time in TZ via iterative offset.
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(
    String(localIso || "").trim()
  );
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const s = Number(m[6]);
  let guess = Date.UTC(y, mo - 1, d, h, mi, s);
  for (let i = 0; i < 3; i++) {
    const asLocal = utcToDeviceLocal(new Date(guess).toISOString(), timeZone);
    if (!asLocal) return null;
    const want = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
    const got = Date.parse(asLocal.replace("T", " ") + "Z");
    const target = Date.parse(want.replace("T", " ") + "Z");
    if (!Number.isFinite(got) || !Number.isFinite(target)) break;
    guess += target - got;
  }
  return new Date(guess).toISOString();
}

module.exports = {
  hashConnectorToken,
  bearerToken,
  loadConnectorFromRequest,
  parseSourceRef,
  buildSourceRef,
  clipDedupeKey,
  utcToDeviceLocal,
  civilLocalToUtcGuess,
};
