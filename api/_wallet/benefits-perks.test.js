const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const {
  RETAS_DISCOUNT_MIN_CHECKINS,
  RETAS_DISCOUNT_PERCENT,
  evaluateSteppedRetaDiscount,
  computeRetaTariffSummary,
} = require("./benefits");
const {
  PERK_TYPES,
  encodeInboxPerkMessage,
  parseInboxPerkMessage,
  formatInboxEmailBody,
  encodeBenefitPerkTerms,
  parseBenefitPerkTerms,
  validatePerk,
} = require("./perks");

const activeBlack = (used, extra = {}) => ({
  selected: true,
  plan: "BLACK",
  used,
  quota: 30,
  remaining: Math.max(0, 30 - used),
  gift: false,
  giftEnd: null,
  paidEnd: "2099-01-01T00:00:00Z",
  reset: "2027-01-01",
  ...extra,
});

const activeEssential = (used) => ({
  selected: true,
  plan: "ID",
  used,
  quota: 10,
  remaining: Math.max(0, 10 - used),
  gift: false,
  giftEnd: null,
  paidEnd: null,
  reset: "2027-01-01",
});

test("descuento escalonado 10 % en retas · solo BLACK vigente con >= 5 check-ins en el ciclo", () => {
  assert.equal(RETAS_DISCOUNT_MIN_CHECKINS, 5);
  assert.equal(RETAS_DISCOUNT_PERCENT, 10);

  // ESSENTIAL nunca activa el 10 %, incluso con 8 check-ins
  const ess = evaluateSteppedRetaDiscount(activeEssential(8));
  assert.equal(ess.status, "black_required");
  assert.equal(ess.eligible, false);
  assert.equal(ess.blackActive, false);

  // BLACK con 4 check-ins permanece bloqueado (4 / 5)
  const locked = evaluateSteppedRetaDiscount(activeBlack(4));
  assert.equal(locked.status, "locked");
  assert.equal(locked.eligible, false);
  assert.equal(locked.progress, 4);
  assert.equal(locked.remainingToUnlock, 1);

  // BLACK con 5 check-ins activa el 10 %
  const unlocked = evaluateSteppedRetaDiscount(activeBlack(5));
  assert.equal(unlocked.status, "active");
  assert.equal(unlocked.eligible, true);
  assert.equal(unlocked.progress, 5);
  assert.equal(unlocked.remainingToUnlock, 0);
  assert.equal(unlocked.scope, "member_seat");
  assert.equal(unlocked.stackable, false);

  // BLACK vencida NO activa el 10 % aunque tenga 6 check-ins
  const expired = evaluateSteppedRetaDiscount(
    activeBlack(6, { paidEnd: "2020-01-01T00:00:00Z" }),
  );
  assert.equal(expired.status, "black_required");
  assert.equal(expired.eligible, false);

  // BLACK cortesía indefinida con 7 check-ins sí activa
  const gift = evaluateSteppedRetaDiscount(
    activeBlack(7, { paidEnd: null, gift: true, giftEnd: null }),
  );
  assert.equal(gift.status, "active");
  assert.equal(gift.eligible, true);
});

test("resumen de tarifa en retas · aplica 10 % al asiento y no se apila con promociones de caja", () => {
  const applied = computeRetaTariffSummary({
    state: activeBlack(5),
    baseMxn: 250,
    cashierPromoApplied: false,
    officialRivieraReta: true,
  });
  assert.equal(applied.applied, true);
  assert.equal(applied.reason, "applied");
  assert.equal(applied.discountPercent, 10);
  assert.equal(applied.discountMxn, 25);
  assert.equal(applied.finalMxn, 225);
  assert.equal(applied.scope, "member_seat");
  assert.equal(applied.stackable, false);

  const nonStackable = computeRetaTariffSummary({
    state: activeBlack(8),
    baseMxn: 250,
    cashierPromoApplied: true,
    officialRivieraReta: true,
  });
  assert.equal(nonStackable.applied, false);
  assert.equal(nonStackable.reason, "cashier_promo_conflict");
  assert.equal(nonStackable.discountPercent, 0);
  assert.equal(nonStackable.discountMxn, 0);
  assert.equal(nonStackable.finalMxn, 250);

  const notOfficial = computeRetaTariffSummary({
    state: activeBlack(8),
    baseMxn: 250,
    officialRivieraReta: false,
  });
  assert.equal(notOfficial.applied, false);
  assert.equal(notOfficial.reason, "not_official_reta");

  const locked = computeRetaTariffSummary({
    state: activeBlack(3),
    baseMxn: 200,
  });
  assert.equal(locked.applied, false);
  assert.equal(locked.reason, "checkins_required");
  assert.equal(locked.finalMxn, 200);

  assert.throws(
    () => computeRetaTariffSummary({ state: activeBlack(5), baseMxn: 0 }),
    { status: 400 },
  );
});

