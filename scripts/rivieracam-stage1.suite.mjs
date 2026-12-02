#!/usr/bin/env node
/**
 * Suite Riviera Cam — acceso directo ID+correo (sin OTP).
 *
 *   npm run test:rivieracam-local
 */
import { createRequire } from "module";
import { createClient } from "@supabase/supabase-js";
import { performance } from "perf_hooks";
import { spawnSync } from "child_process";

const require = createRequire(import.meta.url);

const SUPABASE_URL = process.env.SUPABASE_URL || "http://127.0.0.1:55421";
const SERVICE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

if (/giswxhmjgjepoobdoljb/i.test(SUPABASE_URL)) {
  console.error("ABORT: URL de producción");
  process.exit(2);
}
if (!/127\.0\.0\.1|localhost/i.test(SUPABASE_URL)) {
  console.error("ABORT: no local", SUPABASE_URL);
  process.exit(2);
}

process.env.SUPABASE_URL = SUPABASE_URL;
process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
process.env.RIVIERACAM_SESSION_PEPPER =
  process.env.RIVIERACAM_SESSION_PEPPER || "local-session-pepper-32chars-min";
process.env.RIVIERACAM_RATE_PEPPER =
  process.env.RIVIERACAM_RATE_PEPPER || "local-rate-pepper-32chars-min!!!";
// OTP retirado: CODE_PEPPER y mail mode no deben ser necesarios.
delete process.env.RIVIERACAM_CODE_PEPPER;
delete process.env.RIVIERACAM_MAIL_MODE;
delete process.env.RESEND_API_KEY;
process.env.RIVIERACAM_COOKIE_INSECURE = "1";
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;

const requestHandler = require("../api/rivieracam/request.js");
const verifyHandler = require("../api/rivieracam/verify.js");
const sessionHandler = require("../api/rivieracam/session.js");
const logoutHandler = require("../api/rivieracam/logout.js");
const {
  drainSimulatedOutbox,
  peekSimulatedOutbox,
} = require("../api/rivieracam/_lib/mail.js");
const { allowInsecureCookie } = require("../api/rivieracam/_lib/cookies.js");
const { clientIp } = require("../api/rivieracam/_lib/http.js");
const { setNowMsForTests, nowMs } = require("../api/rivieracam/_lib/clock.js");
const { checkRivieraCamRateLimit } = require("../api/rivieracam/_lib/rateLimit.js");

const PLAYER_A = {
  rivieraId: "RIV-00000901",
  email: "cam.a@local.test",
  name: "Cam Jugador A",
};
const PLAYER_B = {
  rivieraId: "RIV-00000902",
  email: "cam.b@local.test",
  name: "Cam Jugador B",
};

const IDENTITY_MSG =
  "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro";
const CMD = "npm run test:rivieracam-local";
const results = [];

function record(caso, expected, observed, ok, command = CMD) {
  results.push({ caso, expected, observed, ok, command });
  console.log(`${ok ? "PASS" : "FAIL"} | ${caso}`);
  if (!ok) console.log(`     expected=${expected} observed=${observed}`);
}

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

async function call(
  handler,
  {
    method = "POST",
    body,
    cookie,
    ip = "127.0.0.1",
    origin = "http://localhost:3000",
    host = "localhost:3000",
    extraHeaders = {},
  } = {}
) {
  const req = {
    method,
    headers: {
      origin,
      host,
      "content-type": "application/json",
      "x-vercel-forwarded-for": ip,
      "x-forwarded-proto": host.includes("localhost") ? "http" : "https",
      cookie: cookie || "",
      ...extraHeaders,
    },
    body: body || {},
    socket: { remoteAddress: "9.9.9.9" },
  };
  const res = makeRes();
  const t0 = performance.now();
  await handler(req, res);
  const ms = performance.now() - t0;
  let jsonBody = null;
  try {
    jsonBody = res.body ? JSON.parse(res.body) : null;
  } catch {
    jsonBody = null;
  }
  return { status: res.statusCode, json: jsonBody, headers: res.headers, ms };
}

function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const median =
    n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const variance =
    sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(n - 1, 1);
  return {
    mean,
    median,
    max: sorted[n - 1],
    stdev: Math.sqrt(variance),
  };
}

async function clearRate(admin) {
  await admin.from("rivieracam_rate_events").delete().gte("id", 0);
}

