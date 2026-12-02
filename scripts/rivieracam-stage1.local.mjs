#!/usr/bin/env node
/**
 * Pruebas locales Riviera Cam etapa 1.
 * SOLO contra Supabase local (127.0.0.1). Aborta si detecta prod.
 *
 * Uso:
 *   node scripts/rivieracam-stage1.local.mjs
 */
import { createRequire } from "module";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { performance } from "perf_hooks";

const require = createRequire(import.meta.url);

const SUPABASE_URL = process.env.SUPABASE_URL || "http://127.0.0.1:55421";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

if (/giswxhmjgjepoobdoljb/i.test(SUPABASE_URL)) {
  console.error("ABORT: URL apunta a producción");
  process.exit(2);
}
if (!/127\.0\.0\.1|localhost/i.test(SUPABASE_URL)) {
  console.error("ABORT: URL no es local:", SUPABASE_URL);
  process.exit(2);
}

process.env.SUPABASE_URL = SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
process.env.RIVIERACAM_CODE_PEPPER =
  process.env.RIVIERACAM_CODE_PEPPER || "local-code-pepper-32chars-min!!";
process.env.RIVIERACAM_SESSION_PEPPER =
  process.env.RIVIERACAM_SESSION_PEPPER || "local-session-pepper-32chars-min";
process.env.RIVIERACAM_RATE_PEPPER =
  process.env.RIVIERACAM_RATE_PEPPER || "local-rate-pepper-32chars-min!!!";
process.env.RIVIERACAM_MAIL_MODE = "simulated";
process.env.RIVIERACAM_COOKIE_INSECURE = "1";

const requestHandler = require("../api/rivieracam/request.js");
const verifyHandler = require("../api/rivieracam/verify.js");
const sessionHandler = require("../api/rivieracam/session.js");
const logoutHandler = require("../api/rivieracam/logout.js");
const { drainSimulatedOutbox, peekSimulatedOutbox } = require("../api/rivieracam/_lib/mail.js");
const { COOKIE_NAME } = require("../api/rivieracam/_lib/cookies.js");

const PLAYER_A = { rivieraId: "RIV-00000901", email: "cam.a@local.test", name: "Cam Jugador A" };
const PLAYER_B = { rivieraId: "RIV-00000902", email: "cam.b@local.test", name: "Cam Jugador B" };

function makeRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(payload) {
      this.body = payload;
    },
  };
}

async function call(handler, { method = "POST", body, cookie, ip = "127.0.0.1", origin = "http://localhost:3000" } = {}) {
  const req = {
    method,
    headers: {
      origin,
      "content-type": "application/json",
      "x-real-ip": ip,
      "x-forwarded-proto": "http",
      host: "localhost:3000",
      cookie: cookie || "",
    },
    body: body || {},
    socket: { remoteAddress: ip },
  };
  const res = makeRes();
  const t0 = performance.now();
  await handler(req, res);
  const ms = performance.now() - t0;
  let parsed = {};
  try {
    parsed = JSON.parse(res.body || "{}");
  } catch {
    parsed = { raw: res.body };
  }
  return { status: res.statusCode, headers: res.headers, json: parsed, ms };
}