test("privileges · operación tariff valida contra estado del servidor sin alterar visitas ni Rewards", async () => {
  const saved = { ...process.env };
  try {
    process.env.RIVIERA_MEMBERSHIPS = "true";
    process.env.WALLET_ORIGIN = "https://preview.example.org";
    process.env.WALLET_SECRET_BASE64 = crypto.randomBytes(32).toString("base64");
    const { privileges } = require("./privileges");
    const rid = "RIV-00000011";
    const cid = crypto.randomUUID();
    const calls = [];
    const db = {
      rpc: async (name, args) => {
        calls.push({ name, args });
        if (name === "wallet_compact") {
          return {
            data: {
              state: activeBlack(6),
              card: { name: "Ana", rid, rank: 4 },
            },
          };
        }
        throw new Error("unexpected rpc " + name);
      },
    };
    const summary = await privileges(
      db,
      {
        operation: "tariff",
        rivieraId: rid,
        input: { baseMxn: 300, cashierPromoApplied: false },
      },
      null,
      "s".repeat(64),
      cid,
    );
    assert.equal(summary.applied, true);
    assert.equal(summary.discountMxn, 30);
    assert.equal(summary.finalMxn, 270);
    assert.deepEqual(
      calls.map((c) => c.name),
      ["wallet_compact"],
    );
  } finally {
    Object.assign(process.env, saved);
  }
});

test("perks variables por sede/comunidad · tipos, vigencia, elegibilidad y límites de buzón", async () => {
  assert.deepEqual(Object.keys(PERK_TYPES), [
    "courtesy",
    "waitlist_priority",
    "balls_warmup",
    "early_access",
    "alliance",
  ]);

  const perk = {
    type: "balls_warmup",
    label: "Bote de bolas y calentamiento",
    eligibility: "BLACK",
    until: "2099-12-31",
  };
  assert.deepEqual(validatePerk(perk), perk);
  assert.throws(
    () => validatePerk({ ...perk, until: "2026-02-31" }),
    { status: 400 },
  );
  assert.throws(
    () => validatePerk({ ...perk, eligibility: "VIP" }),
    { status: 400 },
  );

  const encoded = encodeInboxPerkMessage(perk, "Te esperamos este viernes.");
  assert.ok(encoded.length <= 360);
  const forEssential = parseInboxPerkMessage(encoded, { plan: "ID" });
  assert.equal(forEssential.body, "Te esperamos este viernes.");
  assert.equal(forEssential.perk.typeLabel, "Bola y calentamiento");
  assert.equal(forEssential.perk.eligibility, "BLACK");
  assert.equal(forEssential.perk.unlocked, false);

  const forBlack = parseInboxPerkMessage(encoded, { plan: "BLACK" });
  assert.equal(forBlack.perk.unlocked, true);

  const emailCopy = formatInboxEmailBody(encoded);
  assert.ok(!emailCopy.includes("[ROPERK|"));
  assert.match(emailCopy, /Bote de bolas y calentamiento/);
  assert.match(emailCopy, /Solo RIVIERA BLACK/);

  // Beneficio ALL en Privileges
  const terms = encodeBenefitPerkTerms(
    {
      type: "early_access",
      label: "Acceso 24h antes a retas",
      eligibility: "ALL",
      until: "2099-06-30",
    },
    "Válido al mostrar Riviera Privileges en la sede.",
  );
  const parsedTerms = parseBenefitPerkTerms(terms, { plan: "ID" });
  assert.equal(parsedTerms.terms, "Válido al mostrar Riviera Privileges en la sede.");
  assert.equal(parsedTerms.perk.type, "early_access");
  assert.equal(parsedTerms.perk.eligibility, "ALL");
  assert.equal(parsedTerms.perk.unlocked, true);

  // Integración en inbox.js (send + inbox + email)
  const { inbox } = require("./inbox");
  let storedBody = "";
  const db = {
    rpc: async (name, args) => {
      if (name === "club_invitation_send") {
        storedBody = args.x.body;
        return { data: { id: crypto.randomUUID(), subscription: null } };
      }
      assert.equal(name, args.op === "inbox" ? "club_inbox_card" : "club_inbox_promo");
      if (args.op === "inbox") {
        return {
          data: {
            clubs: [],
            messages: [
              {
                id: "m-1",
                name: "Padelito Warehouse",
                body: storedBody,
                sent_at: "2026-12-24T12:00:00Z",
                read_at: null,
              },
            ],
          },
        };
      }
      if (args.op === "email") {
        return { data: { email: "socio@example.org", body: storedBody } };
      }
      return { data: null };
    },
  };
  await inbox(
    db,
    {
      command: "send",
      rid: "RIV-00000011",
      body: "Reserva tu lugar antes del jueves.",
      perk,
    },
    crypto.randomUUID(),
    null,
  );
  assert.ok(storedBody.startsWith("[ROPERK|balls_warmup|BLACK|2099-12-31|"));

  const playerView = await inbox(
    db,
    { operation: "inbox", rivieraId: "RIV-00000011" },
    null,
    "s".repeat(64),
  );
  assert.equal(playerView.messages[0].body, "Reserva tu lugar antes del jueves.");
  assert.equal(playerView.messages[0].perk.label, perk.label);
  assert.equal(playerView.messages[0].perk.eligibility, "BLACK");

  const emailRes = await inbox(
    db,
    { command: "email", rid: "RIV-00000011" },
    crypto.randomUUID(),
    null,
  );
  assert.ok(!emailRes.body.includes("[ROPERK|"));
  assert.match(emailRes.body, /Reserva tu lugar antes del jueves/);
});
