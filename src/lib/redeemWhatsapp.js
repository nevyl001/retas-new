// Shared by Network, Riviera Card and the wallet API. Keep signed/closed URLs verbatim.
const phone = /^[1-9]\d{7,14}$/;

function normalizeRedeemUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return null;
  const raw = value.trim();
  if (/^\+?[\d ().-]+$/.test(raw)) {
    const digits = raw.replace(/\D/g, "");
    return phone.test(digits) ? "https://wa.me/" + digits : null;
  }
  if (!/^https:\/\/(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\//i.test(raw) ||
      /[\s\\]/.test(raw) || Array.from(raw).some(c => c.charCodeAt(0) < 32)) return null;
  const url = new URL(raw);
  if (url.hostname === "chat.whatsapp.com") return /^\/[\w-]+\/?$/.test(url.pathname) ? raw : null;
  if (url.hostname === "wa.me") return /^\/(?:[1-9]\d{7,14}|message\/[\w-]+)\/?$/.test(url.pathname) ? raw : null;
  const numbers = url.searchParams.getAll("phone");
  return /^\/send\/?$/.test(url.pathname) && numbers.length === 1 && phone.test(numbers[0]) ? raw : null;
}

function redeemHref(own, fallback, text) {
  const raw = normalizeRedeemUrl(own || fallback);
  if (!raw) return null;
  const url = new URL(raw);
  if (url.hostname === "chat.whatsapp.com" || url.pathname.startsWith("/message/") ||
      url.searchParams.has("text")) return raw;
  const base = raw.split("#")[0];
  return base + (base.includes("?") ? "&" : "?") + "text=" + encodeURIComponent(text) + raw.slice(base.length);
}

module.exports = { normalizeRedeemUrl, redeemHref };
