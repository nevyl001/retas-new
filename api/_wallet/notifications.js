// Contrato para el futuro consumidor de cambios aceptados. No envía notificaciones.
function digest({
  before,
  after,
  events = [],
  preferences = {},
  supported = [],
}) {
  if (!after || !preferences.enabled) return [];
  const allowed = new Set(
    supported.filter((type) => preferences[type] === true),
  );
  const notices = new Map();
  function add(type, key, details = {}) {
    if (allowed.has(type)) notices.set(type + ":" + key, { type, ...details });
  }
  if (before && before.rid === after.rid) {
    const position = (s) => (/^#\d+$/.test(s) ? Number(s.slice(1)) : null);
    const prior = position(before.ranking),
      current = position(after.ranking);
    if (current && prior && prior !== current)
      add("national", "current", { current, prior });
    if (after.level && after.level !== before.level)
      add("level", "current", { value: after.level });
    if (after.category && after.category !== before.category)
      add("category", "current", { value: after.category });
    for (const club of after.clubs || []) {
      const matches = (before.clubs || []).filter((c) => c.name === club.name);
      if (
        matches.length === 1 &&
        club.position > 0 &&
        matches[0].position > club.position
      )
        add("club", club.name, {
          name: club.name,
          current: club.position,
          prior: matches[0].position,
        });
    }
  }
  // El lote se entrega ya limitado al titular. Excluir bajas antes de agrupar.
  const voided = new Set(
    events.filter((e) => e.operation === "void").map((e) => e.visit),
  );
  for (const e of events) {
    if (e.operation === "confirm" && e.visit && !voided.has(e.visit))
      add("visit", e.club, { club: e.club });
    if (
      preferences.promotionalConsent === true &&
      ["benefit", "event"].includes(e.operation)
    )
      add(e.operation, e.id, { id: e.id });
  }
  return Array.from(notices.values());
}
module.exports = { digest };

// Solo preparar el mensaje. El envío requiere un destinatario ya verificado,
// consentimiento y configuración privada en el futuro consumidor de avisos.
function renewalEmail(state, verifiedEmail, consent) {
  const {
    resolveResendFrom,
    resendApiKeyConfigured,
  } = require("../rivieracam/_lib/mail");
  if (
    process.env.RIVIERA_NOTICES !== "true" ||
    process.env.RIVIERA_NOTICE_MAIL !== "true" ||
    !resendApiKeyConfigured() ||
    consent !== true ||
    !verifiedEmail ||
    state.gift ||
    !state.paidEnd ||
    state.plan !== "BLACK" ||
    state.pending
  )
    return null;
  const end = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Mexico_City",
  }).format(new Date(state.paidEnd));
  const days = (Date.parse(end) - Date.parse(state.today)) / 86400000;
  if (![5, 1, 0].includes(days)) return null;
  const when = days === 5 ? "en 5 días" : days === 1 ? "en 1 día" : "hoy";
  return {
    from: resolveResendFrom(),
    to: [verifiedEmail],
    subject: "Vigencia de Riviera Black",
    text:
      "Tu membresía Riviera Black vence " +
      when +
      ". Renueva desde tu credencial para seguir disfrutando de tus beneficios.",
  };
}
module.exports.renewalEmail = renewalEmail;