function extractCookie(setCookie) {
  if (!setCookie) return null;
  const m = String(setCookie).match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function main() {
  console.log("Entorno:", SUPABASE_URL, "(local aislado)");
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Sanity identities
  const { data: idA } = await admin
    .from("riviera_official_player_identity")
    .select("riviera_id")
    .eq("riviera_id", PLAYER_A.rivieraId)
    .maybeSingle();
  assert(idA?.riviera_id === PLAYER_A.rivieraId, "identidad A ausente");

  drainSimulatedOutbox();

  // --- 3) rechazos indistinguibles ---
  const cases = [
    { label: "id_inexistente", rivieraId: "RIV-00009999", email: PLAYER_A.email },
    { label: "correo_incorrecto", rivieraId: PLAYER_A.rivieraId, email: "otro@local.test" },
    { label: "cruzado_A_B", rivieraId: PLAYER_A.rivieraId, email: PLAYER_B.email },
  ];
  const rejectSamples = [];
  for (const c of cases) {
    // Limpia ventana para no mezclar cupos de ID entre casos de medición.
    await admin.from("rivieracam_rate_events").delete().neq("id", 0);
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const r = await call(requestHandler, {
        body: { rivieraId: c.rivieraId, email: c.email },
        ip: `10.8.${cases.indexOf(c)}.${i + 1}`,
      });
      samples.push(r);
      assert(r.status === 400, `${c.label} status ${r.status}`);
      assert(
        r.json.error ===
          "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro",
        `${c.label} mensaje`
      );
      assert(!("email" in r.json) && !("directory" in r.json), `${c.label} leak`);
    }
    rejectSamples.push({ label: c.label, samples });
  }
  await admin.from("rivieracam_rate_events").delete().neq("id", 0);
  assert(peekSimulatedOutbox().length === 0, "no debe enviar en rechazos");

  console.log("\nTiempos rechazo (ms) — entorno local", SUPABASE_URL);
  for (const group of rejectSamples) {
    const times = group.samples.map((s) => s.ms.toFixed(1));
    const avg =
      group.samples.reduce((a, s) => a + s.ms, 0) / group.samples.length;
    console.log(`  ${group.label}: [${times.join(", ")}] avg=${avg.toFixed(1)}`);
  }

  // --- 2) happy path ---
  const reqOk = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.1.1.1",
  });
  assert(reqOk.status === 200 && reqOk.json.ok === true, "request ok");
  assert(reqOk.json.mailMode === "simulated", "mail simulated");
  assert(reqOk.json.mailLabel === "Envío simulado de prueba", "mail label");
  const challengeId = reqOk.json.challengeId;
  const outbox = drainSimulatedOutbox();
  assert(outbox.length === 1, "un correo simulado");
  const codeMatch = outbox[0].text.match(/\b(\d{6})\b/);
  assert(codeMatch, "código en texto del correo");
  const code = outbox[0].__code || codeMatch[1];
  assert(/^\d{6}$/.test(code), "código 6 dígitos");

  const verifyOk = await call(verifyHandler, {
    body: { challengeId, code, rivieraId: PLAYER_A.rivieraId },
    ip: "10.1.1.1",
  });
  assert(verifyOk.status === 200 && verifyOk.json.ok === true, "verify ok");
  assert(verifyOk.json.displayName === PLAYER_A.name, "nombre correcto");
  const setCookie = verifyOk.headers["set-cookie"];
  assert(setCookie && /HttpOnly/i.test(setCookie), "HttpOnly");
  assert(/SameSite=Lax/i.test(setCookie), "SameSite=Lax");
  assert(/Path=\//i.test(setCookie), "Path=/");
  assert(!/Domain=/i.test(setCookie), "sin Domain");
  const token = extractCookie(setCookie);
  assert(token, "token cookie");

  const sess = await call(sessionHandler, {
    method: "GET",
    cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}`,
  });
  assert(sess.json.authenticated === true, "sesión vigente");
  assert(sess.json.displayName === PLAYER_A.name, "sesión nombre");

  // reuse challenge fails
  const reuse = await call(verifyHandler, {
    body: { challengeId, code, rivieraId: PLAYER_A.rivieraId },
    ip: "10.1.1.1",
  });
  assert(reuse.status === 400, "código consumido");

  // logout + revoked cookie
  const logout = await call(logoutHandler, {
    cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}`,
  });
  assert(logout.status === 200, "logout");
  const sess2 = await call(sessionHandler, {
    method: "GET",
    cookie: `${COOKIE_NAME}=${encodeURIComponent(token)}`,
  });
  assert(sess2.json.authenticated === false, "cookie revocada");

  // --- 5) quinto fallo ---
  const reqB = await call(requestHandler, {
    body: { rivieraId: PLAYER_B.rivieraId, email: PLAYER_B.email },
    ip: "10.2.2.2",
  });
  const chB = reqB.json.challengeId;
  const codeB = drainSimulatedOutbox()[0].__code;
  for (let i = 0; i < 5; i++) {
    const bad = await call(verifyHandler, {
      body: { challengeId: chB, code: "000000" === codeB ? "000001" : "000000", rivieraId: PLAYER_B.rivieraId },
      ip: "10.2.2.2",
    });
    assert(bad.status === 400, `fail ${i + 1}`);
  }
  const afterBlock = await call(verifyHandler, {
    body: { challengeId: chB, code: codeB, rivieraId: PLAYER_B.rivieraId },
    ip: "10.2.2.2",
  });
  assert(afterBlock.status === 400, "bloqueado tras 5 fallos");

  // --- leading zero code ---
  // force a challenge with known zero-padded code via direct insert + mail transport
  // covered by generateSixDigitCode unit aspect: padStart
  const { generateSixDigitCode } = require("../api/rivieracam/_lib/crypto.js");
  let sawZero = false;
  for (let i = 0; i < 500; i++) {
    const c = generateSixDigitCode();
    assert(/^\d{6}$/.test(c), "formato código");
    if (c.startsWith("0")) sawZero = true;
  }
  assert(sawZero, "códigos con cero inicial posibles");

  // --- resend gap 60s ---
  const r1 = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.3.3.3",
  });
  assert(r1.status === 200, "request A");
  drainSimulatedOutbox();
  const r2 = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.3.3.3",
  });
  assert(r2.status === 429, "reenvío <60s bloqueado");

  console.log("\nOK — pruebas locales Riviera Cam etapa 1 (núcleo) pasaron");
  console.log("Modo correo: simulated (sin Resend; sin recepción de buzón)");
}

main().catch((err) => {
  console.error("FAIL", err);
  process.exit(1);
});
