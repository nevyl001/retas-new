const test = require("node:test");
const assert = require("node:assert/strict");
const { missingConfiguration, checkConfiguration } = require("./configuration");
test("configuración incompleta identifica claves sin mostrar valores privados", () => {
  const absent = missingConfiguration({
    RIVIERA_PAYMENTS: "true",
    WALLET_SECRET_BASE64: "fixture",
  });
  assert.ok(absent.includes("RIVIERA_CLIP_VERIFIED"));
  assert.ok(absent.includes("REACT_APP_RIVIERA_RESTRICTED"));
  assert.ok(!absent.includes("WALLET_SECRET_BASE64"));
  assert.ok(!JSON.stringify(absent).includes("fixture"));
  assert.equal(checkConfiguration({ VERCEL_ENV: "preview" }), undefined);
});
