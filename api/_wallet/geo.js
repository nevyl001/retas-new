const { randomUUID } = require("node:crypto");
const { check, uuid, mac, equal, data } = require("./core");
function valid(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180
  );
}
function venue({ club, venue: v }) {
  check(
    uuid.test(club) &&
      v &&
      typeof v.name === "string" &&
      v.name.trim() &&
      v.name.length <= 100 &&
      typeof v.address === "string" &&
      v.address.length <= 240,
  );
  const { lat, lng, radius, gps, qr } = v;
  check(
    typeof gps === "boolean" &&
      typeof qr === "boolean" &&
      Number.isInteger(radius) &&
      radius >= 10 &&
      radius <= 1000,
  );
  check(
    (valid(lat, lng) && (lat !== 0 || lng !== 0)) ||
      (!gps && lat === null && lng === null),
  );
  return {
    club,
    name: v.name.trim(),
    address: v.address.trim(),
    lat,
    lng,
    radius,
    gps,
    qr,
  };
}
async function locate(db, session, body) {
  const { rivieraId, operation, fix, club, visit, proof } = body;
  check(process.env.WALLET_NETWORK_ENABLED === "true", 403, "disabled");
  const confirm = operation === "checkin";
  check((confirm || operation === "nearby") && fix);
  const { lat, lng, accuracy, at } = fix;
  check(
    valid(lat, lng) &&
      Number.isFinite(accuracy) &&
      accuracy > 0 &&
      accuracy <= 50 &&
      Number.isSafeInteger(at) &&
      Date.now() - at <= 30000 &&
      at <= Date.now() + 3000,
    400,
    "location",
  );
  const id = confirm ? visit : randomUUID();
  const sign = (target) =>
    mac(
      "geo",
      JSON.stringify([session, rivieraId, target, id, lat, lng, accuracy, at]),
    );
  if (confirm)
    check(
      uuid.test(club) &&
        uuid.test(id) &&
        typeof proof === "string" &&
        equal(proof, sign(club)),
      403,
      "location",
    );
  const result = await data(
    db.rpc("wallet_geo", {
      p_session: session,
      p_rid: rivieraId,
      p_fix: { lat, lng, accuracy, at },
      p_club: confirm ? club : null,
      p_visit: confirm ? id : null,
    }),
  );
  check(
    result && !result.error,
    result?.error === "duplicate" ? 409 : 403,
    result?.error || "inactive",
  );
  if (confirm) return result;
  return {
    ...result,
    visit: id,
    clubs: result.clubs.map((c) => ({ ...c, proof: sign(c.id) })),
  };
}
module.exports = { locate, venue };
