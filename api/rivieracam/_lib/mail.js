/**
 * Transporte de correo Riviera Cam — interfaz común real / simulado.
 * Real: mismo contrato que supabase/functions/_shared/resendEmail.ts
 */

const RESEND_FROM_DEFAULT = "Riviera Open <noreply@appriviera.rivieraopen.com>";

/** @type {{ to: string, subject: string, text: string, html: string, at: string }[]} */
const simulatedOutbox = [];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveResendFrom() {
  const env = String(process.env.RESEND_FROM || "").trim();
  if (env) return env;
  return RESEND_FROM_DEFAULT;
}

function resendApiKeyConfigured() {
  const key = String(process.env.RESEND_API_KEY || "");
  return key.length > 0 && key.startsWith("re_");
}

function renderAccessCodeEmail({ displayName, code }) {
  const name = String(displayName || "jugador").trim() || "jugador";
  const subject = "Tu acceso a Riviera Cam";
  const text = [
    `Hola, ${name}:`,
    "",
    "Usa este código para entrar a Riviera Cam:",
    code,
    "",
    "El código vence en 10 minutos. Si no lo solicitaste, ignora este mensaje.",
    "",
    "Riviera Cam",
    "by Riviera Open",
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#0c0c0d;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0c0c0d;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" style="max-width:520px;background:#111113;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:28px 24px;">
        <tr><td style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#fff;">
          <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:rgba(255,255,255,0.35);">Riviera Cam</p>
          <h1 style="margin:0 0 16px;font-size:22px;font-weight:700;">Hola, ${escapeHtml(name)}</h1>
          <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:rgba(255,255,255,0.72);">Usa este código para entrar a Riviera Cam. Vence en 10 minutos.</p>
          <p style="margin:0 0 24px;font-size:32px;font-weight:800;letter-spacing:0.28em;text-align:center;color:#fff;">${escapeHtml(code)}</p>
          <p style="margin:0;font-size:12px;color:rgba(255,255,255,0.35);">Si no lo solicitaste, ignora este mensaje.</p>
        </td></tr>
      </table>
      <p style="margin:16px 0 0;font-size:11px;color:rgba(255,255,255,0.25);font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">by Riviera Open</p>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

async function sendByResend(to, subject, text, html) {
  const apiKey = String(process.env.RESEND_API_KEY || "");
  const from = resolveResendFrom();
  if (!apiKey) {
    return {
      ok: false,
      status: 0,
      responseBody: "RESEND_API_KEY no configurada",
      error: "RESEND_API_KEY no configurada",
    };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      html: html || text.replace(/\n/g, "<br/>"),
      text,
    }),
  });
  const responseBody = await res.text();
  return {
    ok: res.ok,
    status: res.status,
    responseBody,
    error: res.ok ? undefined : responseBody.slice(0, 200),
  };
}

/**
 * @param {{ mode: 'real'|'simulated', to: string, displayName: string, code: string, testTransport?: { deliver: Function } }} opts
 */
async function sendRivieraCamAccessCode(opts) {
  const { mode, to, displayName, code, testTransport } = opts;
  const rendered = renderAccessCodeEmail({ displayName, code });

  if (testTransport && typeof testTransport.deliver === "function") {
    await testTransport.deliver({
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      // el transporte de prueba recibe el código solo en memoria; no se loguea aquí
      __code: code,
    });
    return { ok: true, mode: "test" };
  }

  if (mode === "simulated") {
    simulatedOutbox.push({
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      at: new Date().toISOString(),
      __code: code,
    });
    return { ok: true, mode: "simulated" };
  }

  if (!resendApiKeyConfigured()) {
    return {
      ok: false,
      mode: "real",
      error: "resend_not_configured",
    };
  }

  const result = await sendByResend(
    to,
    rendered.subject,
    rendered.text,
    rendered.html
  );
  if (!result.ok) {
    return { ok: false, mode: "real", error: result.error || "resend_send_failed" };
  }
  return { ok: true, mode: "real", providerAccepted: true };
}

function drainSimulatedOutbox() {
  return simulatedOutbox.splice(0, simulatedOutbox.length);
}

function peekSimulatedOutbox() {
  return simulatedOutbox.slice();
}

module.exports = {
  RESEND_FROM_DEFAULT,
  resolveResendFrom,
  resendApiKeyConfigured,
  renderAccessCodeEmail,
  sendRivieraCamAccessCode,
  drainSimulatedOutbox,
  peekSimulatedOutbox,
};
