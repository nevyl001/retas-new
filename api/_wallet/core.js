const { admitted } = require("./pilot");
const crypto = require("node:crypto");
const {
  short_name: brand,
  theme_color: theme,
} = require("../../public/manifest.json");
const { portrait } = require("./photo");
// Neutralizar el matiz de la marca madre para los pases institucionales.
const gray = Math.round(
  theme
    .slice(1)
    .match(/../g)
    .reduce((n, c) => n + parseInt(c, 16), 0) / 3,
);
const color = "#" + gray.toString(16).padStart(2, "0").repeat(3);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const rid = /^RIV-[0-9]{8}$/;

class WalletError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
function check(ok, status = 400, code = "invalid_request") {
  if (!ok) throw new WalletError(status, code);
}
function duplicate(result) {
  const error = new WalletError(409, "duplicate");
  error.retry = {};
  for (const key of ["nextAt", "serverAt", "zone", "scope"])
    if (typeof result?.[key] === "string") error.retry[key] = result[key];
  return error;
}
function origin() {
  const url = process.env.WALLET_ORIGIN;
  check(
    url && new URL(url).origin === url && url.startsWith("https://"),
    503,
    "configuration",
  );
  return url;
}
const random = () => crypto.randomBytes(24).toString("base64url");
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
function key() {
  const secret = Buffer.from(process.env.WALLET_SECRET_BASE64 || "", "base64");
  check(secret.length === 32, 503, "configuration");
  return secret;
}
function mac(scope, value) {
  return crypto
    .createHmac("sha256", key())
    .update(scope + ":" + value)
    .digest("base64url");
}
function equal(a, b) {
  return (
    !!a &&
    !!b &&
    crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)))
  );
}
function encrypt(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
    "base64",
  );
}
function decrypt(encoded) {
  const b = Buffer.from(encoded, "base64");
  const cipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key(),
    b.subarray(0, 12),
  );
  cipher.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([
    cipher.update(b.subarray(28)),
    cipher.final(),
  ]).toString("utf8");
}
function qr(id) {
  return "RO1." + id + "." + mac("verify", id);
}
function verifyQr(value) {
  check(typeof value === "string", 403, "invalid_qr");
  const prefix = origin() + "/wallet/verify.html#";
  if (value.startsWith(prefix)) value = value.slice(prefix.length);
  const id = String(value).split(".")[1];
  check(uuid.test(id) && equal(qr(id), value), 403, "invalid_qr");
  return id;
}
async function data(query) {
  const { data: result, error } = await query;
  check(!error, 503, "database");
  return result;
}
async function profile(db, id, withPhoto = false, includeLevel = withPhoto) {
  const row = await data(
    db.rpc(includeLevel ? "wallet_network_profile" : "wallet_profile", {
      p_id: id,
    }),
  );
  if (!row || !admitted(row.rid)) return null;
  if (Array.isArray(row.activity) && row.activity.length) {
    try {
      const { computePublicProfileStats } = require("./stats.cjs");
      const summary = computePublicProfileStats(row.activity);
      row.wins = summary.partidosGanados;
      row.losses = summary.partidosPerdidos;
      row.draws = summary.partidosEmpatados;
      row.formats = {
        events: summary.eventosJugados,
        retas: summary.retasClasicas,
        tournaments: summary.torneosExpress,
        americans: summary.americanos,
        leagues: summary.ligas,
        titles: row.activity.filter(
          (p) =>
            p.tipo_evento === "torneo_express" &&
            (p.metadata?.placement === "campeon" ||
              p.metadata?.campeon_torneo === true),
        ).length,
      };
    } catch {
      console.warn("wallet_stats_unavailable");
    }
  }
  const gender = row.gender?.trim().toUpperCase();
  const group = ["F", "FEMENIL", "FEMENINO"].includes(gender)
    ? "Femenil"
    : ["M", "VARONIL", "MASCULINO"].includes(gender)
      ? "Varonil"
      : null;
  return {
    name: row.name,
    rid: row.rid,
    category:
      row.category === "open"
        ? "Open"
        : (row.category || "Sin categoría").replace(/_/g, " "),
    ranking: row.rank ? "#" + row.rank : "Sin clasificación nacional",
    visits: row.visits ?? 0,
    formats: row.formats,
    confidence: row.confidence,
    pointsUpdated: row.pointsUpdated,
    points: row.points ?? null,
    country: row.country || null,
    clubs: row.clubs || [],
    stats:
      row.wins != null && row.losses != null
        ? {
            matches: row.wins + row.losses + (row.draws ?? 0),
            wins: row.wins,
            losses: row.losses,
            rate:
              row.wins + row.losses
                ? Math.round((100 * row.wins) / (row.wins + row.losses))
                : null,
          }
        : null,
    branch: group,
    level: row.level ? row.level[0].toUpperCase() + row.level.slice(1) : null,
    photo: withPhoto ? await portrait(row.photo) : null,
    color,
    url: origin() + "/ranking/jugador/" + row.rid,
    qr: origin() + "/wallet/verify.html#" + qr(id),
  };
}
module.exports = {
  brand,
  color,
  uuid,
  rid,
  WalletError,
  check,
  duplicate,
  origin,
  random,
  hash,
  mac,
  equal,
  encrypt,
  decrypt,
  verifyQr,
  data,
  profile,
};
