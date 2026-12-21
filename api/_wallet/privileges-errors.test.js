const { test } = require("node:test");
const assert = require("node:assert/strict");

const db = (error) => ({ rpc: async () => ({ data: null, error }) });

test("privilegios · sesión vencida responde 401 y no conflicto", async () => {
  process.env.RIVIERA_MEMBERSHIPS = "true";
  process.env.RIVIERA_MASTER = "true";
  const { privileges } = require("./privileges");
  const body = { operation: "list", rivieraId: "RIV-00000011", input: {} };
  await assert.rejects(privileges(db({ code: "P0002" }), body, null, "s"), {
    status: 401,
    message: "session",
  });
  await assert.rejects(
    privileges(db({ code: "P0002" }), { operation: "redeem", input: {} }, "a", null),
    { status: 404, message: "privilege_code" },
  );
  await assert.rejects(privileges(db({ code: "P0001" }), body, null, "s"), {
    status: 409,
    message: "privilege",
  });
});

test("wallet · importar módulos de foto no carga sharp", () => {
  const before = Object.keys(require.cache).some((k) => k.includes("/node_modules/sharp/"));
  require("./photo");
  require("./core");
  const after = Object.keys(require.cache).some((k) => k.includes("/node_modules/sharp/"));
  assert.equal(after, before);
});
