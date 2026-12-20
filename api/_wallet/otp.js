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
  digits = digits.replace(/^52(\d{10})$/, "$1");
  const mail = typeof email === "string" ? email.trim().toLowerCase() : "";
  return {
    p_email:
      mail.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(mail)
        ? mail
        : null,
    p_phone: /^\d{8,15}$/.test(digits) ? digits : null,
  };
}
async function otp(db, req, res, setSession) {
  const { action, rivieraId, email, phone, code } = req.body;
  const sending = action === "sendOtp";
  const existing = parseCookies(req)[cookie];
  const nonce =
    sending && !/^[\w-]{32}$/.test(existing || "") ? random() : existing;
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
    ...normalize(email, phone),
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
  // Igualar la respuesta aun cuando no existe el perfil o se agotó su cupo.
  const wait = new Promise((resolve) =>
    setTimeout(resolve, restricted ? 7200 : 3200),
  );
  const signal = AbortSignal.timeout(restricted ? 6800 : 2900);
  try {
    if (admitted(rivieraId) && args.p_email && args.p_phone) {
      const to = await execute();
      if (to && to === args.p_email) {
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
        if (!result.ok) console.warn("wallet_mail_unavailable");
      }
    }
  } catch {
    console.warn("wallet_delivery_failed");
  }
  await wait;
  res.setHeader(
    "Set-Cookie",
    cookie +
      "=" +
      nonce +
      "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300",
  );
  return res.json({ ok: true });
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