async function main() {
  console.log("=== Riviera Cam suite (login directo) ===");
  console.log("Entorno API:", SUPABASE_URL);
  console.log("DB esperada: 127.0.0.1:55422 (retas-local)");
  console.log("NOT prod giswxhmjgjepoobdoljb\n");

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  drainSimulatedOutbox();
  await clearRate(admin);
  setNowMsForTests(null);

  // --- DB security ---
  const sql = `
SELECT p.proname, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public' AND p.proname IN (
  'rivieracam_check_sliding_rate_limit',
  'rivieracam_create_login_session',
  'rivieracam_issue_challenge',
  'rivieracam_attempt_challenge',
  'rivieracam_create_session'
);
SELECT c.relname, c.relrowsecurity AS rls,
  (SELECT count(*) FROM pg_policies pol WHERE pol.tablename = c.relname) AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public'
  AND c.relname IN ('rivieracam_challenges','rivieracam_sessions','rivieracam_rate_events');
`;
  const dbCheck = spawnSync(
    "docker",
    ["exec", "-i", "supabase_db_retas-local", "psql", "-U", "postgres", "-d", "postgres", "-c", sql],
    { encoding: "utf8" }
  );
  console.log("--- DB security dump ---\n" + dbCheck.stdout);
  const hasLoginRpc = /rivieracam_create_login_session\s+\|\s+t/i.test(
    dbCheck.stdout
  );
  const rlsOk =
    /rivieracam_sessions\s+\|\s+t\s+\|\s+0/i.test(dbCheck.stdout) &&
    /rivieracam_rate_events\s+\|\s+t\s+\|\s+0/i.test(dbCheck.stdout);
  record(
    "DB RPC login + RLS sin policies",
    "login_session definer + rls",
    hasLoginRpc && rlsOk ? "ok" : "ver dump",
    hasLoginRpc && rlsOk
  );

  const grantCheck = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      "supabase_db_retas-local",
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-tAc",
      `SELECT routine_name||':'||grantee
       FROM information_schema.routine_privileges
       WHERE specific_schema='public'
         AND routine_name = 'rivieracam_create_login_session'
         AND grantee IN ('anon','authenticated','PUBLIC','public');`,
    ],
    { encoding: "utf8" }
  );
  record(
    "RPC login sin EXECUTE anon/auth/public",
    "vacío",
    (grantCheck.stdout || "").trim() || "(vacío)",
    (grantCheck.stdout || "").trim() === ""
  );

  // Peppers: SESSION y RATE (no CODE)
  for (const pepper of ["RIVIERACAM_SESSION_PEPPER", "RIVIERACAM_RATE_PEPPER"]) {
    const saved = process.env[pepper];
    delete process.env[pepper];
    await clearRate(admin);
    const r = await call(requestHandler, {
      body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
      ip: "10.50.0.1",
    });
    process.env[pepper] = saved;
    record(
      `Falla cerrada sin ${pepper}`,
      "503",
      String(r.status),
      r.status === 503
    );
  }
  process.env.RIVIERACAM_SESSION_PEPPER = "local-session-pepper-32chars-min";
  process.env.RIVIERACAM_RATE_PEPPER = "local-rate-pepper-32chars-min!!!";
  await clearRate(admin);

  // Cookie / IP / Origin
  process.env.RIVIERACAM_COOKIE_INSECURE = "1";
  record(
    "COOKIE_INSECURE en loopback",
    "true",
    String(allowInsecureCookie({ headers: { host: "localhost:3000" } })),
    allowInsecureCookie({ headers: { host: "localhost:3000" } }) === true
  );
  record(
    "COOKIE_INSECURE ignorado en preview host",
    "false",
    String(
      allowInsecureCookie({
        headers: { host: "riviera-padel-xxx.vercel.app" },
      })
    ),
    allowInsecureCookie({
      headers: { host: "riviera-padel-xxx.vercel.app" },
    }) === false
  );
  record(
    "IP confiable Vercel ignora XFF/X-Real-IP",
    "1.2.3.4",
    clientIp({
      headers: {
        "x-vercel-forwarded-for": "1.2.3.4",
        "x-forwarded-for": "8.8.8.8",
        "x-real-ip": "9.9.9.9",
      },
      socket: { remoteAddress: "10.0.0.1" },
    }),
    clientIp({
      headers: {
        "x-vercel-forwarded-for": "1.2.3.4",
        "x-forwarded-for": "8.8.8.8",
        "x-real-ip": "9.9.9.9",
      },
      socket: { remoteAddress: "10.0.0.1" },
    }) === "1.2.3.4"
  );

  for (const [name, handler, body] of [
    ["request", requestHandler, { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email }],
    ["verify", verifyHandler, {}],
    ["logout", logoutHandler, {}],
  ]) {
    const r = await call(handler, {
      body,
      origin: "https://evil.example",
      ip: "10.60.0.1",
    });
    record(`Origin ajeno rechazado (${name})`, "403", String(r.status), r.status === 403);
  }

  // Timing identidad
  const cases = [
    { label: "id_inexistente", rivieraId: "RIV-00009999", email: PLAYER_A.email },
    { label: "correo_incorrecto", rivieraId: PLAYER_A.rivieraId, email: "otro@local.test" },
    { label: "cruzado_A_B", rivieraId: PLAYER_A.rivieraId, email: PLAYER_B.email },
  ];
  const timingGroups = {};
  for (const c of cases) {
    const samples = [];
    for (let i = 0; i < 50; i++) {
      await clearRate(admin);
      const r = await call(requestHandler, {
        body: { rivieraId: c.rivieraId, email: c.email },
        ip: `10.70.${cases.indexOf(c)}.${(i % 250) + 1}`,
      });
      if (r.status !== 400 || r.json?.error !== IDENTITY_MSG) {
        throw new Error(`${c.label} unexpected ${r.status} ${JSON.stringify(r.json)}`);
      }
      samples.push(r.ms);
    }
    timingGroups[c.label] = stats(samples);
  }
  assertOutboxEmpty("timing rechazos");
  console.log("\n--- Timing rechazos (50 muestras) ---");
  for (const [k, s] of Object.entries(timingGroups)) {
    console.log(
      `  ${k}: mean=${s.mean.toFixed(1)} median=${s.median.toFixed(1)} max=${s.max.toFixed(1)} stdev=${s.stdev.toFixed(1)}`
    );
  }
  const means = Object.values(timingGroups).map((s) => s.mean);
  record(
    "Timing 50 muestras: sin diferencia sistemática (>80ms)",
    "delta_mean <= 80ms",
    `delta=${(Math.max(...means) - Math.min(...means)).toFixed(1)}`,
    Math.max(...means) - Math.min(...means) <= 80
  );

  await clearRate(admin);
  drainSimulatedOutbox();

  // Login válido un paso
  const okLogin = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.80.0.1",
  });
  record(
    "Match válido → sesión en un paso",
    "200 + displayName + Set-Cookie",
    `${okLogin.status}/${okLogin.json?.displayName}/${Boolean(okLogin.headers["set-cookie"])}`,
    okLogin.status === 200 &&
      okLogin.json?.displayName === PLAYER_A.name &&
      Boolean(okLogin.headers["set-cookie"])
  );
  assertOutboxEmpty("tras login válido");

  const sess = await call(sessionHandler, {
    method: "GET",
    cookie: String(okLogin.headers["set-cookie"] || "").split(";")[0],
    ip: "10.80.0.1",
  });
  record(
    "Cookie de sesión válida",
    "authenticated",
    String(sess.json?.authenticated),
    sess.json?.authenticated === true && sess.json?.displayName === PLAYER_A.name
  );

  // Cruzado rechazado, campos conceptualmente conservados (API no limpia)
  const cross = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_B.email },
    ip: "10.80.0.2",
  });
  record(
    "ID de A + correo de B rechazado",
    `400 ${IDENTITY_MSG}`,
    `${cross.status} ${cross.json?.error}`,
    cross.status === 400 && cross.json?.error === IDENTITY_MSG
  );
  assertOutboxEmpty("tras cruzado");

  // OTP endpoint retirado
  const gone = await call(verifyHandler, {
    body: { challengeId: "x", code: "000000" },
    ip: "10.80.0.3",
  });
  record("Verify OTP retirado", "410", String(gone.status), gone.status === 410);

  // Cero correos en todo el flujo de éxito + fallo
  record(
    "Cero correos en outbox simulado",
    "0",
    String(peekSimulatedOutbox().length),
    peekSimulatedOutbox().length === 0
  );

  // Rate limits issue
  await clearRate(admin);
  const base = nowMs();
  setNowMsForTests(base);
  let blockedAt = -1;
  for (let i = 0; i < 7; i++) {
    setNowMsForTests(base + i * 1000);
    const r = await checkRivieraCamRateLimit(
      admin,
      "issue",
      "10.90.0.1",
      PLAYER_A.rivieraId,
      { nowIso: new Date(base + i * 1000).toISOString() }
    );
    if (!r.allowed && blockedAt < 0) blockedAt = i;
  }
  record(
    "Límite issue 5/ID (reloj)",
    "bloquea en intento 5 (0-index 5)",
    String(blockedAt),
    blockedAt === 5
  );
  setNowMsForTests(base + 15 * 60 * 1000 + 2000);
  const recovered = await checkRivieraCamRateLimit(
    admin,
    "issue",
    "10.90.0.1",
    PLAYER_A.rivieraId,
    { nowIso: new Date(base + 15 * 60 * 1000 + 2000).toISOString() }
  );
  record(
    "Recuperación cupo tras +15m",
    "allowed",
    String(recovered.allowed),
    recovered.allowed === true
  );
  setNowMsForTests(null);

  // Logout
  const cookie = String(okLogin.headers["set-cookie"] || "").split(";")[0];
  const out = await call(logoutHandler, { cookie, ip: "10.80.0.1" });
  record("Logout OK", "200", String(out.status), out.status === 200);

  // Resumen
  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== RESUMEN ${passed} passed / ${failed} failed / ${results.length} total ===`);
  console.log("Correos enviados (outbox simulado):", peekSimulatedOutbox().length);
  if (failed) process.exitCode = 1;
}

function assertOutboxEmpty(label) {
  const n = peekSimulatedOutbox().length;
  if (n !== 0) {
    drainSimulatedOutbox();
    throw new Error(`outbox no vacío en ${label}: ${n}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
