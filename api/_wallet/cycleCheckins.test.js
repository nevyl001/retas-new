const test = require("node:test");
const assert = require("node:assert/strict");
const { readCycleCheckins } = require("./cycleCheckins");

const credential = { official_player_key: "player", riviera_id: "RIV-00000000" };
for (const [used, size] of [[6, 5], [30, 25]]) {
  test("sellos completos con historial limitado a " + size, async () => {
    const visits = Array.from({ length: used }, (_, i) => ({
      id: String(i), visited_at: new Date(Date.UTC(2026, 11, 31 - i, 16)).toISOString(),
      club: i === used - 1 ? "old" : "club", method: "gps",
    }));
    const calls = [];
    const query = { limit(n) { calls.push(n); return { data: visits }; } };
    for (const key of ["eq", "is", "gte", "lt", "order", "select"]) {
      query[key] = (...args) => { calls.push([key, ...args]); return query; };
    }
    const db = {
      from: table => { calls.push(table); return query; },
      rpc: (rpc, args) => {
        if (rpc === "wallet_activity") {
          calls.push(args.p_filter);
          return { data: { rows: visits.slice(0, size).map(v => ({ ...v, name: "Norte" })) } };
        }
        calls.push([rpc, args.p_organizador_id]);
        return { data: "Sur" };
      },
    };
    const result = await readCycleCheckins(db, "session", credential, {
      used, reset: "2027-01-01", validations: [{ id: "prior", name: "Otra" }],
    });
    assert.equal(result.length, used);
    assert.deepEqual(result.at(-1), { id: String(used - 1), at: visits.at(-1).visited_at, name: "Sur", method: "gps" });
    assert.deepEqual(calls, [
      { rid: credential.riviera_id, start: "2026-12-01", offset: 0 }, "wallet_visits",
      ["select", "id,club,visited_at,method,via_wallet"], ["eq", "player_key", "player"],
      ["is", "voided_at", null], ["gte", "visited_at", "2026-12-01T00:00:00-06:00"],
      ["lt", "visited_at", "2027-01-01T00:00:00-06:00"],
      ["order", "visited_at", { ascending: false }], ["order", "id"], used,
      ["get_organizador_display_name", "old"],
    ]);
  });
}

test("sin actividad autorizada no consulta visitas", async () => {
  let queried = false;
  const db = { rpc: () => ({ data: null }), from: () => { queried = true; } };
  assert.deepEqual(await readCycleCheckins(db, "session", credential, { used: 6, reset: "2027-01-01" }), []);
  assert.equal(queried, false);
});
