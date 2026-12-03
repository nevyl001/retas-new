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
