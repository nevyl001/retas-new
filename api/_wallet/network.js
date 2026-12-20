const { randomUUID } = require("node:crypto");
const {
  check,

  uuid,
  data,
  rid,
  profile,
  mac,
  equal,
  hash,
} = require("./core");
const { authorizeAdmin } = require("./service");
const { limit } = require("./http");
const membership = require("./membership");

function filter(raw = {}) {
  const { start, end, player, offset = 0 } = raw;
  check(
    [start, end].every((d) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
      (!player || rid.test(player)) &&
      Number.isSafeInteger(offset) &&
      offset >= 0,
  );
  return {
    start: start || null,
    end: end || null,
    player: player || null,
    offset,
  };
}
async function history(db, actor, scope, session, options) {
  const result = await data(
    db.rpc("wallet_activity", {
      p_actor: actor,
      p_scope: scope,
      p_session: session,
      p_filter: options,
    }),
  );
  check(result, 403, "forbidden");
  return result;
}
async function network(db, req, res) {
  const {
    operation: op,
    method,
    qr,
    visit,
    confirmed,
    expires,
    proof,
    reason,
    minutes,
    club,
    enabled,
  } = req.body;
  const master = ["overview", "venue", "grant", "settings", "all"].includes(op);
  let actor;
  if (master) {
    actor = await authorizeAdmin(db, req);
    check(process.env.RIVIERA_MASTER === "true", 403);
  } else {
    check(["scan", "confirm", "void", "club", "insights"].includes(op));
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    check(token, 401);
    const {
      data: { user },
    } = await db.auth.getUser(token);
    check(user?.id, 403, "forbidden");
    actor = user.id;
  }
  await limit(db, req, "network:" + actor, 45);
  check(
    process.env.WALLET_NETWORK_ENABLED === "true" ||
      op === "overview" ||
      op === "all" ||
      (op === "settings" && enabled === false),
    403,
    "disabled",
  );
  const rpc = async (operation, input = {}) => {
    const result = await data(
      db.rpc("wallet_network", {
        p_actor: actor,
        p_op: operation,
        p_input: input,
      }),
    );
    if (result?.error)
      check(
        false,
        ["duplicate", "conflict"].includes(result.error) ? 409 : 403,
        result.error,
      );
    return result;
  };
  if (op === "all" || op === "insights")
    return res.json(
      await history(db, actor, master ? "master" : "club", null, {
        ...filter(req.body.filter),
        club: master && uuid.test(club) ? club : null,
      }),
    );
  if (master) {
    if (op === "grant") check(uuid.test(club) && typeof enabled === "boolean");
    if (op === "settings")
      check(
        typeof enabled === "boolean" &&
          (!enabled ||
            (Number.isInteger(minutes) && minutes > 0 && minutes <= 525600)),
      );
    const result = await rpc(
      op,
      op === "venue"
        ? require("./geo").venue(req.body)
        : {
            club,
            enabled,
            minutes: enabled ? minutes : null,
          },
    );
    return res.json({
      ...result,
      allowed: process.env.WALLET_NETWORK_ENABLED === "true",
    });
  }
  if (op === "club") return res.json(await rpc(op));
  if (op === "void") {
    check(
      uuid.test(visit) &&
        typeof reason === "string" &&
        reason.trim().length >= 3 &&
        reason.length <= 160,
    );
    return res.json(await rpc(op, { visit, reason }));
  }
  check(["camera", "manual"].includes(method));
  await rpc("club");
  const ticket = await membership.readToken(db, qr);
  const { credential } = ticket;
  const card = await profile(db, credential, true);
  check(card?.photo, 403, "photo_required");
  const sign = (id, end) =>
    mac(
      "visit",
      JSON.stringify([
        actor,
        ticket.digest,
        credential,
        method,
        id,
        end,
        hash(card.photo),
        card.name,
        card.rid,
      ]),
    );
  if (op === "scan") {
    const prior = await rpc(op, ticket);
    const id = randomUUID(),
      end = ticket.deadline;
    return res.json({
      ...prior,
      name: card.name,
      rid: card.rid,
      category: card.category,
      photo: card.photo,
      visit: id,
      expires: end,
      proof: sign(id, end),
    });
  }
  check(
    confirmed === true &&
      uuid.test(visit) &&
      Number.isSafeInteger(expires) &&
      Date.now() < expires &&
      typeof proof === "string" &&
      equal(sign(visit, expires), proof),
    403,
    "review_required",
  );
  return res.json(await rpc(op, { ...ticket, visit, method, confirmed }));
}
module.exports = { network, history };
