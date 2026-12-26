export const RETAS_DISCOUNT_MIN_CHECKINS = 5;
export const RETAS_DISCOUNT_PERCENT = 10;
export const PERK_MAX_LABEL_LENGTH = 48;
export const INBOX_BODY_MAX_LENGTH = 360;

export type RetaDiscountStatus = "black_required" | "locked" | "active";

export type RetaDiscountState = {
  threshold: number;
  percent: number;
  used: number;
  progress: number;
  remainingToUnlock: number;
  blackActive: boolean;
  eligible: boolean;
  status: RetaDiscountStatus;
  scope: "member_seat";
  stackable: false;
  reset: string | null;
};

export type RetaTariffReason =
  | "applied"
  | "not_official_reta"
  | "black_required"
  | "checkins_required"
  | "cashier_promo_conflict";

export type RetaTariffSummary = {
  baseMxn: number;
  discountPercent: number;
  discountMxn: number;
  finalMxn: number;
  applied: boolean;
  reason: RetaTariffReason;
  scope: "member_seat";
  stackable: false;
  benefit: RetaDiscountState;
};

export type PerkType =
  | "courtesy"
  | "waitlist_priority"
  | "balls_warmup"
  | "early_access"
  | "alliance";

export type PerkEligibility = "BLACK" | "ALL";

export type ClubPerkInput = {
  type: PerkType;
  label: string;
  eligibility: PerkEligibility;
  until: string;
};

export type ClubPerk = ClubPerkInput & {
  typeLabel: string;
  eligibilityLabel: string;
  expired: boolean;
  unlocked?: boolean;
};

export const PERK_TYPE_LABELS: Record<PerkType, string> = {
  courtesy: "Cortesía",
  waitlist_priority: "Prioridad en lista",
  balls_warmup: "Bola y calentamiento",
  early_access: "Acceso anticipado",
  alliance: "Alianza",
};

export const PERK_ELIGIBILITY_LABELS: Record<PerkEligibility, string> = {
  BLACK: "Solo RIVIERA BLACK",
  ALL: "Todos · ESSENTIAL y BLACK",
};

export function perkPlanLabel(eligibility: PerkEligibility | "ALL" | "BLACK") {
  return eligibility === "BLACK" ? "Solo BLACK" : "Todos los planes";
}

export function inboxPerkBadge(eligibility: PerkEligibility | "ALL" | "BLACK") {
  return eligibility === "BLACK" ? "Solo BLACK" : "Para ti";
}

const PERK_HEADER_RE =
  /^\[ROPERK\|([a-z_]+)\|(BLACK|ALL)\|(\d{4}-\d{2}-\d{2})\|([^|[\]\r\n]{1,48})\](?:\r?\n)?([\s\S]*)$/;

export function isBlackActive(
  state: {
    plan: "ID" | "BLACK";
    gift: boolean;
    giftEnd: string | null;
    paidEnd: string | null;
  },
  now = Date.now(),
): boolean {
  if (state.plan !== "BLACK") return false;
  const end =
    state.gift && !state.giftEnd
      ? null
      : [state.paidEnd, state.giftEnd]
          .filter((x): x is string => !!x)
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return !end || Date.parse(end) > now;
}

export function resolveRetaDiscountState(
  state: {
    plan: "ID" | "BLACK";
    gift: boolean;
    giftEnd: string | null;
    paidEnd: string | null;
    used: number;
    reset?: string;
    retaDiscount?: RetaDiscountState;
  },
  now = Date.now(),
): RetaDiscountState {
  if (state.retaDiscount) return state.retaDiscount;
  const black = isBlackActive(state, now);
  const used = Number.isFinite(state.used) && state.used > 0 ? Math.floor(state.used) : 0;
  const threshold = RETAS_DISCOUNT_MIN_CHECKINS;
  const progress = Math.min(used, threshold);
  const remainingToUnlock = Math.max(0, threshold - used);
  const eligible = black && used >= threshold;
  return {
    threshold,
    percent: RETAS_DISCOUNT_PERCENT,
    used,
    progress,
    remainingToUnlock,
    blackActive: black,
    eligible,
    status: !black ? "black_required" : eligible ? "active" : "locked",
    scope: "member_seat",
    stackable: false,
    reset: state.reset || null,
  };
}

export function sanitizePerkLabel(raw: string): string {
  return raw
    .replace(/[|[\]\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PERK_MAX_LABEL_LENGTH);
}

export function estimateInboxPerkOverhead(perk: ClubPerkInput): number {
  const cleanLabel = sanitizePerkLabel(perk.label);
  const header = `[ROPERK|${perk.type}|${perk.eligibility}|${perk.until}|${cleanLabel}]\n`;
  return header.length;
}

export function localMexicoToday(now = Date.now()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Mexico_City",
  }).format(new Date(now));
}

export function defaultPerkUntilDate(daysAhead = 30, now = Date.now()): string {
  return localMexicoToday(now + daysAhead * 86400000);
}

export function parsePerkTextFallback(
  raw: string,
  plan: "ID" | "BLACK" = "ID",
  now = Date.now(),
): { text: string; perk: ClubPerk | null } {
  const match = raw.match(PERK_HEADER_RE);
  if (!match) return { text: raw, perk: null };
  const [, rawType, rawEligibility, until, rawLabel, rest] = match;
  if (!(rawType in PERK_TYPE_LABELS)) return { text: raw, perk: null };
  const type = rawType as PerkType;
  const eligibility = rawEligibility as PerkEligibility;
  const expired = until < localMexicoToday(now);
  return {
    text: rest.trim(),
    perk: {
      type,
      typeLabel: PERK_TYPE_LABELS[type],
      eligibility,
      eligibilityLabel: PERK_ELIGIBILITY_LABELS[eligibility],
      until,
      label: rawLabel.trim(),
      expired,
      unlocked: !expired && (eligibility === "ALL" || plan === "BLACK"),
    },
  };
}

export function formatIsoDateShort(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  return new Date(isoDate + "T12:00:00Z").toLocaleDateString("es-MX", {
    timeZone: "America/Mexico_City",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatMxn(amount: number): string {
  const rounded = Math.round(amount * 100) / 100;
  return (
    "$" +
    rounded.toLocaleString("es-MX", {
      minimumFractionDigits: Number.isInteger(rounded) ? 0 : 2,
      maximumFractionDigits: 2,
    }) +
    " MXN"
  );
}
