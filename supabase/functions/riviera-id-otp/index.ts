// Endpoint de servidor. No acepta destinatarios, plantillas ni listas.
import { secretsEqual } from "../_shared/webhookAuth.ts";

const encoder = new TextEncoder();
const reply = (status: number) =>
  new Response(null, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
Deno.serve(async (req) => {
  try {
    // Autenticación de servidor. Nunca se aceptan claves públicas ni JWT de usuario.
    const service = req.headers.get("apikey") ?? "";
    if (req.method !== "POST" || !service.startsWith("sb_secret_")) {
      return reply(401);
    }
    const named = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
    const expected = named.default ||
      Deno.env.get("RIVIERA_SUPABASE_SECRET_KEY");
    if (!expected || !secretsEqual(service, expected)) return reply(401);
    const secret = Deno.env.get("RIVIERA_PILOT_MAIL_KEY");
    const sig = req.headers.get("x-riviera-signature") ?? "";
    if (
      secret?.length !== 64 ||
      !/^[0-9a-f]{64}$/.test(sig) ||
      Number(req.headers.get("content-length")) > 512
    ) return reply(403);
    const raw = await req.text();
    if (raw.length > 512) return reply(403);
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    if (
      !await crypto.subtle.verify(
        "HMAC",
        key,
        Uint8Array.from(sig.match(/../g)!, (x) => parseInt(x, 16)),
        encoder.encode(raw),
      )
    ) return reply(403);
    const { rid, code, at, proof, checkOnly } = JSON.parse(raw);
    if (!Number.isSafeInteger(at) || Math.abs(Date.now() - at) > 30000) {
      return reply(403);
    }
    const resend = Deno.env.get("RESEND_API_KEY");
    if (!resend) return reply(503);
    const base = Deno.env.get("SUPABASE_URL") + "/rest/v1/rpc/";
    // No crea retos, no consume cupos ni devuelve información de participantes.
    if (checkOnly === true) {
      const check = await fetch(base + "membership_pilot", {
        method: "POST",
        redirect: "error",
        headers: { apikey: service, "Content-Type": "application/json" },
        body: JSON.stringify({ p_op: "read" }),
      });
      if (!check.ok) return reply(503);
      const state = await check.json();
      return reply(state?.enabled === false ? 204 : 403);
    }
    if (
      typeof rid !== "string" || !/^RIV-\d{8}$/.test(rid) ||
      typeof code !== "string" || !/^\d{6}$/.test(code) ||
      typeof proof !== "string" || !/^[-\w]{43}$/.test(proof)
    ) return reply(403);
    const result = await fetch(
      base + "membership_pilot_mail",
      {
        method: "POST",
        redirect: "error",
        headers: {
          apikey: service,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ p_rid: rid, p_proof: proof }),
      },
    );
    if (!result.ok) return reply(503);
    const to = await result.json();
    if (
      typeof to !== "string" || !/^\S+@[^\s,;]+\.\S+$/.test(to) ||
      /[,;<>]/.test(to)
    ) return reply(403);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + resend,
        "Content-Type": "application/json",
        "Idempotency-Key": "riviera-id-" + sig,
      },
      body: JSON.stringify({
        from: "Riviera Open <noreply@appriviera.rivieraopen.com>",
        to: [to],
        subject: "Verifica tu Riviera ID",
        text: "Tu código de un solo uso es " + code +
          ". Vence en cinco minutos. No lo compartas.",
      }),
    });
    await response.body?.cancel();
    return reply(response.ok ? 204 : 502);
  } catch {
    return reply(503);
  }
});
