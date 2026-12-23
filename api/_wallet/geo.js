const { randomUUID } = require("node:crypto");
const { check, uuid, mac, equal, data, WalletError, duplicate } = require("./core");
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
  const { max_accuracy, min_minutes } = v;
  check(
    max_accuracy === undefined ||
      (Number.isInteger(max_accuracy) &&
        max_accuracy >= 1 &&
        max_accuracy <= 100 &&
        (max_accuracy <= 50 || max_accuracy <= radius)),
  );
  check(
    min_minutes == null ||
      (Number.isInteger(min_minutes) &&
        min_minutes >= 1 &&
        min_minutes <= 525600),
  );
  const { time_zone } = v;
  check(
    time_zone === undefined ||
      (typeof time_zone === "string" &&
        /^[A-Za-z_]+(\/[A-Za-z_-]+){1,2}$/.test(time_zone) &&
        time_zone.length <= 64),
  );
  return {
    max_accuracy,
    min_minutes,
    ...(time_zone === undefined ? {} : { time_zone }),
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
      accuracy <= 100 &&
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
  const args = {
    p_session: session,
    p_rid: rivieraId,
    p_fix: { lat, lng, accuracy, at },
  };
  const nearby = !confirm && (await db.rpc("wallet_geo_nearby", args));
  // Allow rolling deployment against the previous schema.
  const result =
    nearby && nearby.error?.code !== "PGRST202"
      ? await data(nearby)
      : await data(
          db.rpc("wallet_geo", {
            ...args,
            p_club: confirm ? club : null,
            p_visit: confirm ? id : null,
          }),
        );
  if (!confirm && result?.error === "outside" && "nearest" in result) {
    const error = new WalletError(403, "outside");
    const n = result.nearest;
    error.nearest = n
      ? {
          name: n.name,
          radius: n.radius,
          distance: n.distance,
          reason: n.reason,
        }
      : null;
    throw error;
  }
  if (result?.error === "duplicate") throw duplicate(result);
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
