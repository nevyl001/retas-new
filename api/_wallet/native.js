const { check, data, mac, origin } = require("./core");
const { admitted } = require("./pilot");
const { portrait } = require("./photo");
const { enabled } = require("./membership");
function ready(provider) {
  const env = process.env;
  if (
    !enabled() ||
    env.WALLET_MODE !== "on" ||
    env.WALLET_SYNC_READY !== "true" ||
    !(env.WALLET_WORKER_SECRET?.length >= 32)
  )
    return false;
  if (provider === "apple") {
    const a = require("./apple");
    return (
      env.WALLET_APPLE_ENABLED === "true" &&
      a.configured() &&
      a.assetsReady() &&
      a.signerReady()
    );
  }
  return (
    provider === "google" &&
    env.GOOGLE_WALLET_PUBLISHED === "true" &&
    require("./google").configured()
  );
}
function available() {
  return { apple: ready("apple"), google: ready("google") };
}
async function compact(db, id, provider) {
  const row = await data(db.rpc("wallet_compact", { p_id: id }));
  if (!row) return null;
  const { state, card } = row;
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
    url: origin() + "/mi-riviera-card/" + card.rid,
    qr: "RON1." + mac("native-id", provider + ":" + id),
  };
}
module.exports = { ready, available, compact };
