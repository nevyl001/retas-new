const test = require("node:test"),
  assert = require("node:assert/strict");
const { randomUUID, randomBytes } = require("node:crypto");
const { network } = require("./network");

const sharp = require("sharp");
test("el servidor vincula revisión, foto, método, ventana de tiempo y club", async (t) => {
  const actor = randomUUID(),
    other = randomUUID(),
    id = randomUUID();
  Object.assign(process.env, {
    WALLET_NETWORK_ENABLED: "true",
    WALLET_ORIGIN: "https://wallet.example.org",
    SUPABASE_URL: "https://example.supabase.co",
    WALLET_SECRET_BASE64: randomBytes(32).toString("base64"),
  });
  const row = {
    rid: "RIV-12345678",
    category: "open",
    name: "Perfil de prueba",
    photo:
      process.env.SUPABASE_URL +
      "/storage/v1/object/public/jugadores-avatars/" +
      actor +
      "/" +
      id +
      ".jpg",
  };
  let saved = 0,
    user = actor;
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: user } } }) },
    rpc: async (name, args) => {
      if (name === "check_rate_limit") return { data: { allowed: true } };
      if (name === "wallet_network_profile") return { data: row };
      assert.equal(name, "wallet_network");
      if (args.p_op === "confirm") {
        saved++;
        assert.equal(args.p_actor, actor);
        assert.equal(args.p_input.club, undefined);
      }
      return { data: { previous: 1 } };
    },
  };
  let bytes = await sharp({
    create: { width: 96, height: 96, channels: 3, background: "white" },
  })
    .jpeg()
    .toBuffer();
  t.mock.method(
    global,
    "fetch",
    async () =>
      new Response(bytes, { headers: { "content-type": "image/jpeg" } }),
  );
  const { token } = require("./membership");
  const binding = randomBytes(32).toString("hex");
  const { qr } = token(id, binding);
  db.from = () => ({
    select() {
      return this;
    },
    eq() {
      return this;
    },
    is() {
      return this;
    },
    gt() {
      return this;
    },
    maybeSingle: async () => ({
      data: { session_hash: binding, riviera_id: row.rid },
    }),
  });
  const run = (body) =>
    network(
      db,
      {
        body: { qr, method: "manual", club: other, ...body },
        headers: { authorization: "Bearer test" },
      },
      { json: (o) => o },
    );
  await assert.rejects(run({ operation: "scan", qr: qr + "z" }));
  const review = await run({ operation: "scan" });
  assert.ok(review.photo);
  assert.equal(review.clubs, undefined);
  const confirm = { ...review, operation: "confirm", confirmed: true };
  for (const change of [
    { method: "camera" },
    { visit: randomUUID() },
    { expires: 0 },
    { confirmed: false },
  ]) {
    await assert.rejects(run({ ...confirm, ...change }), /review_required/);
  }
  user = other;
  await assert.rejects(run(confirm), /review_required/);
  user = actor;
  await run(confirm);
  bytes = await sharp({
    create: { width: 96, height: 96, channels: 3, background: "black" },
  })
    .jpeg()
    .toBuffer();
  await assert.rejects(run(confirm), /review_required/);
  assert.equal(saved, 1);
  process.env.RIVIERA_MEMBERSHIPS="true";
  const {mac,hash}=require("./core");
  const code="RON1."+mac("native-id","google:"+id);
  const rpc=db.rpc;
  db.rpc=async(n,args)=>n==="wallet_reception_pass"?{data:args.p_digest===hash(code)?{credential:id,provider:"google",binding,rid:row.rid}:null}:rpc(n,args);
  const scan={operation:"scan",qr:code,method:"camera"};
  await assert.rejects(run({...scan,method:"manual"}));
  const native=await run(scan);
  assert.equal(saved,1);
  const accept={...scan,...native,operation:"confirm",confirmed:true};
  await assert.rejects(run({...accept,confirmed:false}));
  await assert.rejects(run({...accept,visit:randomUUID()}));
  user=other;
  await assert.rejects(run(accept));
  user=actor;
  await run(accept);
  assert.equal(saved,2);
  process.env.WALLET_NETWORK_ENABLED = "false";
  await assert.rejects(run({ operation: "scan" }), /disabled/);
});
test("el resumen respeta bajas, preferencias, consentimiento y duplicados", () => {
  const { digest } = require("./notifications");
  const batch = {
    before: { rid: "RIV-00000001", ranking: "#9" },
    after: { rid: "RIV-00000001", ranking: "#6" },
    events: [
      { operation: "confirm", club: "B", visit: 2 },
      { operation: "void", club: "B", visit: 2 },
      { operation: "confirm", club: "A", visit: 1 },
      { operation: "confirm", club: "A", visit: 1 },
      { operation: "event", id: 1 },
    ],
    supported: ["visit", "national", "event"],
  };
  assert.deepEqual(digest(batch), []);
  assert.deepEqual(
    digest({
      ...batch,
      preferences: { enabled: true, visit: true, national: true, event: true },
    }),
    [
      { type: "national", prior: 9, current: 6 },
      { type: "visit", club: "A" },
    ],
  );
});
