const { check, data, mac, hash, random, equal, uuid, rid } = require("./core");
const { admitted } = require("./pilot");
const enabled = () => process.env.RIVIERA_MEMBERSHIPS === "true";
const payments = () =>
  (require("./pilot").publicCard() || !require("./pilot").productionPilot()) &&
  process.env.RIVIERA_PAYMENTS === "true" &&
  process.env.RIVIERA_CLIP_VERIFIED === "true";
const legacy = () =>
  !enabled() && process.env.WALLET_LEGACY_PROVIDERS === "true";

function token(id, session, now = Date.now()) {
  const deadline = now + 90000;
  const body = ["RO2", id, deadline, random()].join(".");
  return { qr: body + "." + mac("visit-qr", body + ":" + session), deadline };
}
async function readToken(db, qr) {
  check(typeof qr === "string" && qr.length < 240, 403, "invalid_qr");
  const [version, id, end, nonce] = qr.split(".");
  const deadline = Number(end);
  check(
    version === "RO2" &&
      uuid.test(id) &&
      Number.isSafeInteger(deadline) &&
      deadline > Date.now() &&
      deadline <= Date.now() + 90000 &&
      /^[\w-]{32}$/.test(nonce),
    403,
    "invalid_qr",
  );
  const c = await data(
    db
      .from("wallet_credentials")
      .select("session_hash,riviera_id")
      .eq("id", id)
      .is("revoked_at", null)
      .gt("session_until", new Date().toISOString())
      .maybeSingle(),
  );
  const binding = c?.session_hash;
  const body = ["RO2", id, deadline, nonce].join(".");
  check(
    binding &&
      admitted(c.riviera_id) &&
      equal(qr, body + "." + mac("visit-qr", body + ":" + binding)),
    403,
    "invalid_qr",
  );
  return { credential: id, deadline, binding, digest: hash(qr) };
}
async function commercial(db, actor, body) {
  const { operation, input = {} } = body;
  check(enabled() && process.env.RIVIERA_MASTER === "true", 403);
  if (operation === "segment") {
    const rids = input.rids;
    check(
      Array.isArray(rids) &&
        rids.length <= 1000 &&
        rids.every((x) => typeof x === "string" && rid.test(x)),
    );
    if (!rids.length) return { members: {} };
    const members = await data(
      db.rpc("membership_segment", {
        p_actor: actor,
        p_rids: [...new Set(rids)],
      }),
    );
    return { members: members || {} };
  }
  check(
    [
      "dashboard",
      "timeline","origin","downgrade",
      "gift",
      "remove",
      "limits",
      "confirm",
      "reject",
    ].includes(operation),
  );
  if (require("./pilot").productionPilot())
    check(
      operation !== "limits" && (operation !== "confirm" || payments()),
      403,
    );
  if (operation === "reject") check(payments() && uuid.test(input.order), 403);
  if (operation === "confirm")
    check(payments() && input.verified === true && Number.isSafeInteger(input.mxn), 403);
  if (!["dashboard", "limits"].includes(operation))
    check(rid.test(input.rid) && admitted(input.rid), 403);
  if (!["dashboard", "timeline"].includes(operation))
    check(uuid.test(input.request));
  const { data: result, error } = await db.rpc("membership_admin", {
    p_actor: actor,
    p_op: operation,
    p_input: input,
  });
  check(!error, error?.code === "23505" ? 409 : 400, "membership");
  return { ...result, payments: payments() };
}
async function member(db, session, rivieraId, op) {
  check(["select", "view"].includes(op));

  const state = await data(
    db.rpc("membership_player", {
      p_session: session,
      p_rid: rivieraId,
      p_op: op,
    }),
  );
  check(state, 403, "inactive");
  const notifications = process.env.RIVIERA_NOTICES === "true";
  return {
    ...state,
    notifications,
    notices: notifications ? state.notices : [],
    payments: payments(),
  };
}
module.exports = {
  enabled,
  payments,
  legacy,
  commercial,
  member,
  token,
  readToken,
};
