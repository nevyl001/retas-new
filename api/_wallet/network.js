const { randomUUID } = require("node:crypto");
const {
  check,
  duplicate,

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
  const { start, end, player, plan, method, offset = 0 } = raw;
  check(
    [start, end].every((d) => !d || /^\d{4}-\d{2}-\d{2}$/.test(d)) &&
      (!plan || ["ID", "BLACK"].includes(plan)) &&
      (!method || ["wallet", "qr", "gps"].includes(method)) &&
      (!player || rid.test(player)) &&
      Number.isSafeInteger(offset) &&
      offset >= 0,
  );
  return {
    start: start || null,
    end: end || null,
    plan: plan || null,
    method: method || null,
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
  // La consulta global devuelve el nombre de la sede. Solo enriquecer la
  // página individual ya autorizada, sin exponer las claves de los perfiles.
  if (scope === "master" && options.club && result.rows?.length) {
    const visits = await data(
      db
        .from("wallet_visits")
        .select("id,profile_id")
        .eq("club", options.club)
        .in(
          "id",
          result.rows.map((r) => r.id),
        ),
    );
    const profiles = visits.length
      ? await data(
          db
            .from("riviera_jugadores")
            .select("id,nombre")
            .in(
              "id",
              visits.map((v) => v.profile_id),
            ),
        )
      : [];
    const names = new Map(profiles.map((p) => [p.id, p.nombre]));
    const byVisit = new Map(visits.map((v) => [v.id, names.get(v.profile_id)]));
    for (const row of result.rows)
      row.name = byVisit.get(row.id) || "Sin nombre";
  }
  for (const row of result.rows || [])
    if (row.photo) row.photo = require("./photo").avatarUrl(row.photo);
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
  const master = [
    "mapPoint",
    "geocode",
    "overview",
    "venue",
    "grant",
    "settings",
    "all",
  ].includes(op);
  let actor;
  if (master) {
    actor = await authorizeAdmin(db, req);
    check(process.env.RIVIERA_MASTER === "true", 403);
  } else {
    check(["scan", "confirm", "void", "club", "insights", "approve", "inbox"].includes(op));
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
  if (op === "inbox") return res.json(await require("./inbox").inbox(db, req.body, actor, null));
  const rpc = async (operation, input = {}) => {
    const result = await data(
      db.rpc("wallet_network", {
        p_actor: actor,
        p_op: operation,
        p_input: input,
      }),
    );
    if (result?.error === "duplicate") throw duplicate(result);
    if (result?.error)
      check(
        false,
        ["duplicate", "conflict"].includes(result.error) ? 409 : 403,
        result.error,
      );
    return result;
  };
  if (op === "approve") {
    check(uuid.test(visit));
    return res.json(await rpc("approve", { visit }));
  }
  if (op === "all" && club) check(uuid.test(club));
  if (op === "all" || op === "insights")
    return res.json(
      await history(db, actor, master ? "master" : "club", null, {
        ...filter(req.body.filter),
        club: master && uuid.test(club) ? club : null,
      }),
    );
  if (master) {
    if (op === "mapPoint")
      return res.json(await require("./maps").point(req.body.link));
    if (op === "geocode") {
      await limit(db, req, "geocode:" + actor, 10);
      return res.json({
        results: await require("./geocode").geocode(
          req.body,
          require("./geocode").sharedSearch(db),
        ),
      });
    }
    if (op === "grant") check(uuid.test(club) && typeof enabled === "boolean");
    if (op === "settings")
      check(
        typeof enabled === "boolean" &&
          (!enabled ||
            (Number.isInteger(minutes) && minutes > 0 && minutes <= 525600)),
      );
    if (op === "grant" && enabled && req.body.initialize === true) {
      // Una cuenta sin fila de permisos usa los valores predeterminados de
      // organizadorGameModes. No sobrescribir ajustes existentes o concurrentes.
      check(
        await data(db.from("users").select("id").eq("id", club).maybeSingle()),
        404,
      );
      check(
        (await data(db.rpc("is_student_only_account", { p_user_id: club }))) ===
          false,
        403,
      );
      await data(
        db
          .from("organizador_game_modes")
          .upsert(
            { organizador_id: club, coaching_enabled: true },
            { onConflict: "organizador_id", ignoreDuplicates: true },
          ),
      );
    }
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
  const desk = await rpc("club");
  check(desk?.qr !== false, 403, "forbidden");
  const native = typeof qr === "string" && qr.startsWith("RON1.");
  const id = op === "scan" ? randomUUID() : visit;
  let ticket;
  if (native) {
    check(
      membership.enabled() &&
        method === "camera" &&
        /^RON1[.][a-zA-Z0-9_-]{43}$/.test(qr),
      403,
      "invalid_qr",
    );
    const pass = await data(
      db.rpc("wallet_reception_pass", { p_digest: hash(qr) }),
    );
    check(
      pass?.binding &&
        require("./pilot").admitted(pass.rid) &&
        equal(
          qr,
          "RON1." + mac("native-id", pass.provider + ":" + pass.credential),
        ),
      403,
      "invalid_qr",
    );
    const deadline = op === "scan" ? Date.now() + 45000 : expires;
    check(
      uuid.test(id) &&
        Number.isSafeInteger(deadline) &&
        deadline > Date.now() &&
        deadline <= Date.now() + 45000,
      403,
      "review_required",
    );
    // The printed identifier never authorizes admission. Bind one in-person review to one visit.
    ticket = {
      credential: pass.credential,
      binding: pass.binding,
      deadline,
      native: true,
      digest: hash(JSON.stringify([actor, qr, id, deadline, pass.binding])),
    };
  } else ticket = await membership.readToken(db, qr);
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
    const end = ticket.deadline;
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
