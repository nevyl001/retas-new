const { randomInt, createHmac } = require("node:crypto");
const { mac, random, hash, check, data } = require("./core");
const { admitted, productionPilot } = require("./pilot");
const { parseCookies } = require("../rivieracam/_lib/cookies");
const {
  resolveResendFrom,
  resendApiKeyConfigured,
} = require("../rivieracam/_lib/mail");
const cookie = "__Host-riviera-challenge";
function normalize(email, phone) {
  let digits =
    typeof phone === "string" && /^\+?[\d ()-]{8,32}$/.test(phone.trim())
      ? phone.replace(/\D/g, "")
      : "";
  digits = digits.replace(/^(?:00)?521?(\d{10})$/, "$1");
  const mail = typeof email === "string" ? email.trim().toLowerCase() : "";
  return {
    p_email:
      mail.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(mail)
        ? mail
        : null,
    p_phone: /^\d{8,15}$/.test(digits) ? digits : null,
  };
}
// Use the shared atomic limiter even for nonexistent IDs. Never store raw IDs.
async function quota(db, scope, key, max, seconds) {
  const result = await data(
    db.rpc("check_rate_limit", {
      p_bucket_key: "wallet:" + mac(scope, key),
      p_max_requests: max,
      p_window_seconds: seconds,
    }),
  );
  check(result?.allowed === true, 429, "rate_limit");
}

async function matchingContact(db, rid, contact) {
  const identity = await data(
    db
      .from("riviera_official_player_identity")
      .select("canonical_riviera_jugador_id")
      .eq("riviera_id", rid)
      .maybeSingle(),
  );
  const id = identity?.canonical_riviera_jugador_id;
  const row = await data(
    db
      .from("riviera_jugadores")
      .select("email,telefono")
      .eq("id", id || "00000000-0000-0000-0000-000000000000")
      .eq("estado", "activo")
      .eq("visible_publico", true)
      .maybeSingle(),
  );
  const registered = normalize(row?.email, row?.telefono);
  check(
    id &&
      row &&
      contact.p_email &&
      contact.p_phone &&
      !contact.p_email.endsWith("@padel.local") &&
      contact.p_email === registered.p_email &&
      contact.p_phone === registered.p_phone,
    422,
    "identity_mismatch",
  );
  // 0188 strips +52 only. Preserve the stored representation for its locked recheck.
  return row.telefono.replace(/\D/g, "").replace(/^52(\d{10})$/, "$1");
}

async function otp(db, req, res, setSession) {
  const { action, rivieraId } = req.body;
  if (action !== "sendOtp") {
    await quota(db, "otp-confirm", rivieraId, 10, 300);
    return processOtp(db, req, res, setSession);
  }
  await quota(db, "otp-contact", rivieraId, 5, 300);
  const start = Date.now();
  const contact = normalize(req.body.email, req.body.phone);
  try {
    check(admitted(rivieraId), 422, "identity_mismatch");
    contact.p_phone = await matchingContact(db, rivieraId, contact);
    await quota(db, "otp-mail", "global", 60, 60);
    await processOtp(db, req, res, setSession, contact);
  } catch (error) {
    console.warn(
      "wallet_otp",
      error.status === 422 ? "mismatch" : "unavailable",
    );
    throw error;
  } finally {
    // Same lower bound for every mismatch, including unknown and malformed contacts.
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, 1200 - (Date.now() - start))),
    );
  }
  return res.json({ ok: true, accepted: true });
}

async function processOtp(db, req, res, setSession, contact) {
  const { action, rivieraId, code } = req.body;
  const sending = action === "sendOtp";
  // A failed delivery never gives the caller the nonce for that challenge.
  const nonce = sending ? random() : parseCookies(req)[cookie];
  const value = sending ? String(randomInt(1000000)).padStart(6, "0") : code;
  check(
    typeof nonce === "string" &&
      /^[\w-]{32}$/.test(nonce) &&
      typeof value === "string" &&
      /^\d{6}$/.test(value),
    403,
    "invalid_code",
  );
  const binding = rivieraId + ":" + nonce;
  const session = random();
  const args = {
    p_rid: rivieraId,
    p_challenge: mac("issue", binding),
    p_proof: mac("issue-otp", binding + ":" + value),
    p_reference: sending ? null : hash("pair:" + rivieraId + ":" + session),
    ...(contact || { p_email: null, p_phone: null }),
  };
  const direct = require("./pilot").publicCard();
  const execute = () => {
    if (!direct) return data(db.rpc("wallet_otp", args));
    const { p_reference, ...params } = args;
    return data(
      db.rpc("card_otp", {
        ...params,
        p_session: p_reference ? hash(session) : null,
      }),
    );
  };
  if (!sending) {
    const result = admitted(rivieraId) && (await execute());
    check(direct ? result === "ok" : result, 403, "invalid_code");
    if (direct) {
      setSession(res, session);
      return res.json({ ok: true });
    }
    res.setHeader(
      "Set-Cookie",
      "__Host-wallet-pair=" +
        session +
        "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300",
    );
    return res.json({ reference: args.p_reference });
  }
  const restricted = productionPilot();
  const signing = process.env.RIVIERA_PILOT_MAIL_KEY;
  check(
    process.env.WALLET_OTP_EMAIL === "true" &&
      (restricted ? signing?.length === 64 : resendApiKeyConfigured()),
    503,
    "mail_disabled",
  );
  const to = await execute();
  check(to && to === args.p_email, 429, "retry_later");
  const signal = AbortSignal.timeout(restricted ? 6800 : 2900);
  try {
    const body = JSON.stringify({
      rid: rivieraId,
      proof: args.p_proof,
      code: value,
      at: Date.now(),
    });
    const result = restricted
      ? await privateMail(body, signal)
      : await fetch("https://api.resend.com/emails", {
          method: "POST",
          redirect: "error",
          signal,
          headers: {
            Authorization: "Bearer " + process.env.RESEND_API_KEY,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: resolveResendFrom(),
            to: [to],
            subject: "Verifica tu Riviera ID",
            text:
              "Tu código para activar Riviera ID es " +
              value +
              ". Vence en cinco minutos. No lo compartas. Si no lo solicitaste, ignora este correo.",
          }),
        });
    check(
      restricted ? result.status === 204 : result.ok,
      503,
      "mail_unavailable",
    );
  } catch {
    check(false, 503, "mail_unavailable");
  }
  res.setHeader(
    "Set-Cookie",
    cookie +
      "=" +
      nonce +
      "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300",
  );
}
async function privateMail(body, signal) {
  const apiKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const signing = process.env.RIVIERA_PILOT_MAIL_KEY;
  check(
    productionPilot() &&
      apiKey?.startsWith("sb_secret_") &&
      signing?.length === 64,
    503,
    "mail_disabled",
  );
  return fetch(
    process.env.REACT_APP_SUPABASE_URL + "/functions/v1/riviera-id-otp",
    {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        apikey: apiKey,
        "X-Riviera-Signature": createHmac("sha256", signing)
          .update(body)
          .digest("hex"),
      },
      body,
    },
  );
}

async function checkTransport() {
  const result = await privateMail(
    JSON.stringify({ checkOnly: true, at: Date.now() }),
    AbortSignal.timeout(6000),
  );
  check(result.status === 204, 503, "mail_unavailable");
}

module.exports = { otp, normalize, checkTransport };
