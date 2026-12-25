const { check, data: unwrap } = require("./core");
const { enabled } = require("./membership");
const { computeRetaTariffSummary } = require("./benefits");
const {
  encodeBenefitPerkTerms,
  parseBenefitPerkTerms,
} = require("./perks");

async function resolveCredentialId(db, session, rivieraId, credentialId) {
  if (credentialId) return credentialId;
  const row = await unwrap(
    db
      .from("wallet_credentials")
      .select("id")
      .eq("riviera_id", rivieraId)
      .eq("session_hash", session)
      .gt("session_until", new Date().toISOString())
      .is("revoked_at", null)
      .not("selected_at", "is", null)
      .maybeSingle(),
  );
  check(row?.id, 401, "session");
  return row.id;
}

function hydrateBenefitRow(item, includeFallback) {
  if (!item || typeof item !== "object") return item;
  const parsed = parseBenefitPerkTerms(item.terms || "", {
    fallbackKind: includeFallback ? item.kind : undefined,
    fallbackCategory: includeFallback ? item.category : undefined,
    fallbackEnds: includeFallback ? item.ends : undefined,
    plan: "BLACK",
  });
  return {
    ...item,
    terms: parsed.terms,
    ...(parsed.perk ? { perk: parsed.perk } : {}),
  };
}

async function privileges(db, body, actor, session, credentialId = null) {
  const { operation: op, input = {}, rivieraId } = body;
  check(
    enabled() &&
      (actor
        ? process.env.RIVIERA_MASTER === "true" &&
          ["catalog", "save", "redeem", "report"].includes(op)
        : session &&
          ["list", "view", "click", "request", "tariff"].includes(op)),
    403,
  );
  check(input && typeof input === "object" && !Array.isArray(input));

  if (!actor && op === "tariff") {
    const cid = await resolveCredentialId(db, session, rivieraId, credentialId);
    const current = await require("./native").compact(db, cid);
    check(current?.card?.rid === rivieraId, 403, "inactive");
    return computeRetaTariffSummary({
      state: current.state,
      baseMxn: input.baseMxn,
      cashierPromoApplied: input.cashierPromoApplied ?? false,
      officialRivieraReta: input.officialRivieraReta ?? true,
    });
  }

  let rpcInput = input;
  if (op === "save") {
    for (const key of ["logo", "image"]) {
      const src = input[key];
      if (!src) continue;
      if (
        key === "logo" &&
        /^https:\/\/www\.rivieraopen\.com\/img\/sponsors\/(belicona|seltz)\.png$/.test(
          src,
        )
      )
        continue;
      check(
        typeof src === "string" &&
          src.length <= 64000 &&
          /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(src),
      );
      const info = await require("sharp")(
        Buffer.from(src.split(",")[1], "base64"),
        { limitInputPixels: 1600000 },
      ).metadata();
      check(info.format === "webp" && !info.pages);
    }
    check(
      [
        "Retas",
        "Torneos",
        "Patrocinadores",
        "Clubes aliados",
        "Productos",
        "Servicios",
        "Experiencias",
        "Promociones exclusivas",
      ].includes(input.category),
    );
    for (const key of ["title", "description", "terms", "sponsor"])
      check(
        typeof input[key] === "string" &&
          input[key].trim() &&
          input[key].length <= 1000,
      );
    if (input.destination) {
      const url = new URL(input.destination);
      check(
        url.protocol === "https:" &&
          !url.username &&
          !url.password &&
          input.destination.length <= 1500,
      );
    }
    if (input.perk) {
      const { perk, ...rest } = input;
      rpcInput = {
        ...rest,
        terms: encodeBenefitPerkTerms(perk, input.terms),
      };
    } else if ("perk" in input) {
      const { perk: _unused, ...rest } = input;
      rpcInput = rest;
    }
  }

  const { data, error } = await db.rpc("card_privileges", {
    p_actor: actor || null,
    p_session: session || null,
    p_rid: actor ? null : rivieraId,
    p_op: op,
    p_input: rpcInput,
  });
  // P0002: sesión vencida/revocada (jugador) o código inexistente (admin).
  if (error?.code === "P0002")
    check(false, actor ? 404 : 401, actor ? "privilege_code" : "session");
  check(!error, 409, "privilege");

  if (op === "list" && Array.isArray(data?.items)) {
    return {
      ...data,
      items: data.items.map((item) => hydrateBenefitRow(item, true)),
    };
  }
  if (op === "report" && Array.isArray(data?.items)) {
    return {
      ...data,
      items: data.items.map((item) => hydrateBenefitRow(item, false)),
    };
  }
  return data;
}
module.exports = { privileges };
