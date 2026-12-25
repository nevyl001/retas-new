const { check } = require("./core");
const { blackActive } = require("./native");

const RETAS_DISCOUNT_MIN_CHECKINS = 5;
const RETAS_DISCOUNT_PERCENT = 10;
const MAX_RETA_BASE_MXN = 50000;

function roundMxn(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Evalúa el estado del descuento escalonado del 10 % en retas oficiales de Riviera Open.
 * Fuente de verdad: estado de membresía del servidor (plan BLACK vigente + check-ins del ciclo).
 * Nunca modifica el conteo de visitas ni el ledger de Rewards.
 */
function evaluateSteppedRetaDiscount(state, now = Date.now()) {
  const black = blackActive(state, now);
  const rawUsed = Number(state?.used);
  const used =
    Number.isFinite(rawUsed) && rawUsed > 0 ? Math.floor(rawUsed) : 0;
  const threshold = RETAS_DISCOUNT_MIN_CHECKINS;
  const progress = Math.min(used, threshold);
  const remainingToUnlock = Math.max(0, threshold - used);
  const eligible = black && used >= threshold;
  const status = !black
    ? "black_required"
    : eligible
      ? "active"
      : "locked";

  return {
    threshold,
    percent: RETAS_DISCOUNT_PERCENT,
    used,
    progress,
    remainingToUnlock,
    blackActive: black,
    eligible,
    status,
    scope: "member_seat",
    stackable: false,
    reset: typeof state?.reset === "string" ? state.reset : null,
  };
}

/**
 * Calcula y valida en backend el resumen de tarifa para la participación/asiento del socio
 * en una reta oficial de Riviera Open.
 * - Solo aplica con RIVIERA BLACK vigente y >= 5 check-ins en el ciclo actual.
 * - No se apila automáticamente con promociones de caja.
 */
function computeRetaTariffSummary({
  state,
  baseMxn,
  cashierPromoApplied = false,
  officialRivieraReta = true,
  now = Date.now(),
}) {
  const parsedBase = Number(baseMxn);
  check(
    Number.isFinite(parsedBase) &&
      parsedBase > 0 &&
      parsedBase <= MAX_RETA_BASE_MXN,
    400,
    "invalid_request",
  );
  check(typeof cashierPromoApplied === "boolean", 400, "invalid_request");
  check(typeof officialRivieraReta === "boolean", 400, "invalid_request");

  const normalizedBase = roundMxn(parsedBase);
  const benefit = evaluateSteppedRetaDiscount(state, now);

  let applied = false;
  let reason = "applied";
  if (!officialRivieraReta) {
    reason = "not_official_reta";
  } else if (!benefit.blackActive) {
    reason = "black_required";
  } else if (!benefit.eligible) {
    reason = "checkins_required";
  } else if (cashierPromoApplied) {
    reason = "cashier_promo_conflict";
  } else {
    applied = true;
  }

  const discountPercent = applied ? RETAS_DISCOUNT_PERCENT : 0;
  const discountMxn = applied
    ? roundMxn((normalizedBase * discountPercent) / 100)
    : 0;
  const finalMxn = roundMxn(Math.max(0, normalizedBase - discountMxn));

  return {
    baseMxn: normalizedBase,
    discountPercent,
    discountMxn,
    finalMxn,
    applied,
    reason,
    scope: "member_seat",
    stackable: false,
    benefit,
  };
}

module.exports = {
  RETAS_DISCOUNT_MIN_CHECKINS,
  RETAS_DISCOUNT_PERCENT,
  evaluateSteppedRetaDiscount,
  computeRetaTariffSummary,
};
