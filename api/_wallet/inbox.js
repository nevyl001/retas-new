const enrollments = require("./enrollments");
const { visiblePromotions, pendingClaims } = require("../../src/lib/visiblePromotions");
const { normalizeRedeemUrl } = require("../../src/lib/redeemWhatsapp");
const { check, origin, data, rid, uuid } = require("./core");
const {
  validatePerk,
  encodeInboxPerkMessage,
  formatInboxEmailBody,
  hasPerkHeader,
  parseInboxPerkMessage,
} = require("./perks");
function pushKey() {
  return (
    (process.env.RIVIERA_VAPID_PRIVATE_KEY &&
      process.env.RIVIERA_VAPID_PUBLIC_KEY) ||
    null
  );
}
function subscription(input) {
  const { endpoint, keys } = input || {};
  check(
    typeof endpoint === "string" &&
      endpoint.length <= 2048 &&
      /^https:\/\/(fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|web\.push\.apple\.com\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/)[a-zA-Z0-9_:=-]+$/.test(
        endpoint,
      ),
  );
  check(
    typeof keys?.p256dh === "string" &&
      /^[\w-]{87}$/.test(keys.p256dh) &&
      typeof keys.auth === "string" &&
      /^[\w-]{22}$/.test(keys.auth),
  );
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}
// The send RPC commits the inbox entry before returning the session-bound subscription.
async function push(db, sub, id, notice) {
  if (!sub) return "off";
  if (!pushKey() || !uuid.test(id)) return "failed";
  try {
    await require("web-push").sendNotification(
      subscription(sub),
      JSON.stringify(notice || { id }),
      {
        TTL: 3600,
        timeout: 4500,
        vapidDetails: {
          subject: origin(),
          publicKey: pushKey(),
          privateKey: process.env.RIVIERA_VAPID_PRIVATE_KEY,
        },
      },
    );
    return "accepted";
  } catch (error) {
    if (error?.statusCode === 404 || error?.statusCode === 410) {
      // Never delete by recipient alone: the browser may have registered a replacement.
      try {
        await data(db.rpc(notice ? "card_enrollment_expire" : "club_inbox_expire_push", {
          p_message: id,
          p_subscription: sub,
        }));
      } catch {
        // A missing cleanup RPC or a database outage must not cause a second send.
        return "expired_pending";
      }
      return "expired";
    }
    return "failed";
  }
}
function whatsapp(raw) {
  check(typeof raw === "string" && raw.length <= 512);
  let phone = raw.trim();
  if (!phone) return null;
  if (/^https:\/\//i.test(phone)) {
    let url;
    try { url = new URL(phone); } catch { check(false); }
    check(!url.username && !url.password && !url.port && !phone.includes("\\"));
    if (url.hostname === "wa.me") {
      check(/^\/\+?\d+\/?$/.test(url.pathname));
      phone = url.pathname.replace(/\//g, "");
    } else {
      check(url.hostname === "api.whatsapp.com" && /^\/send\/?$/.test(url.pathname));
      check(url.searchParams.getAll("phone").length === 1);
      phone = url.searchParams.get("phone").trim();
    }
  }
  check(/^\+?[\d ()-]+$/.test(phone));
  const digits = phone.replace(/\D/g, "");
  check(/^[1-9]\d{7,14}$/.test(digits));
  return digits;
}

const PROMO_OPS = ["steps", "saveSteps", "claims", "redeem"];
const PROMO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function promoDate(value, endOfDay) {
  if (value === undefined || value === null || value === "") return null;
  check(typeof value === "string" && PROMO_DATE.test(value));
  const stamp = new Date(value + (endOfDay ? "T23:59:59-06:00" : "T00:00:00-06:00"));
  check(!Number.isNaN(stamp.getTime()));
  return stamp.toISOString();
}
// Public invalidation only. The card must fetch its own authenticated catalog.
async function signalPromotions(db, actor) {
  if (!db.channel) return;
  const channel = db.channel("club-promos-" + actor);
  try {
    await channel.httpSend("refresh", {}, { timeout: 1500 });
  } finally {
    await db.removeChannel(channel);
  }
}

// Promociones por sede: el servidor valida cada regla; los canjes ya
// desbloqueados conservan su snapshot aunque la sede edite la regla.
async function promoSteps(db, op, x, actor, session, player, body) {
  if (op === "saveSteps" && body.change) {
    // Edit only the target in the persisted list, never submit other pending drafts.
    const { id, action } = body.change;
    check(uuid.test(id) && ["remove", "pause"].includes(action));
    const current = await data(db.rpc("club_promo_links", { p_actor: actor, op: "steps", x: {} }));
    check(current?.steps.some(step => step.id === id), 409, "unavailable");
    x.steps = action === "remove"
      ? current.steps.filter(step => step.id !== id)
      : current.steps.map(step => step.id === id ? { ...step, status: "paused" } : step);
  } else if (op === "saveSteps") {
    if (body.whatsapp !== undefined || body.redemption_whatsapp !== undefined) {
      x.whatsapp = whatsapp(body.whatsapp);
      x.redemption_whatsapp = whatsapp(body.redemption_whatsapp);
    }
    check(Array.isArray(body.steps) && body.steps.length <= 8);
    x.steps = body.steps.map((step) => {
      const label = typeof step?.reward_label === "string" ? step.reward_label.trim() : "";
      check(
        step &&
          (!step.id || uuid.test(step.id)) &&
          Number.isInteger(step.min_checkins) &&
          step.min_checkins >= 1 &&
          step.min_checkins <= 999 &&
          label.length >= 1 &&
          label.length <= 120 &&
          !/[{}\r\n]/.test(label) &&
          ["ALL", "BLACK"].includes(step.eligibility) &&
          ["active", "paused"].includes(step.status),
      );
      const starts = promoDate(step.starts_at, false);
      const ends = promoDate(step.ends_at, true);
      check(!starts || !ends || ends > starts);
      const raw = step.redeem_whatsapp_url;
      const link = normalizeRedeemUrl(raw);
      check(raw == null || (typeof raw === "string" && (!raw.trim() || link)));
      return {
        ...(raw !== undefined ? { redeem_whatsapp_url: link } : {}),
        id: step.id || null,
        min_checkins: step.min_checkins,
        reward_label: label,
        eligibility: step.eligibility,
        status: step.status,
        starts_at: starts,
        ends_at: ends,
      };
    });
  }
  if (op === "redeem") {
    check(uuid.test(body.claim));
    x.claim = body.claim;
  }
  if (!actor) {
    x.sess = session;
    x.rid = player;
  }
  const rpc = op === "steps" || op === "saveSteps" ? "club_promo_links" : "club_promo_delivery";
  if (actor && op === "redeem") {
    const board = await data(db.rpc("club_promo_delivery", { p_actor: actor, op: "claims", x: {} }));
    const catalog = await data(db.rpc("club_promo_links", { p_actor: actor, op: "steps", x: {} }));
    check(board && catalog, 403, "forbidden");
    const waiting = (board.claims || []).some(claim => claim.id === body.claim);
    const redeemable = pendingClaims(board.claims, catalog.steps).some(claim => claim.id === body.claim);
    check(!waiting || redeemable, 409, "unavailable");
  }
  const result = await data(db.rpc(rpc, { p_actor: actor, op, x }));
  check(result, 403, "forbidden");
  if (actor && op === "claims") {
    const catalog = await data(db.rpc("club_promo_links", { p_actor: actor, op: "steps", x: {} }));
    check(catalog, 403, "forbidden");
    result.claims = pendingClaims(result.claims, catalog.steps);
  }
  if (op === "saveSteps") {
    // A failed broadcast must never turn a committed save into a failed request.
    await signalPromotions(db, actor).catch(() => undefined);
  }
  if (!actor) {
    result.clubs = visiblePromotions(result.clubs);
    const revoked = new Set(result.revoked || []);
    result.personal = (result.personal || []).flatMap(({ id, name, body, whatsapp }) => {
      if (revoked.has(id)) return [];
      const { perk } = parseInboxPerkMessage(body, { plan: result.plan });
      return perk && !perk.expired ? [{ id, name, perk, whatsapp }] : [];
    });
  }
  return result;
}

async function inbox(db, body, actor, session, credentialId = null) {
  const op = actor ? body.command : body.operation;
  const x = {};
  if (actor) {
    if (op === "revoke") {
      check(uuid.test(body.id));
      const result = await data(db.rpc("club_promo_delivery", { p_actor: actor, op, x: { id: body.id } }));
      check(result?.ok, 403, "forbidden");
      await signalPromotions(db, actor).catch(() => undefined);
      return { ok: true };
    }
    if (op === "history") {
      check(
        body.before == null ||
          (typeof body.before === "string" && uuid.test(body.before)),
      );
      check(
        !body.search ||
          (typeof body.search === "string" && rid.test(body.search)),
      );
      const page = await data(
        db.rpc("club_invitation_log", {
          p_actor: actor,
          before_id: body.before ?? null,
          search_rid: body.search || null,
        }),
      );
      check(page, 403, "forbidden");
      return {
        more: page.more,
        items: page.items.map((item) => ({
          ...item,
          body: formatInboxEmailBody(item.body),
        })),
      };
    }
    check(
      ["rule", "audience", "send", "contact", "email", "steps", "saveSteps", "claims", "redeem"].includes(op),
    );
    if (PROMO_OPS.includes(op)) return promoSteps(db, op, x, actor, null, null, body);
    if (op === "rule") {
      check(
        Number.isInteger(body.minimum) &&
          body.minimum >= 1 &&
          body.minimum <= 999,
      );
      x.minimum = body.minimum;
      if (body.promo_title !== undefined) {
        check(
          typeof body.promo_title === "string" &&
            body.promo_title.length <= 120 &&
            !/[{}\r\n]/.test(body.promo_title) &&
            typeof body.promo_active === "boolean" &&
            (!body.promo_active || body.promo_title.trim()) &&
            ["ALL", "BLACK"].includes(body.eligibility),
        );
        x.promo_title = body.promo_title.trim();
        x.promo_active = body.promo_active;
        x.eligibility = body.eligibility;
      }
    } else if (op === "audience") {
      check(!body.search || rid.test(body.search));
      x.search = body.search || "";
      if (body.offset !== undefined) {
        check(
          Number.isInteger(body.offset) &&
            body.offset >= 0 &&
            body.offset <= 1000000,
        );
        x.offset = x.search ? 0 : body.offset;
      }
    } else {
      check(typeof body.rid === "string");
      x.rid = body.rid.trim().toUpperCase();
      check(rid.test(x.rid));
      if (op === "send") {
        // Older installed clients may not supply an idempotency key.
        x.request_id = body.request_id ?? require("node:crypto").randomUUID();
        check(typeof x.request_id === "string" && uuid.test(x.request_id));
        check(typeof body.body === "string" && !hasPerkHeader(body.body.trim()));
        // An attached perk is a personal offer, not a request for the club's default tier.
        const perk = body.perk ? validatePerk(body.perk) : null;
        if (perk) check(!/[{}]/.test(perk.label));
        const text = perk ? body.body.replace(/\{promocion\}/g, () => perk.label) : body.body;
        x.body = encodeInboxPerkMessage(perk, text);
        if (x.body.includes("{promocion}")) {
          check(
            uuid.test(body.promo_version) &&
              Number.isInteger(body.minimum) &&
              body.minimum >= 1 &&
              body.minimum <= 999,
          );
          x.promo_version = body.promo_version;
          x.minimum = body.minimum;
        }
      }
    }
  } else {
    check(["inbox", "accept", "preferences", "read", "hide", "push", "steps"].includes(op));
    if (op === "steps") return promoSteps(db, op, x, null, session, body.rivieraId, body);
    if (op === "preferences") {
      check(uuid.test(body.club));
      x.club = body.club;
      for (const field of ["invitations", "email", "phone"]) {
        check(typeof body[field] === "boolean");
        x[field] = body.invitations && body[field];
      }
    }
    if (op === "push" && body.subscription) {
      check(pushKey(), 503, "configuration");
      x.subscription = subscription(body.subscription);
    }
    if (op === "accept" || op === "hide" || op === "read") {
      check(uuid.test(body.id));
      x.id = body.id;
    }
  }
  if (op === "accept") {
    const current = await inbox(db, { ...body, operation: "inbox" }, null, session, credentialId);
    const message = current.messages.find((item) => item.id === x.id);
    check(message && (!message.perk || message.perk.unlocked), 403, "unavailable");
  }
  const sports = !actor && enrollments.enabled() &&
    (op === "inbox" || op === "push" || (body.enrollment === true && ["read", "hide"].includes(op)));
  if (sports && op === "push" && body.explicit === true) x.explicit = true;
  const result = await data(
    sports
      ? db.rpc("card_enrollment_inbox", { sess: session, rid: body.rivieraId, op, x })
      : actor && op === "send"
      ? db.rpc("club_invitation_send", { p_actor: actor, x })
      : !actor && (op === "inbox" || op === "accept")
      ? db.rpc("club_inbox_card", { sess: session, rid: body.rivieraId, op, x })
      : db.rpc("club_inbox_promo", {
      p_actor: actor,
      sess: session,
      rid: actor ? null : body.rivieraId,
      op,
      x,
    }),
  );
  if (op === "send" && !result) return { unavailable: true };
  check(result, 403, "forbidden");
  if (op === "send") {
    if (result.unavailable) return { unavailable: true };
    check(uuid.test(result.id), 502, "unconfirmed");
    if (result.replayed) return { ok: true, push: "replayed" };
    return {
      ok: true,
      push: await push(db, result.subscription, result.id),
    };
  }
  if (op === "email") {
    if (result.locked) return { locked: true };
    check(
      typeof result.email === "string" &&
        /^[^\s@,;<>]+@[^\s@,;<>]+$/.test(result.email),
    );
    return { email: result.email, body: formatInboxEmailBody(result.body) };
  }
  if (op === "inbox") {
    const messages = Array.isArray(result.messages) ? result.messages : [];
    const hasPerks = messages.some((m) => hasPerkHeader(m?.body));
    let plan = "ID";
    if (hasPerks && credentialId) {
      try {
        const view = await require("./native").compact(db, credentialId);
        if (view?.state?.plan === "BLACK") plan = "BLACK";
      } catch {
        plan = "ID";
      }
    }
    return {
      ...result,
      messages: hasPerks
        ? messages.map((m) => {
            const parsed = parseInboxPerkMessage(m.body, { plan });
            return {
              ...m,
              body: parsed.body,
              ...(parsed.perk ? { perk: parsed.perk } : {}),
            };
          })
        : messages,
      publicKey: pushKey(),
    };
  }
  return result;
}
module.exports = { inbox, subscription, dispatchEnrollments: db => enrollments.dispatch(db, push) };
