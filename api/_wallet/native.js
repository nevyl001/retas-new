const { check, data, mac, origin } = require("./core");
const { admitted } = require("./pilot");
const { portrait } = require("./photo");
const { enabled } = require("./membership");
// Solo nombres de variables; nunca sus valores.
function configuration(provider) {
  const env = process.env;
  const missing = [];
  if (!enabled()) missing.push("RIVIERA_MEMBERSHIPS");
  if (env.WALLET_MODE !== "on") missing.push("WALLET_MODE");
  if (env.WALLET_SYNC_READY !== "true") missing.push("WALLET_SYNC_READY");
  if (!(env.WALLET_WORKER_SECRET?.length >= 32)) missing.push("WALLET_WORKER_SECRET");
  if (provider === "apple") {
    const a = require("./apple");
    if (env.WALLET_APPLE_ENABLED !== "true") missing.push("WALLET_APPLE_ENABLED");
    if (!a.configured() || !a.signerReady()) missing.push("APPLE_WALLET_CERTIFICATES");
    if (!a.assetsReady()) missing.push("APPLE_WALLET_ASSETS");
  } else if (provider === "google") {
    if (!/^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID || "")) missing.push("GOOGLE_WALLET_ISSUER_ID");
    if (!env.GOOGLE_WALLET_ACCOUNT_BASE64) missing.push("GOOGLE_WALLET_ACCOUNT_BASE64");
    if (env.GOOGLE_WALLET_PUBLISHED !== "true") missing.push("GOOGLE_WALLET_PUBLISHED");
  } else missing.push("provider");
  return { status: missing.length ? "not_configured" : "ready", missing };
}
function ready(provider) {
  return configuration(provider).status === "ready";
}
function available() {
  return { apple: ready("apple"), google: ready("google") };
}
function blackActive(state, now = Date.now()) {
  if (state?.plan !== "BLACK") return false;
  const end =
    state.gift && !state.giftEnd
      ? null
      : [state.paidEnd, state.giftEnd]
          .filter(Boolean)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return !end || Date.parse(end) > now;
}
// Fuente única de elegibilidad para pases nativos: BLACK vigente autorizado,
// credencial activa y no revocada, y sesión ligada al mismo Riviera ID.
function canIssueNativeWallet({ state, credential, rid } = {}) {
  if (
    !credential ||
    credential.revoked_at ||
    !credential.activated_at ||
    !credential.selected_at ||
    (rid && credential.riviera_id && credential.riviera_id !== rid) ||
    !state?.selected
  )
    return { ok: false, reason: "inactive" };
  if (!blackActive(state)) return { ok: false, reason: "black_required" };
  return { ok: true, reason: null };
}
const NONE = Object.freeze({ apple: false, google: false });
// Estado único del CTA de Wallet tras confirmar datos y titularidad (wallet_otp
// fija activated_at y selected_at en la misma transacción que la sesión).
function walletAccess({ state, credential, rid } = {}) {
  if (
    !credential?.activated_at ||
    credential.revoked_at ||
    (rid && credential.riviera_id && credential.riviera_id !== rid)
  )
    return { status: "inactive", providers: NONE };
  if (!credential.selected_at || !state?.selected)
    return { status: "pending_confirmation", providers: NONE };
  const providers = available();
  if (!providers.apple && !providers.google)
    return { status: "not_configured", providers: NONE };
  const gate = canIssueNativeWallet({ state, credential, rid });
  if (!gate.ok) return { status: gate.reason, providers: NONE };
  return { status: "ready", providers };
}
// wallet_compact solo devuelve credenciales activas, seleccionadas y no revocadas.
const COMPACT_CREDENTIAL = { activated_at: true, selected_at: true, revoked_at: null };
async function compact(db, id, provider) {
  const row = await data(db.rpc("wallet_compact", { p_id: id }));
  if (!row) return null;
  const { state, card } = row;
  // Sin BLACK vigente el pase nativo se desactiva; la tarjeta web no cambia.
  if (
    provider &&
    !(
      admitted(card.rid) &&
      canIssueNativeWallet({ state, credential: COMPACT_CREDENTIAL }).ok
    )
  )
    return null;
  check(
    admitted(card.rid) &&
      state.selected &&
      ["ID", "BLACK"].includes(state.plan),
    403,
    "inactive",
  );
  const black = state.plan === "BLACK";
  const photo = !provider
    ? require("./photo").avatarUrl(card.photo)
    : provider !== "google" ||
        process.env.GOOGLE_WALLET_PRIVATE_PHOTOS === "true"
      ? await portrait(card.photo)
      : null;
  const ranking = black ? card.rank : card.registration?.position;
  const view = {
    name: card.name,
    rid: card.rid,
    registration: card.registration,
    ranking: ranking ? "#" + ranking : "Sin ranking",
    photo,
    category: card.category,
    level: card.level,
    branch:
      card.gender === "F" ? "Femenil" : card.gender === "M" ? "Varonil" : null,
    url: origin() + "/ranking/jugador/" + card.rid,
  };
  if (!provider) return { state, card: view };
  let sports;
  if (black && provider === "google") {
    const full = await require("./core").profile(db, id, false, true);
    check(full && full.rid === card.rid, 409, "superseded");
    sports = {
      category: full.category,
      level: full.level,
      points: full.points,
      stats: full.stats,
      clubs: full.clubs
        .filter((club) => club.position != null)
        .slice(0, 6)
        .map(({ name, position }) => ({ name, position })),
    };
  }
  const end =
    state.gift && !state.giftEnd
      ? null
      : [state.paidEnd, state.giftEnd]
          .filter(Boolean)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return {
    name: view.name,
    rid: view.rid,
    photo,
    plan: black ? "BLACK" : "ESSENTIAL",
    visits: state.remaining,
    used: state.used,
    quota: state.quota,
    ...(sports ? { sports } : {}),
    ranking: view.ranking,
    category: black
      ? "Nacional"
      : card.registration?.name || "Club de registro",
    validity:
      black && end
        ? new Date(end).toLocaleDateString("es-MX", {
            timeZone: "America/Mexico_City",
          })
        : null,
    profileUrl: view.url,
    url: origin() + "/mi-riviera-card/" + card.rid + "#check-in",
    qr: "RON1." + mac("native-id", provider + ":" + id),
  };
}
module.exports = {
  ready,
  available,
  configuration,
  canIssueNativeWallet,
  walletAccess,
  blackActive,
  compact,
};
