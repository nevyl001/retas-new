import { request } from "../../components/wallet/client";

export type MembershipTier = "BLACK" | "ESSENTIAL" | "NONE";
export type MembershipFilter = "all" | "BLACK" | "ESSENTIAL" | "NO_BLACK";
type Member = { plan: "BLACK" | "ID"; card: boolean };

export const MEMBERSHIP_TIER_LABELS: Record<MembershipTier, string> = {
  BLACK: "BLACK",
  ESSENTIAL: "ESSENTIAL",
  NONE: "Sin tarjeta",
};

export const MEMBERSHIP_FILTERS: { id: MembershipFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "BLACK", label: "BLACK" },
  { id: "ESSENTIAL", label: "ESSENTIAL" },
  { id: "NO_BLACK", label: "Sin BLACK" },
];

const CHUNK = 500;

export async function fetchMembershipTiers(
  rids: string[],
): Promise<Record<string, MembershipTier>> {
  const unique = Array.from(new Set(rids.filter(Boolean)));
  const tiers: Record<string, MembershipTier> = {};
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { members } = await request<{ members: Record<string, Member> }>({
      admin: true,
      action: "memberships",
      operation: "segment",
      input: { rids: unique.slice(i, i + CHUNK) },
    });
    for (const [rid, m] of Object.entries(members)) tiers[rid] = tierOf(m);
  }
  return tiers;
}

export function tierOf(m: Member | undefined): MembershipTier {
  if (m?.plan === "BLACK") return "BLACK";
  return m?.card ? "ESSENTIAL" : "NONE";
}

export function matchesMembershipFilter(
  tier: MembershipTier,
  filter: MembershipFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "NO_BLACK") return tier !== "BLACK";
  return tier === filter;
}

/** Solo RIV-ID y plan: sin correo ni teléfono mientras no exista consentimiento de promociones. */
export function membershipSegmentCsv(
  rows: { rivieraId: string; tier: MembershipTier }[],
): string {
  return [
    "riviera_id,membresia",
    ...rows.map((r) => r.rivieraId + "," + MEMBERSHIP_TIER_LABELS[r.tier]),
  ].join("\n");
}
