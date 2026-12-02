#!/usr/bin/env node
/**
 * Suite repetible Riviera Cam etapa 1 (solo local).
 *
 *   npm run test:rivieracam-local
 *
 * Aborta si SUPABASE_URL no es 127.0.0.1/localhost o contiene la ref de prod.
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
process.env.RIVIERACAM_CODE_PEPPER =
  process.env.RIVIERACAM_CODE_PEPPER || "local-code-pepper-32chars-min!!";
process.env.RIVIERACAM_SESSION_PEPPER =
  process.env.RIVIERACAM_SESSION_PEPPER || "local-session-pepper-32chars-min";
process.env.RIVIERACAM_RATE_PEPPER =
  process.env.RIVIERACAM_RATE_PEPPER || "local-rate-pepper-32chars-min!!!";
process.env.RIVIERACAM_MAIL_MODE = "simulated";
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
const { COOKIE_NAME, buildSessionCookie, allowInsecureCookie } = require("../api/rivieracam/_lib/cookies.js");
const { clientIp } = require("../api/rivieracam/_lib/http.js");
const { setCodeGeneratorForTests } = require("../api/rivieracam/_lib/crypto.js");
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

const results = [];
function record(caso, expected, observed, ok, command) {
  results.push({ caso, expected, observed, ok, command });
  const mark = ok ? "PASS" : "FAIL";
  console.log(`${mark} | ${caso}`);
  if (!ok) console.log(`     expected=${expected} observed=${observed}`);
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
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
  let parsed = {};
  try {
    parsed = JSON.parse(res.body || "{}");
  } catch {
    parsed = { raw: res.body };
  }
  return { status: res.statusCode, headers: res.headers, json: parsed, ms, req };
}

function extractCookie(setCookie) {
  if (!setCookie) return null;
  const m = String(setCookie).match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return m ? decodeURIComponent(m[1]) : null;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const median =
    n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const max = sorted[n - 1];
  const variance =
    sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(n - 1, 1);
  return { mean, median, max, stdev: Math.sqrt(variance), n };
}

async function clearRate(admin) {
  await admin.from("rivieracam_rate_events").delete().gte("id", 0);
}

async function main() {
  console.log("=== Riviera Cam suite ===");
  console.log("Entorno API:", SUPABASE_URL);
  console.log("DB esperada: 127.0.0.1:55422 (retas-local)");
  console.log("NOT prod giswxhmjgjepoobdoljb");

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const CMD = "npm run test:rivieracam-local";

  await clearRate(admin);
  setNowMsForTests(null);
  setCodeGeneratorForTests(null);
  drainSimulatedOutbox();

  // --- Seguridad DB ---
  const sql = `
SELECT
  p.proname,
  p.prosecdef AS security_definer,
  pg_get_function_identity_arguments(p.oid) AS args,
  (SELECT array_agg(privilege_type||':'||grantee::text)
     FROM information_schema.routine_privileges rp
    WHERE rp.routine_name = p.proname
      AND rp.specific_schema='public') AS grants
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname='public'
  AND p.proname IN (
    'rivieracam_check_sliding_rate_limit',
    'rivieracam_attempt_challenge',
    'rivieracam_create_session',
    'rivieracam_issue_challenge'
  );
SELECT c.relname, c.relrowsecurity AS rls,
  (SELECT count(*) FROM pg_policies pol WHERE pol.tablename = c.relname) AS policies
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname='public'
  AND c.relname IN ('rivieracam_challenges','rivieracam_sessions','rivieracam_rate_events');
`;
  const dbCheck = spawnSync(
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
      "-c",
      sql,
    ],
    { encoding: "utf8" }
  );
  console.log("\n--- DB security dump ---\n" + dbCheck.stdout);
  const dbOk =
    dbCheck.status === 0 &&
    (dbCheck.stdout.match(/\|\s*t\s*\|/g) || []).length >= 3 &&
    /rivieracam_challenges\s+\|\s+t\s+\|\s+0/i.test(dbCheck.stdout) &&
    /rivieracam_sessions\s+\|\s+t\s+\|\s+0/i.test(dbCheck.stdout) &&
    /rivieracam_rate_events\s+\|\s+t\s+\|\s+0/i.test(dbCheck.stdout);
  record(
    "DB RPC SECURITY DEFINER + RLS sin policies",
    "definer=t, rls=t, policies=0",
    dbOk ? "ok" : "ver dump",
    dbOk,
    CMD
  );

  // EXECUTE grants: anon/authenticated must not have EXECUTE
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
      `SELECT routine_name||':'||grantee||':'||privilege_type
       FROM information_schema.routine_privileges
       WHERE specific_schema='public'
         AND routine_name IN (
           'rivieracam_check_sliding_rate_limit',
           'rivieracam_attempt_challenge',
           'rivieracam_create_session',
           'rivieracam_issue_challenge'
         )
         AND grantee IN ('anon','authenticated','PUBLIC','public');`,
    ],
    { encoding: "utf8" }
  );
  const badGrants = (grantCheck.stdout || "").trim();
  record(
    "RPC sin EXECUTE para anon/authenticated/public",
    "vacío",
    badGrants || "(vacío)",
    badGrants === "",
    CMD
  );

  // --- Peppers missing ---
  for (const pepper of [
    "RIVIERACAM_CODE_PEPPER",
    "RIVIERACAM_SESSION_PEPPER",
    "RIVIERACAM_RATE_PEPPER",
  ]) {
    const saved = process.env[pepper];
    delete process.env[pepper];
    let status;
    if (pepper === "RIVIERACAM_RATE_PEPPER") {
      const r = await call(requestHandler, {
        body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
        ip: "10.50.0.1",
      });
      status = r.status;
    } else if (pepper === "RIVIERACAM_CODE_PEPPER") {
      // rate pepper present; will fail when hashing code
      process.env.RIVIERACAM_RATE_PEPPER = saved || "local-rate-pepper-32chars-min!!!";
      // ensure rate ok path - need rate pepper set
      await clearRate(admin);
      const r = await call(requestHandler, {
        body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
        ip: "10.50.0.2",
      });
      status = r.status;
      process.env.RIVIERACAM_RATE_PEPPER =
        process.env.RIVIERACAM_RATE_PEPPER || "local-rate-pepper-32chars-min!!!";
    } else {
      // SESSION pepper: request OK + verify debe cerrar en 503 al hashear el token.
      process.env.RIVIERACAM_CODE_PEPPER =
        process.env.RIVIERACAM_CODE_PEPPER || "local-code-pepper-32chars-min!!";
      process.env.RIVIERACAM_RATE_PEPPER =
        process.env.RIVIERACAM_RATE_PEPPER || "local-rate-pepper-32chars-min!!!";
      await clearRate(admin);
      await admin
        .from("rivieracam_challenges")
        .update({ invalidated_at: new Date().toISOString() })
        .eq("riviera_id", PLAYER_A.rivieraId)
        .is("invalidated_at", null);
      setCodeGeneratorForTests(() => "012345");
      const req = await call(requestHandler, {
        body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
        ip: "10.50.0.3",
      });
      const code = drainSimulatedOutbox()[0]?.__code;
      if (req.status !== 200 || !req.json?.challengeId || !code) {
        status = req.status === 503 ? 503 : req.status;
      } else {
        const ver = await call(verifyHandler, {
          body: {
            challengeId: req.json.challengeId,
            code,
            rivieraId: PLAYER_A.rivieraId,
          },
          ip: "10.50.0.3",
        });
        status = ver.status;
      }
      setCodeGeneratorForTests(null);
    }
    process.env[pepper] = saved;
    record(
      `Falla cerrada sin ${pepper}`,
      "503 (o 429 genérico rate)",
      String(status),
      status === 503 || status === 429,
      CMD
    );
  }

  // restore peppers
  process.env.RIVIERACAM_CODE_PEPPER = "local-code-pepper-32chars-min!!";
  process.env.RIVIERACAM_SESSION_PEPPER = "local-session-pepper-32chars-min";
  process.env.RIVIERACAM_RATE_PEPPER = "local-rate-pepper-32chars-min!!!";
  await clearRate(admin);
  drainSimulatedOutbox();

  // --- Cookie insecure solo loopback ---
  const loopReq = { headers: { host: "localhost:3000" } };
  const previewReq = { headers: { host: "riviera-padel-xxx.vercel.app" } };
  process.env.RIVIERACAM_COOKIE_INSECURE = "1";
  record(
    "COOKIE_INSECURE en loopback",
    "true",
    String(allowInsecureCookie(loopReq)),
    allowInsecureCookie(loopReq) === true,
    CMD
  );
  record(
    "COOKIE_INSECURE ignorado en preview host",
    "false",
    String(allowInsecureCookie(previewReq)),
    allowInsecureCookie(previewReq) === false,
    CMD
  );
  const previewCookie = buildSessionCookie("tok", new Date(Date.now() + 3600e3).toISOString(), {
    req: previewReq,
  });
  record(
    "Preview cookie siempre Secure",
    "incluye Secure",
    previewCookie.includes("Secure") ? "Secure" : "sin Secure",
    /Secure/i.test(previewCookie) &&
      /HttpOnly/i.test(previewCookie) &&
      /SameSite=Lax/i.test(previewCookie) &&
      /Path=\//i.test(previewCookie) &&
      !/Domain=/i.test(previewCookie),
    CMD
  );

  // --- IP: spoofed headers no ganan a Vercel ---
  process.env.VERCEL = "1";
  const spoofIp = clientIp({
    headers: {
      "x-vercel-forwarded-for": "1.2.3.4",
      "x-forwarded-for": "8.8.8.8",
      "x-real-ip": "9.9.9.9",
    },
    socket: { remoteAddress: "10.0.0.1" },
  });
  record(
    "IP confiable Vercel ignora XFF/X-Real-IP",
    "1.2.3.4",
    spoofIp,
    spoofIp === "1.2.3.4",
    CMD
  );
  delete process.env.VERCEL;
  const localSpoof = clientIp({
    headers: {
      "x-forwarded-for": "8.8.8.8",
      "x-real-ip": "9.9.9.9",
    },
    socket: { remoteAddress: "127.0.0.1" },
  });
  record(
    "Local ignora XFF/X-Real-IP falsos",
    "127.0.0.1",
    localSpoof,
    localSpoof === "127.0.0.1",
    CMD
  );

  // --- Origin ajeno ---
  for (const [name, handler, body] of [
    ["request", requestHandler, { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email }],
    ["verify", verifyHandler, { challengeId: "x", code: "000000", rivieraId: PLAYER_A.rivieraId }],
    ["logout", logoutHandler, {}],
  ]) {
    const r = await call(handler, {
      body,
      origin: "https://evil.example",
      ip: "10.60.0.1",
    });
    record(
      `Origin ajeno rechazado (${name})`,
      "403",
      String(r.status),
      r.status === 403,
      CMD
    );
  }

  // --- Timing 50 samples ---
  const cases = [
    { label: "id_inexistente", rivieraId: "RIV-00009999", email: PLAYER_A.email },
    { label: "correo_incorrecto", rivieraId: PLAYER_A.rivieraId, email: "otro@local.test" },
    { label: "cruzado_A_B", rivieraId: PLAYER_A.rivieraId, email: PLAYER_B.email },
  ];
  const timingGroups = {};
  for (const c of cases) {
    const samples = [];
    for (let i = 0; i < 50; i++) {
      // Limpia cupos para medir el camino de rechazo de identidad, no el rate limit.
      await clearRate(admin);
      const r = await call(requestHandler, {
        body: { rivieraId: c.rivieraId, email: c.email },
        ip: `10.70.${cases.indexOf(c)}.${(i % 250) + 1}`,
      });
      if (r.status !== 400) {
        throw new Error(
          `${c.label} status ${r.status} body=${JSON.stringify(r.json)}`
        );
      }
      if (
        r.json.error !==
        "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro"
      ) {
        throw new Error(`${c.label} bad message`);
      }
      samples.push(r.ms);
    }
    timingGroups[c.label] = stats(samples);
  }
  assert(peekSimulatedOutbox().length === 0, "sin envío en rechazos");
  console.log("\n--- Timing rechazos (50 muestras) ---");
  for (const [k, s] of Object.entries(timingGroups)) {
    console.log(
      `  ${k}: mean=${s.mean.toFixed(1)} median=${s.median.toFixed(1)} max=${s.max.toFixed(1)} stdev=${s.stdev.toFixed(1)}`
    );
  }
  const means = Object.values(timingGroups).map((s) => s.mean);
  const maxMean = Math.max(...means);
  const minMean = Math.min(...means);
  const systematic = maxMean - minMean > 80;
  record(
    "Timing 50 muestras: sin diferencia sistemática (>80ms entre medias)",
    "delta_mean <= 80ms",
    `delta=${(maxMean - minMean).toFixed(1)}`,
    !systematic,
    CMD
  );

  await clearRate(admin);

  // --- Código con cero inicial determinista ---
  setCodeGeneratorForTests(() => "012345");
  const reqZero = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.80.0.1",
  });
  const mailZero = drainSimulatedOutbox()[0];
  record(
    "Código con cero inicial forzado",
    "012345",
    mailZero?.__code || "?",
    mailZero?.__code === "012345",
    CMD
  );
  const chZero = reqZero.json.challengeId;

  // verify ok once
  const verZero = await call(verifyHandler, {
    body: { challengeId: chZero, code: "012345", rivieraId: PLAYER_A.rivieraId },
    ip: "10.80.0.1",
  });
  record(
    "Verify código zero-padded",
    "200 + nombre A",
    `${verZero.status}/${verZero.json.displayName}`,
    verZero.status === 200 && verZero.json.displayName === PLAYER_A.name,
    CMD
  );
  const tokenA = extractCookie(verZero.headers["set-cookie"]);

  // reused
  const reused = await call(verifyHandler, {
    body: { challengeId: chZero, code: "012345", rivieraId: PLAYER_A.rivieraId },
    ip: "10.80.0.1",
  });
  record("Código reutilizado falla", "400", String(reused.status), reused.status === 400, CMD);

  // other challenge code
  setCodeGeneratorForTests(() => "065432");
  await clearRate(admin);
  // advance clock >60s for resend on A - use player B instead
  const reqB = await call(requestHandler, {
    body: { rivieraId: PLAYER_B.rivieraId, email: PLAYER_B.email },
    ip: "10.80.0.2",
  });
  const codeB = drainSimulatedOutbox()[0].__code;
  const wrongChallenge = await call(verifyHandler, {
    body: {
      challengeId: reqB.json.challengeId,
      code: "012345",
      rivieraId: PLAYER_B.rivieraId,
    },
    ip: "10.80.0.2",
  });
  record(
    "Código de otro desafío falla",
    "400",
    String(wrongChallenge.status),
    wrongChallenge.status === 400,
    CMD
  );

  // expired: set expires_at in past
  setCodeGeneratorForTests(() => "011111");
  await clearRate(admin);
  // need fresh player - invalidate B's remaining by using new request after clearing sent gap via DB
  await admin
    .from("rivieracam_challenges")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("riviera_id", PLAYER_B.rivieraId)
    .is("invalidated_at", null);
  const reqExp = await call(requestHandler, {
    body: { rivieraId: PLAYER_B.rivieraId, email: PLAYER_B.email },
    ip: "10.80.0.3",
  });
  const codeExp = drainSimulatedOutbox()[0].__code;
  await admin
    .from("rivieracam_challenges")
    .update({
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .eq("public_id", reqExp.json.challengeId);
  const verExp = await call(verifyHandler, {
    body: {
      challengeId: reqExp.json.challengeId,
      code: codeExp,
      rivieraId: PLAYER_B.rivieraId,
    },
    ip: "10.80.0.3",
  });
  record(
    "Código vencido (expires_at -1min en DB)",
    "400",
    String(verExp.status),
    verExp.status === 400,
    CMD
  );

  // fifth failure then correct
  setCodeGeneratorForTests(() => "022222");
  await clearRate(admin);
  await admin
    .from("rivieracam_challenges")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("riviera_id", PLAYER_B.rivieraId)
    .is("invalidated_at", null);
  const reqFail = await call(requestHandler, {
    body: { rivieraId: PLAYER_B.rivieraId, email: PLAYER_B.email },
    ip: "10.80.0.4",
  });
  const realCode = drainSimulatedOutbox()[0].__code;
  for (let i = 0; i < 5; i++) {
    await call(verifyHandler, {
      body: {
        challengeId: reqFail.json.challengeId,
        code: "000000",
        rivieraId: PLAYER_B.rivieraId,
      },
      ip: "10.80.0.4",
    });
  }
  const after5 = await call(verifyHandler, {
    body: {
      challengeId: reqFail.json.challengeId,
      code: realCode,
      rivieraId: PLAYER_B.rivieraId,
    },
    ip: "10.80.0.4",
  });
  record(
    "Tras 5º fallo el correcto también falla",
    "400",
    String(after5.status),
    after5.status === 400,
    CMD
  );

  // resend <60s
  setCodeGeneratorForTests(() => "033333");
  await clearRate(admin);
  await admin
    .from("rivieracam_challenges")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("riviera_id", PLAYER_A.rivieraId)
    .is("invalidated_at", null);
  const r1 = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.80.0.5",
  });
  const code1 = drainSimulatedOutbox()[0].__code;
  const r1b = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.80.0.5",
  });
  record("Reenvío <60s", "429", String(r1b.status), r1b.status === 429, CMD);

  // resend after 60s via clock + last_sent_at backdate
  await admin
    .from("rivieracam_challenges")
    .update({
      last_sent_at: new Date(Date.now() - 61_000).toISOString(),
    })
    .eq("public_id", r1.json.challengeId);
  setCodeGeneratorForTests(() => "044444");
  const r2 = await call(requestHandler, {
    body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
    ip: "10.80.0.5",
  });
  const code2 = drainSimulatedOutbox()[0]?.__code;
  const oldStill = await call(verifyHandler, {
    body: {
      challengeId: r1.json.challengeId,
      code: code1,
      rivieraId: PLAYER_A.rivieraId,
    },
    ip: "10.80.0.5",
  });
  record(
    "Tras >60s reenvío invalida código anterior",
    "400 para código viejo",
    String(oldStill.status),
    oldStill.status === 400 && r2.status === 200 && code2 === "044444",
    CMD
  );

  // double request concurrent
  setCodeGeneratorForTests(() => "055555");
  await clearRate(admin);
  await admin
    .from("rivieracam_challenges")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("riviera_id", PLAYER_A.rivieraId)
    .is("invalidated_at", null);
  // backdate any leftover
  const [d1, d2] = await Promise.all([
    call(requestHandler, {
      body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
      ip: "10.80.0.6",
    }),
    call(requestHandler, {
      body: { rivieraId: PLAYER_A.rivieraId, email: PLAYER_A.email },
      ip: "10.80.0.6",
    }),
  ]);
  const active = await admin
    .from("rivieracam_challenges")
    .select("public_id")
    .eq("riviera_id", PLAYER_A.rivieraId)
    .is("invalidated_at", null)
    .is("consumed_at", null);
  record(
    "Doble envío concurrente: ≤1 desafío activo",
    "<=1",
    String(active.data?.length),
    (active.data?.length || 0) <= 1,
    CMD
  );
  drainSimulatedOutbox();

  // concurrent verify → one session
  setCodeGeneratorForTests(() => "066666");
  await clearRate(admin);
  await admin
    .from("rivieracam_challenges")
    .update({ invalidated_at: new Date().toISOString() })
    .eq("riviera_id", PLAYER_B.rivieraId)
    .is("invalidated_at", null);
  const reqC = await call(requestHandler, {
    body: { rivieraId: PLAYER_B.rivieraId, email: PLAYER_B.email },
    ip: "10.80.0.7",
  });
  const codeC = drainSimulatedOutbox()[0].__code;
  const chId = reqC.json.challengeId;
  const [v1, v2] = await Promise.all([
    call(verifyHandler, {
      body: { challengeId: chId, code: codeC, rivieraId: PLAYER_B.rivieraId },
      ip: "10.80.0.7",
    }),
    call(verifyHandler, {
      body: { challengeId: chId, code: codeC, rivieraId: PLAYER_B.rivieraId },
      ip: "10.80.0.7",
    }),
  ]);
  const { data: chRow } = await admin
    .from("rivieracam_challenges")
    .select("id")
    .eq("public_id", chId)
    .maybeSingle();
  const { data: sessions } = await admin
    .from("rivieracam_sessions")
    .select("id")
    .eq("challenge_id", chRow.id);
  record(
    "Dos verifies simultáneos → 1 sesión",
    "1 sesión; statuses 200/409|400",
    `sessions=${sessions?.length} s=${v1.status}/${v2.status}`,
    sessions?.length === 1 &&
      [v1.status, v2.status].includes(200) &&
      [v1.status, v2.status].some((s) => s === 200),
    CMD
  );

  // --- Rate limits with controlled clock ---
  await clearRate(admin);
  const base = Date.parse("2026-01-01T12:00:00.000Z");
  // issue: 5 per ID
  let allowed = 0;
  let blocked = 0;
  for (let i = 0; i < 7; i++) {
    setNowMsForTests(base + i * 1000);
    const r = await checkRivieraCamRateLimit(
      admin,
      "issue",
      "10.90.0.1",
      "RIV-00000901",
      { nowIso: new Date(base + i * 1000).toISOString() }
    );
    if (r.allowed) allowed++;
    else blocked++;
  }
  record(
    "Límite issue 5/ID (reloj controlado)",
    "5 allowed, 2 blocked",
    `${allowed}/${blocked}`,
    allowed === 5 && blocked === 2,
    CMD
  );

  // recovery after 15m
  setNowMsForTests(base + 15 * 60 * 1000 + 2000);
  const recovered = await checkRivieraCamRateLimit(
    admin,
    "issue",
    "10.90.0.1",
    "RIV-00000901",
    { nowIso: new Date(base + 15 * 60 * 1000 + 2000).toISOString() }
  );
  record(
    "Recuperación cupo ID tras +15m",
    "allowed",
    String(recovered.allowed),
    recovered.allowed === true,
    CMD
  );

  // concurrent rate limit same IP
  await clearRate(admin);
  setNowMsForTests(base);
  const concurrent = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      checkRivieraCamRateLimit(admin, "issue", "10.91.0.1", `RIV-00000${900 + i}`, {
        nowIso: new Date(base).toISOString(),
      })
    )
  );
  const concAllowed = concurrent.filter((r) => r.allowed).length;
  record(
    "Concurrencia issue 10/IP (12 paralelas)",
    "exactamente 10 allowed",
    String(concAllowed),
    concAllowed === 10,
    CMD
  );

  // invalid IDs count
  await clearRate(admin);
  let invAllowed = 0;
  for (let i = 0; i < 6; i++) {
    const r = await checkRivieraCamRateLimit(
      admin,
      "issue",
      `10.92.0.${i}`,
      "RIV-BAD",
      { nowIso: new Date(base + i * 1000).toISOString() }
    );
    if (r.allowed) invAllowed++;
  }
  record(
    "IDs malformados cuentan en límite ID (tope 5)",
    "5 allowed de 6",
    String(invAllowed),
    invAllowed === 5,
    CMD
  );

  // rejected attempts not recorded: at limit, call again, count unchanged
  await clearRate(admin);
  for (let i = 0; i < 5; i++) {
    await checkRivieraCamRateLimit(admin, "issue", "10.93.0.1", "RIV-00000902", {
      nowIso: new Date(base + i * 1000).toISOString(),
    });
  }
  const { count: beforeBlock } = await admin
    .from("rivieracam_rate_events")
    .select("*", { count: "exact", head: true });
  await checkRivieraCamRateLimit(admin, "issue", "10.93.0.1", "RIV-00000902", {
    nowIso: new Date(base + 10_000).toISOString(),
  });
  const { count: afterBlock } = await admin
    .from("rivieracam_rate_events")
    .select("*", { count: "exact", head: true });
  record(
    "Rechazo rate no registra evento",
    "count igual",
    `${beforeBlock}->${afterBlock}`,
    beforeBlock === afterBlock,
    CMD
  );

  // RPC fail closed: bad rpc name simulation via missing function call
  const failClosed = await admin.rpc("rivieracam_check_sliding_rate_limit", {
    p_ip_bucket_hmac: null,
    p_id_bucket_hmac: null,
    p_ip_max: 1,
    p_id_max: 1,
    p_window_seconds: 900,
  });
  // null buckets → allowed false from function itself
  record(
    "RPC con buckets null → blocked",
    "allowed false",
    JSON.stringify(failClosed.data),
    failClosed.data?.allowed === false,
    CMD
  );

  // issue vs verify independent counters
  await clearRate(admin);
  for (let i = 0; i < 5; i++) {
    await checkRivieraCamRateLimit(admin, "issue", "10.94.0.1", "RIV-00000901", {
      nowIso: new Date(base + i * 1000).toISOString(),
    });
  }
  const verifyStill = await checkRivieraCamRateLimit(
    admin,
    "verify",
    "10.94.0.1",
    "RIV-00000901",
    { nowIso: new Date(base + 20_000).toISOString() }
  );
  record(
    "Contadores issue/verify independientes",
    "verify allowed tras issue al tope",
    String(verifyStill.allowed),
    verifyStill.allowed === true,
    CMD
  );

  // same ID different IPs
  await clearRate(admin);
  let idAcrossIps = 0;
  for (let i = 0; i < 6; i++) {
    const r = await checkRivieraCamRateLimit(
      admin,
      "issue",
      `10.95.0.${i}`,
      "RIV-00000901",
      { nowIso: new Date(base + i * 1000).toISOString() }
    );
    if (r.allowed) idAcrossIps++;
  }
  record(
    "Mismo ID desde IPs distintas respeta tope ID=5",
    "5",
    String(idAcrossIps),
    idAcrossIps === 5,
    CMD
  );

  // same IP different IDs — IP tope 10
  await clearRate(admin);
  let ipAcrossIds = 0;
  for (let i = 0; i < 12; i++) {
    const r = await checkRivieraCamRateLimit(
      admin,
      "issue",
      "10.96.0.1",
      `RIV-0000${1000 + i}`,
      { nowIso: new Date(base + i * 1000).toISOString() }
    );
    if (r.allowed) ipAcrossIds++;
  }
  record(
    "Misma IP con IDs distintos respeta tope IP=10",
    "10",
    String(ipAcrossIds),
    ipAcrossIds === 10,
    CMD
  );

  // window edges: fill 5 at t0, at t0+14m still blocked, at t0+15m+1s allowed
  await clearRate(admin);
  const t0 = Date.parse("2026-06-01T10:00:00.000Z");
  for (let i = 0; i < 5; i++) {
    await checkRivieraCamRateLimit(admin, "issue", "10.97.0.1", "RIV-00000901", {
      nowIso: new Date(t0 + i * 1000).toISOString(),
    });
  }
  const edgeBlock = await checkRivieraCamRateLimit(
    admin,
    "issue",
    "10.97.0.1",
    "RIV-00000901",
    { nowIso: new Date(t0 + 14 * 60 * 1000).toISOString() }
  );
  const edgeOk = await checkRivieraCamRateLimit(
    admin,
    "issue",
    "10.97.0.1",
    "RIV-00000901",
    { nowIso: new Date(t0 + 15 * 60 * 1000 + 2000).toISOString() }
  );
  record(
    "Ventana 15m: bloqueo a +14m y recovery a +15m2s",
    "block then allow",
    `${edgeBlock.allowed}/${edgeOk.allowed}`,
    edgeBlock.allowed === false && edgeOk.allowed === true,
    CMD
  );

  // session 24h via DB expires_at
  if (tokenA) {
    const tokenHmac = require("../api/rivieracam/_lib/crypto.js").hashSessionToken(
      tokenA
    );
    await admin
      .from("rivieracam_sessions")
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq("token_hmac", tokenHmac);
    setNowMsForTests(null);
    const sessExp = await call(sessionHandler, {
      method: "GET",
      cookie: `${COOKIE_NAME}=${encodeURIComponent(tokenA)}`,
    });
    record(
      "Sesión 24h vencida (expires_at ajustado en DB)",
      "authenticated false",
      String(sessExp.json.authenticated),
      sessExp.json.authenticated === false,
      CMD
    );
  } else {
    record("Sesión 24h vencida", "authenticated false", "sin token", false, CMD);
  }

  // plaintext code not in DB
  const { data: hmacRows } = await admin
    .from("rivieracam_challenges")
    .select("code_hmac")
    .eq("riviera_id", PLAYER_A.rivieraId)
    .limit(5);
  const noPlain = (hmacRows || []).every(
    (r) => r.code_hmac && r.code_hmac.length === 64 && !/^\d{6}$/.test(r.code_hmac)
  );
  record(
    "DB sin código en claro (solo HMAC hex)",
    "hmac 64 hex",
    noPlain ? "ok" : "leak?",
    noPlain,
    CMD
  );

  setNowMsForTests(null);
  setCodeGeneratorForTests(null);

  const passed = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n=== RESUMEN ${passed} passed / ${failed} failed / ${results.length} total ===`);
  console.log("Modo correo: simulated");
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error("SUITE ERROR", e);
  process.exit(1);
});
