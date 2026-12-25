const { check, origin, data, rid, uuid } = require("./core");
const {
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
async function push(sub, player, id) {
  if (!sub || !pushKey()) return "off";
  try {
    await require("web-push").sendNotification(
      subscription(sub),
      JSON.stringify({ rid: player, id }),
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
  } catch {
    return "failed";
  }
}
async function inbox(db, body, actor, session, credentialId = null) {
  const op = actor ? body.command : body.operation;
  const x = {};
  if (actor) {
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
        db.rpc("club_invitation_history", {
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
    check(["rule", "audience", "send", "contact", "email"].includes(op));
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
      check(typeof body.rid === "string" && rid.test(body.rid));
      x.rid = body.rid;
      if (op === "send") {
        x.body = encodeInboxPerkMessage(body.perk || null, body.body);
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
    check(["inbox", "accept", "preferences", "read", "hide", "push"].includes(op));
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
  const result = await data(
    !actor && (op === "inbox" || op === "accept")
      ? db.rpc("club_inbox_card", { sess: session, rid: body.rivieraId, op, x })
      : db.rpc("club_inbox_promo", {
      p_actor: actor,
      sess: session,
      rid: actor ? null : body.rivieraId,
      op,
      x,
    }),
  );
  check(result, 403, "forbidden");
  if (op === "send") {
    if (result.unavailable) return { unavailable: true };
    if (result.limited) return { limited: true };
    return {
      ok: true,
      push: await push(result.subscription, x.rid, result.id),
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
module.exports = { inbox, subscription };
