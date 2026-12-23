/**
 * Unit tests for connector auth helpers (Node assert; run via node --test).
 */
const assert = require("assert");
const { describe, it } = require("node:test");
const {
  hashConnectorToken,
  parseSourceRef,
  buildSourceRef,
  clipDedupeKey,
} = require("./connectorAuth");

describe("connectorAuth", () => {
  it("hash es estable y distinto entre tokens", () => {
    const a = hashConnectorToken("token-alpha-12345678");
    const b = hashConnectorToken("token-beta-12345678");
    assert.equal(a.length, 64);
    assert.equal(a, hashConnectorToken("token-alpha-12345678"));
    assert.notEqual(a, b);
  });

  it("source_ref build/parse", () => {
    const ref = buildSourceRef({
      connectorId: "c1",
      alias: "riviera-nev",
      channel: 0,
    });
    assert.equal(ref, "connector:c1|alias:riviera-nev|ch:0");
    assert.deepEqual(parseSourceRef(ref), {
      connectorId: "c1",
      alias: "riviera-nev",
      channel: 0,
    });
  });

  it("dedupe_key estable por assignment+rango", () => {
    const k1 = clipDedupeKey(
      "asg",
      "2026-03-02T02:00:00.000Z",
      "2026-03-02T02:01:00.000Z"
    );
    const k2 = clipDedupeKey(
      "asg",
      "2026-03-02T02:00:00.000Z",
      "2026-03-02T02:01:00.000Z"
    );
    const k3 = clipDedupeKey(
      "asg-other",
      "2026-03-02T02:00:00.000Z",
      "2026-03-02T02:01:00.000Z"
    );
    assert.equal(k1, k2);
    assert.notEqual(k1, k3);
  });
});

it("proyecta los campos de jobs y conserva la validación por token y baja", async () => {
  const { loadConnectorFromRequest } = require("./connectorAuth");
  const req = { headers: { authorization: "Bearer token-alpha-12345678" } };
  const calls = [];
  const db = {
    from(table) { assert.equal(table, "rivieracam_connectors"); return this; },
    select(fields) { calls.push(fields); return this; },
    eq(field, hash) {
      assert.equal(field, "token_hash");
      assert.equal(hash, hashConnectorToken("token-alpha-12345678"));
      return this;
    },
    is(field, val) { assert.equal(field, "revoked_at"); assert.equal(val, null); return this; },
    maybeSingle() { return { data: { id: "a", club_id: "b", capabilities: ["pv2"], fast_poll_until: "ts" } }; },
  };
  const result = await loadConnectorFromRequest(db, req, "jobs");
  assert.deepEqual(result.meta, { capabilities: ["pv2"], fastPollUntil: "ts" });
  assert.equal(result.clubId, "b");
  db.maybeSingle = () => ({ data: null });
  assert.equal(await loadConnectorFromRequest(db, req, "heartbeat"), null);
  assert.deepEqual(calls, ["id,club_id,capabilities:meta->capabilities,fast_poll_until:meta->fastPollUntil", "id,club_id"]);
});
