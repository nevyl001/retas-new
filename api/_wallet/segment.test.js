const { test } = require("node:test");
const assert = require("node:assert/strict");

process.env.RIVIERA_MEMBERSHIPS = "true";
process.env.RIVIERA_MASTER = "true";
const { commercial } = require("./membership");

const actor = "00000000-0000-4000-8000-000000000001";
function fakeDb(result = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      return { data: result, error: null };
    },
  };
}

test("segment: lectura por lote sin request ni datos de contacto", async () => {
  const db = fakeDb({ "RIV-00000011": { plan: "BLACK", card: true } });
  const out = await commercial(db, actor, {
    operation: "segment",
    input: { rids: ["RIV-00000011", "RIV-00000011", "RIV-00000012"] },
  });
  assert.deepEqual(out, { members: { "RIV-00000011": { plan: "BLACK", card: true } } });
  assert.deepEqual(db.calls, [
    {
      name: "membership_segment",
      args: { p_actor: actor, p_rids: ["RIV-00000011", "RIV-00000012"] },
    },
  ]);
});

test("segment: valida formato y tamaño del lote", async () => {
  const db = fakeDb();
  assert.deepEqual(await commercial(db, actor, { operation: "segment", input: { rids: [] } }), {
    members: {},
  });
  for (const rids of [undefined, ["correo@example.org"], Array(1001).fill("RIV-00000011")])
    await assert.rejects(
      commercial(db, actor, { operation: "segment", input: { rids } }),
      (e) => e.status === 400,
    );
  assert.equal(db.calls.length, 0);
});

test("segment: requiere membresías y panel maestro activos", async () => {
  process.env.RIVIERA_MASTER = "false";
  try {
    await assert.rejects(
      commercial(fakeDb(), actor, { operation: "segment", input: { rids: [] } }),
      (e) => e.status === 403,
    );
  } finally {
    process.env.RIVIERA_MASTER = "true";
  }
});
