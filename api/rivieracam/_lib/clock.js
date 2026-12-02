/** Reloj inyectable para pruebas (no afecta producción salvo que se setee). */
let nowMsOverride = null;

function setNowMsForTests(ms) {
  nowMsOverride = typeof ms === "number" ? ms : null;
}

function nowMs() {
  return nowMsOverride == null ? Date.now() : nowMsOverride;
}

function nowDate() {
  return new Date(nowMs());
}

function nowIso() {
  return nowDate().toISOString();
}

module.exports = {
  setNowMsForTests,
  nowMs,
  nowDate,
  nowIso,
};
