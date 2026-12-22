const {
  check,
  data,
  uuid,
  equal,
  mac,
  profile,
  encrypt,
} = require("./core");
const { handler, limit, sendPass } = require("./http");

module.exports = handler(async (req, res, db) => {
  check(require("./membership").legacy()||require("./native").ready("apple"), 404);
  const apple = require("./apple");
  await limit(db, req, "passkit", 180);
  check(apple.configured(), 503, "apple_configuration");
  const url = new URL(req.url, "https://localhost");
  const route = req.query?.walletPath ?? url.searchParams.get("walletPath");
  const parts = url.pathname.startsWith("/api/wallet-pass/v1/")
    ? url.pathname.split("/").slice(3).map(decodeURIComponent)
    : ["v1", ...String(route || "").split("/")];
  const [version, kind, key, action, type, id] = parts;
  check(version === "v1", 404);
  if (kind === "log" && req.method === "POST") return res.status(200).end();
  const auth = (serial) =>
    check(
      uuid.test(serial) &&
        equal(
          req.headers.authorization,
          "ApplePass " + apple.authToken(serial),
        ),
      401,
      "unauthorized",
    );
  const passes = () =>
    db
      .from("wallet_passes")
      .select("credential,changed_at,lease")
      .eq("provider", "apple")
      .not("issued_at", "is", null);
  if (kind === "passes" && key === apple.passType() && req.method === "GET") {
    auth(action);
    const job = await data(passes().eq("credential", action).maybeSingle());
    check(job, 404);
    const card = require("./membership").enabled()?await require("./native").compact(db,action,"apple"):await profile(db, action, true);
    res.setHeader("Last-Modified", new Date(job.changed_at).toUTCString());
    return sendPass(res, await apple.pass(action, card));
  }
  check(
    kind === "devices" &&
      key &&
      key.length <= 256 &&
      action === "registrations" &&
      type === apple.passType(),
    404,
  );
  const device = mac("device", key);
  const devices = () =>
    db.from("wallet_devices").select("credential").eq("device_hash", device);
  if (!id && req.method === "GET") {
    const links = await data(devices());
    if (!links.length) return res.status(204).end();
    const rows = await data(
      passes().in(
        "credential",
        links.map((d) => d.credential),
      ),
    );
    const since = Number(req.query?.passesUpdatedSince ?? url.searchParams.get("passesUpdatedSince") ?? 0);
    check(Number.isSafeInteger(since) && since >= 0, 400);
    // El aviso APNs puede llegar antes de confirmar el trabajo en PostgreSQL.
    const changed = rows.filter(
      (row) => row.lease || Date.parse(row.changed_at) > since,
    );
    if (!changed.length) return res.status(204).end();
    return res.status(200).json({
      lastUpdated: String(
        Math.max(...rows.map((r) => Date.parse(r.changed_at))),
      ),
      serialNumbers: changed.map((r) => r.credential),
    });
  }
  auth(id);
  if (req.method === "DELETE") {
    await data(
      db
        .from("wallet_devices")
        .delete()
        .eq("credential", id)
        .eq("device_hash", device),
    );
    return res.status(200).end();
  }
  check(req.method === "POST", 405);
  const push = req.body?.pushToken;
  check(typeof push === "string" && /^[a-f0-9]{32,512}$/i.test(push));
  check(
    (await data(passes().eq("credential", id).maybeSingle())) &&
      (await profile(db, id)),
    401,
    "inactive",
  );
  const previous = await data(devices().eq("credential", id).maybeSingle());
  await data(
    db.from("wallet_devices").upsert({
      credential: id,
      device_hash: device,
      encrypted_push: encrypt(push),
    }),
  );
  return res.status(previous ? 200 : 201).end();
},true);
