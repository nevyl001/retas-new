import React, { useEffect, useState } from "react";

export const RIVIERA_FALLBACK_ISOTIPO = "/riviera-open-isotipo-white.png";

export interface ClubIdentityInfo {
  logo: string | null;
  monogram: string;
  isRiviera: boolean;
  fallback: string;
}

const KNOWN_CLUB_LOGOS: Array<{ match: RegExp; logo: string; isRiviera?: boolean }> = [
  {
    match: /riviera\s*open|^riviera$/i,
    logo: RIVIERA_FALLBACK_ISOTIPO,
    isRiviera: true,
  },
  {
    match: /padelito/i,
    logo: "/brands/padelito-warehouse/icon.png",
  },
  {
    match: /hack\s*p[aá]del|^hack$/i,
    logo: "/brands/hack-padel/logo-transparent.png",
  },
  {
    match: /padel\s*court\s*series|\bpcs\b/i,
    logo: "/brands/padel-court-series/icon.png",
  },
  {
    match: /acapulco\s*p[aá]del\s*tour/i,
    logo: "/brands/acapulco-padel-tour/icon.png",
  },
  {
    match: /valvidub/i,
    logo: "/brands/valvidub-sports/icon.png",
  },
];

function normalizeClubName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function buildClubMonogram(name?: string | null): string {
  const clean = normalizeClubName(name || "");
  if (!clean) return "RO";
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function resolveClubIdentity(
  name?: string | null,
  explicitLogo?: string | null,
): ClubIdentityInfo {
  const cleanName = (name || "").trim();
  const monogram = buildClubMonogram(cleanName);
  if (explicitLogo && explicitLogo.trim()) {
    return {
      logo: explicitLogo.trim(),
      monogram,
      isRiviera: /riviera/i.test(cleanName),
      fallback: RIVIERA_FALLBACK_ISOTIPO,
    };
  }
  if (cleanName) {
    const normalized = normalizeClubName(cleanName);
    const match = KNOWN_CLUB_LOGOS.find((entry) => entry.match.test(normalized));
    if (match) {
      return {
        logo: match.logo,
        monogram,
        isRiviera: Boolean(match.isRiviera),
        fallback: RIVIERA_FALLBACK_ISOTIPO,
      };
    }
  }
  return {
    logo: null,
    monogram,
    isRiviera: !cleanName,
    fallback: RIVIERA_FALLBACK_ISOTIPO,
  };
}

export function ClubEmblem({
  name,
  logo,
  size = "sm",
  preferFallbackIcon = false,
  className = "",
}: {
  name?: string | null;
  logo?: string | null;
  size?: "xs" | "sm" | "md";
  preferFallbackIcon?: boolean;
  className?: string;
}) {
  const identity = resolveClubIdentity(name, logo);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [identity.logo, name]);

  const src = !broken && identity.logo ? identity.logo : null;
  const showFallbackIsotipo =
    broken || identity.isRiviera || (!src && (preferFallbackIcon || !name?.trim()));

  return (
    <span
      className={
        `rc29-club-emblem rc29-club-emblem--${size}` +
        (identity.isRiviera || showFallbackIsotipo
          ? " rc29-club-emblem--riviera"
          : "") +
        (className ? ` ${className}` : "")
      }
      aria-hidden="true"
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          onError={() => setBroken(true)}
        />
      ) : showFallbackIsotipo ? (
        <img src={RIVIERA_FALLBACK_ISOTIPO} alt="" loading="lazy" />
      ) : (
        <span className="rc29-club-emblem__mono">{identity.monogram}</span>
      )}
    </span>
  );
}
