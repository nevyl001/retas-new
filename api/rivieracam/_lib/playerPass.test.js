const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { loadRivieraCamHomeMemberPass } = require("./playerPass");

function mockAdminWithTables(handlers) {
  return {
    from(table) {
      const chain = {
        _filters: [],
        select() {
          return chain;
        },
        eq(col, val) {
          chain._filters.push([col, val]);
          return chain;
        },
        not() {
          return chain;
        },
        neq() {
          return chain;
        },
        contains() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        maybeSingle() {
          return Promise.resolve(handlers[table]?.maybeSingle?.(chain) ?? { data: null });
        },
        then(resolve, reject) {
          return Promise.resolve(handlers[table]?.list?.(chain) ?? { data: [], count: 0 }).then(
            resolve,
            reject
          );
        },
      };
      return chain;
    },
  };
}

describe("loadRivieraCamHomeMemberPass", () => {
  it("resuelve retrato, Riviera ID, categoría, club, clips, partidos y comunidad activa", async () => {
    const admin = mockAdminWithTables({
      riviera_jugadores: {
        maybeSingle: () => ({
          data: {
            id: "jug-1",
            nombre: "Nevyl López",
            foto_url: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/nevyl.jpg",
            categoria: "5ta Fuerza",
            club: null,
            organizador_id: "org-1",
            rating: 3.58,
            rating_partidos: 14,
          },
        }),
        list: () => ({
          data: [
            {
              id: "jug-2",
              nombre: "Carlos",
              foto_url: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/c.jpg",
              rating_partidos: 20,
            },
            {
              id: "jug-3",
              nombre: "Omar",
              foto_url: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/o.jpg",
              rating_partidos: 18,
            },
            {
              id: "jug-bad",
              nombre: "SinFoto",
              foto_url: "ftp://invalid.local/bad.jpg",
              rating_partidos: 99,
            },
          ],
        }),
      },
      riviera_official_player_identity: {
        maybeSingle: () => ({ data: { riviera_id: "RIV-00000011" } }),
      },
      jugador_stats: {
        maybeSingle: () => ({ data: { total_partidos: 16 } }),
      },
      rivieracam_assignment_audit: {
        list: () => ({ count: 7 }),
      },
      users: {
        maybeSingle: () => ({ data: { name: "Padelito Warehouse" } }),
      },
    });

    const res = await loadRivieraCamHomeMemberPass(admin, "jug-1", {
      displayNameHint: "Nevyl",
    });

    assert.deepEqual(res.playerPass, {
      jugadorId: "jug-1",
      rivieraId: "RIV-00000011",
      fullName: "Nevyl López",
      handle: "@Nevyl",
      photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/nevyl.jpg",
      category: "5ta Fuerza",
      clubName: "Padelito Warehouse",
      rating: 3.58,
      clipsCount: 7,
      matchesCount: 16,
    });
    assert.deepEqual(res.communityPlayers, [
      {
        id: "jug-2",
        name: "Carlos",
        photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/c.jpg",
      },
      {
        id: "jug-3",
        name: "Omar",
        photoUrl: "https://giswxhmjgjepoobdoljb.supabase.co/storage/v1/o.jpg",
      },
    ]);
  });

  it("hace fallback seguro si fallan las consultas de perfil", async () => {
    const brokenAdmin = {
      from() {
        throw new Error("db_down");
      },
    };
    const res = await loadRivieraCamHomeMemberPass(brokenAdmin, "jug-x", {
      displayNameHint: "Omar Vega",
    });
    assert.equal(res.playerPass.fullName, "Omar Vega");
    assert.equal(res.playerPass.handle, "@Omar");
    assert.equal(res.playerPass.photoUrl, null);
    assert.deepEqual(res.communityPlayers, []);
  });
});
