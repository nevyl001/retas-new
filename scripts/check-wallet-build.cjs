const { checkConfiguration } = require("../api/_wallet/configuration");
const { liveReady } = require("../api/_wallet/pilot");
const env = process.env;
if (env.VERCEL_ENV === "production") {
  const missing = checkConfiguration(env);
  if (
    missing.length ||
    (env.RIVIERA_CARD_PUBLIC === "true" &&
      (!liveReady(env) ||
        env.REACT_APP_RIVIERA_MEMBERSHIPS !== "true" ||
        env.REACT_APP_RIVIERA_RESTRICTED !== "true" ||
        Buffer.from(env.WALLET_SECRET_BASE64 || "", "base64").length !== 32))
  ) {
    console.error(
      "Riviera Card · revisar configuración de compilación y servidor antes de promover.",
    );
    process.exitCode = 1;
  } else {
    console.log(
      "Riviera Card · configuración persistente de compilación comprobada",
    );
  }
}
