// Comprobación local previa al piloto. No carga .env, no usa la red y no muestra valores.
const { pilotReady, participants } = require("../api/_wallet/pilot");
const { createPrivateKey, X509Certificate } = require("node:crypto");
const { existsSync } = require("node:fs");
const { resolve } = require("node:path");
const { isProductionSupabaseRef } = require("../api/rivieracam/_lib/env");

function supabaseKey(key, role, ref) {
  const prefix = role === "anon" ? "sb_publishable_" : "sb_secret_";
  if (key?.startsWith(prefix)) return key.length >= prefix.length + 20;
  // Solo inspección local de metadatos JWT. El proyecto debe confirmar su validez.
  if (key?.split(".").length !== 3) return false;
  const claims = JSON.parse(Buffer.from(key.split(".")[1], "base64url"));
  return (
    claims.role === role &&
    claims.ref === ref &&
    (!claims.exp || claims.exp > Date.now() / 1000)
  );
}

function preflight(env, provider, expectedOrigin, expectedRef) {
  const errors = [];
  function check(message, test) {
    try {
      if (test()) return;
    } catch {
      // No propagar excepciones de análisis de claves, URL ni JSON.
    }
    errors.push(message);
  }
  if (
    env.WALLET_PILOT_PROJECT_REF ||
    env.WALLET_PILOT_IDS ||
    env.REACT_APP_RIVIERA_WALLET_PILOT === "true"
  ) {
    check(
      "Proyecto y lista de participantes del piloto",
      () => pilotReady(env) && participants(env).length > 0,
    );
  }
  const asset = (name) => existsSync(resolve(__dirname, "../public", name));
  const bytes = (name) => Buffer.from(env[name], "base64");
  check("Indica apple, google o both", () =>
    ["apple", "google", "both"].includes(provider),
  );
  check(
    "No se admite un entorno de producción",
    () =>
      env.VERCEL_ENV !== "production" && !isProductionSupabaseRef(expectedRef),
  );
  check(
    "Origen de pruebas HTTPS distinto del sitio público y coincidente con WALLET_ORIGIN",
    () => {
      const u = new URL(expectedOrigin);
      return (
        u.origin === expectedOrigin &&
        expectedOrigin === env.WALLET_ORIGIN &&
        u.protocol === "https:" &&
        ![
          "rivieraopen.com",
          "www.rivieraopen.com",
          "appriviera.rivieraopen.com",
        ].includes(u.hostname)
      );
    },
  );
  check(
    "Referencia de pruebas y URL de Supabase idénticas en cliente y servidor",
    () =>
      /^[a-z0-9]{20}$/.test(expectedRef) &&
      env.SUPABASE_URL === "https://" + expectedRef + ".supabase.co" &&
      env.SUPABASE_URL === env.REACT_APP_SUPABASE_URL,
  );
  check("REACT_APP_SUPABASE_ANON_KEY pública del proyecto de pruebas", () =>
    supabaseKey(env.REACT_APP_SUPABASE_ANON_KEY, "anon", expectedRef),
  );
  check("SUPABASE_SERVICE_ROLE_KEY del servidor de pruebas", () =>
    supabaseKey(env.SUPABASE_SERVICE_ROLE_KEY, "service_role", expectedRef),
  );
  const privateNames = [
    "SUPABASE_SERVICE_ROLE_KEY",
    "WALLET_SECRET_BASE64",
    "WALLET_WORKER_SECRET",
    "GOOGLE_WALLET_ACCOUNT_BASE64",
    "APPLE_WALLET_KEY_BASE64",
    "APPLE_WALLET_KEY_PASSWORD",
  ];
  check(
    "Retirar secretos del entorno público de CRA",
    () =>
      !Object.entries(env).some(
        ([k, v]) =>
          k.startsWith("REACT_APP_") &&
          v &&
          (privateNames.includes(k.slice(10)) ||
            v.startsWith("sb_secret_") ||
            privateNames.some((n) => env[n] && v === env[n])),
      ),
  );
  check(
    "Revisar con ambas banderas apagadas antes de activar el piloto",
    () =>
      (env.WALLET_MODE ?? "off") === "off" &&
      (env.REACT_APP_RIVIERA_WALLET ?? "false") === "false",
  );
  check("WALLET_SECRET_BASE64 canónico de 32 bytes", () => {
    const b = bytes("WALLET_SECRET_BASE64");
    return b.length === 32 && b.toString("base64") === env.WALLET_SECRET_BASE64;
  });
  check(
    "WALLET_WORKER_SECRET independiente de 32 caracteres o más",
    () =>
      env.WALLET_WORKER_SECRET?.length >= 32 &&
      !/\s/.test(env.WALLET_WORKER_SECRET) &&
      env.WALLET_WORKER_SECRET !== env.WALLET_SECRET_BASE64 &&
      env.WALLET_WORKER_SECRET !== env.SUPABASE_SERVICE_ROLE_KEY,
  );
  check("WALLET_WORKER_BATCHES entre 1 y 50", () =>
    /^(?:[1-9]|[1-4]\d|50)$/.test(env.WALLET_WORKER_BATCHES ?? "1"),
  );
  check(
    "Recursos originales de Riviera Open",
    () => asset("riviera-open-isotipo-white.png") && asset("icon-192x192.png"),
  );
  if (provider === "apple" || provider === "both") {
    check("Distintivo autorizado public/wallet/apple.svg", () =>
      asset("wallet/apple.svg"),
    );
    check(
      "Apple: certificado PEM, UID, equipo, clave, vigencia y firma del intermedio WWDR",
      () => {
        const cert = new X509Certificate(bytes("APPLE_WALLET_CERT_BASE64"));
        const wwdr = new X509Certificate(bytes("APPLE_WALLET_WWDR_BASE64"));
        const key = createPrivateKey({
          key: bytes("APPLE_WALLET_KEY_BASE64"),
          passphrase: env.APPLE_WALLET_KEY_PASSWORD,
        });
        const fields = cert.subject.split("\n");
        return (
          /^pass\.[\w.-]+$/.test(env.APPLE_WALLET_PASS_TYPE) &&
          fields.includes("UID=" + env.APPLE_WALLET_PASS_TYPE) &&
          fields.includes("OU=" + env.APPLE_WALLET_TEAM_ID) &&
          cert.checkPrivateKey(key) &&
          wwdr.ca &&
          cert.checkIssued(wwdr) &&
          cert.verify(wwdr.publicKey) &&
          [cert, wwdr].every(
            (c) =>
              Date.parse(c.validFrom) <= Date.now() &&
              Date.now() < Date.parse(c.validTo),
          )
        );
      },
    );
  }
  if (provider === "google" || provider === "both") {
    check("Distintivo public/wallet/google.svg", () =>
      asset("wallet/google.svg"),
    );
    check("GOOGLE_WALLET_ISSUER_ID numérico", () =>
      /^\d+$/.test(env.GOOGLE_WALLET_ISSUER_ID),
    );
    check(
      "GOOGLE_WALLET_ACCOUNT_BASE64 con cuenta de servicio y clave RSA",
      () => {
        const account = JSON.parse(bytes("GOOGLE_WALLET_ACCOUNT_BASE64"));
        return (
          account.type === "service_account" &&
          account.private_key_id &&
          /@[\w.-]+\.gserviceaccount\.com$/.test(account.client_email) &&
          createPrivateKey(account.private_key).asymmetricKeyType === "rsa"
        );
      },
    );
  }
  return errors;
}
if (require.main === module) {
  const failures = preflight(process.env, ...process.argv.slice(2));
  for (const reason of failures) console.error("Pendiente · " + reason);
  if (failures.length) process.exitCode = 1;
  else
    process.stdout.write(
      "Validación local correcta. Faltan permisos, red, revisión del emisor y dispositivos.\n",
    );
}
module.exports = { preflight };
