const { check } = require("./core");

const PERK_TYPES = Object.freeze({
  courtesy: "Cortesía",
  waitlist_priority: "Prioridad en lista",
  balls_warmup: "Bola y calentamiento",
  early_access: "Acceso anticipado",
  alliance: "Alianza",
});

const PERK_ELIGIBILITY = Object.freeze({
  BLACK: "Solo RIVIERA BLACK",
  ALL: "Todos · ESSENTIAL y BLACK",
});

const INBOX_MAX_LENGTH = 360;
const BENEFIT_TERMS_MAX_LENGTH = 1000;
const MAX_LABEL_LENGTH = 48;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEADER_RE =
  /^\[ROPERK\|([a-z_]+)\|(BLACK|ALL)\|(\d{4}-\d{2}-\d{2})\|([^|[\]\r\n]{1,48})\](?:\r?\n)?([\s\S]*)$/;

function isValidIsoDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function localMexicoDate(now = Date.now()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Mexico_City",
  }).format(new Date(now));
}

function sanitizeLabel(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[|[\]\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validatePerk(raw) {
  check(raw && typeof raw === "object" && !Array.isArray(raw));
  const type = typeof raw.type === "string" ? raw.type.trim() : "";
  const eligibility =
    typeof raw.eligibility === "string" ? raw.eligibility.trim().toUpperCase() : "";
  const until = typeof raw.until === "string" ? raw.until.trim() : "";
  const label = sanitizeLabel(raw.label);

  check(Object.prototype.hasOwnProperty.call(PERK_TYPES, type));
  check(Object.prototype.hasOwnProperty.call(PERK_ELIGIBILITY, eligibility));
  check(isValidIsoDate(until));
  check(label.length >= 2 && label.length <= MAX_LABEL_LENGTH);

  return { type, eligibility, until, label };
}

function buildHeader(perk) {
  return `[ROPERK|${perk.type}|${perk.eligibility}|${perk.until}|${perk.label}]`;
}

function encodeInboxPerkMessage(rawPerk, rawMessage) {
  const message = typeof rawMessage === "string" ? rawMessage.trim() : "";
  check(message.length >= 1 && message.length <= INBOX_MAX_LENGTH);
  if (!rawPerk) return message;
  const perk = validatePerk(rawPerk);
  const encoded = `${buildHeader(perk)}\n${message}`;
  check(encoded.length <= INBOX_MAX_LENGTH);
  return encoded;
}

function decoratePerk(parsed, { plan = "ID", now = Date.now() } = {}) {
  const today = localMexicoDate(now);
  const expired = parsed.until < today;
  const normalizedPlan = plan === "BLACK" ? "BLACK" : "ID";
  const unlocked =
    !expired && (parsed.eligibility === "ALL" || normalizedPlan === "BLACK");
  return {
    ...parsed,
    typeLabel: PERK_TYPES[parsed.type],
    eligibilityLabel: PERK_ELIGIBILITY[parsed.eligibility],
    expired,
    unlocked,
  };
}

function hasPerkHeader(text) {
  return typeof text === "string" && text.startsWith("[ROPERK|");
}

function parsePerkHeader(rawText, options = {}) {
  if (typeof rawText !== "string") return { text: "", perk: null };
  const match = rawText.match(HEADER_RE);
  if (!match) return { text: rawText, perk: null };
  const [, type, eligibility, until, label, rest] = match;
  if (
    !Object.prototype.hasOwnProperty.call(PERK_TYPES, type) ||
    !Object.prototype.hasOwnProperty.call(PERK_ELIGIBILITY, eligibility) ||
    !isValidIsoDate(until)
  ) {
    return { text: rawText, perk: null };
  }
  return {
    text: rest.trim(),
    perk: decoratePerk({ type, eligibility, until, label: label.trim() }, options),
  };
}

function parseInboxPerkMessage(rawBody, options = {}) {
  const { text, perk } = parsePerkHeader(rawBody, options);
  return { body: text, perk };
}

function formatInboxEmailBody(rawBody) {
  const { text, perk } = parsePerkHeader(rawBody);
  if (!perk) return text;
  const parts = [
    `Beneficio: ${perk.label} (${perk.typeLabel})`,
    `Elegibilidad: ${perk.eligibilityLabel}`,
    `Vigencia: hasta ${perk.until}`,
  ];
  return `${parts.join(" · ")}\n\n${text}`;
}

function encodeBenefitPerkTerms(rawPerk, rawTerms) {
  const terms = typeof rawTerms === "string" ? rawTerms.trim() : "";
  check(terms.length >= 1 && terms.length <= BENEFIT_TERMS_MAX_LENGTH);
  if (!rawPerk) return terms;
  const perk = validatePerk(rawPerk);
  const encoded = `${buildHeader(perk)}\n${terms}`;
  check(encoded.length <= BENEFIT_TERMS_MAX_LENGTH);
  return encoded;
}

function inferPerkTypeFromKind(kind, category) {
  if (kind === "early") return "early_access";
  if (kind === "experience" || category === "Patrocinadores" || category === "Clubes aliados") {
    return "alliance";
  }
  if (kind === "product") return "balls_warmup";
  if (kind === "service") return "courtesy";
  return "courtesy";
}

function parseBenefitPerkTerms(
  rawTerms,
  { fallbackKind, fallbackCategory, fallbackEnds, plan = "ID", now = Date.now() } = {},
) {
  const parsed = parsePerkHeader(rawTerms, { plan, now });
  if (parsed.perk) return { terms: parsed.text, perk: parsed.perk };
  if (!fallbackKind) return { terms: parsed.text, perk: null };
  const inferredType = inferPerkTypeFromKind(fallbackKind, fallbackCategory);
  const until =
    typeof fallbackEnds === "string" && fallbackEnds.length >= 10
      ? fallbackEnds.slice(0, 10)
      : localMexicoDate(now);
  return {
    terms: parsed.text,
    perk: decoratePerk(
      {
        type: inferredType,
        eligibility: "BLACK",
        until: isValidIsoDate(until) ? until : localMexicoDate(now),
        label: PERK_TYPES[inferredType],
      },
      { plan, now },
    ),
  };
}

module.exports = {
  PERK_TYPES,
  PERK_ELIGIBILITY,
  INBOX_MAX_LENGTH,
  BENEFIT_TERMS_MAX_LENGTH,
  MAX_LABEL_LENGTH,
  validatePerk,
  hasPerkHeader,
  encodeInboxPerkMessage,
  parseInboxPerkMessage,
  formatInboxEmailBody,
  encodeBenefitPerkTerms,
  parseBenefitPerkTerms,
};
