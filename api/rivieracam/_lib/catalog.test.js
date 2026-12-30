const test = require("node:test");
const assert = require("node:assert/strict");

test("el catálogo de jugador exige sesión y no consulta inventario interno al quedar vacío", async t => {
  const admin = {
    rpc: t.mock.fn(async () => ({ data: [] })),
    from: t.mock.fn(() => { throw new Error("Consulta de inventario inesperada"); }),
  };
  let session = null;
  t.mock.method(require("./supabaseAdmin"), "createAdminClient", () => admin);
  t.mock.method(require("./session"), "loadValidSession", async () => session);
  const handler = require("../catalog");
  const get = async () => {
    const res = {
      headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(body) { this.body = JSON.parse(body); },
    };
    await handler({ method: "GET" }, res);
    assert.equal(res.headers["Cache-Control"], "private, no-store");
    return res;
  };
  assert.equal((await get()).statusCode, 401);
  assert.equal(admin.rpc.mock.callCount(), 0);
  session = { jugadorId: "test" };
  const empty = await get();
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.body, { ok: true, clubs: [], associationGap: null });
  assert.equal(admin.rpc.mock.callCount(), 1);
  assert.equal(admin.from.mock.callCount(), 0);
});
