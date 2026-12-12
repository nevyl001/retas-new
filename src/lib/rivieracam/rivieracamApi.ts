import type {
  RivieraCamCommunityAvatar,
  RivieraCamPlayerPass,
} from "./types";

export type RivieraCamSessionState =
  | { authenticated: false; networkError?: boolean; error?: string }
  | {
      authenticated: true;
      displayName: string;
      expiresAt: string;
      playerPass?: RivieraCamPlayerPass | null;
      communityPlayers?: RivieraCamCommunityAvatar[];
    };

function cleanNullableStr(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  return t ? t : null;
}

function normalizePlayerPass(raw: unknown): RivieraCamPlayerPass | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const fullName = cleanNullableStr(r.fullName);
  if (!fullName) return null;
  const handle = (
    cleanNullableStr(r.handle) ||
    fullName.split(/\s+/)[0] ||
    "Jugador"
  ).replace(/^@+/, "");
  const ratingRaw = Number(r.rating);
  return {
    jugadorId: cleanNullableStr(r.jugadorId),
    rivieraId: cleanNullableStr(r.rivieraId),
    fullName,
    handle,
    photoUrl: cleanNullableStr(r.photoUrl),
    category: cleanNullableStr(r.category),
    clubName: cleanNullableStr(r.clubName),
    rating: Number.isFinite(ratingRaw) && ratingRaw > 0 ? ratingRaw : null,
    clipsCount: Math.max(0, Number(r.clipsCount ?? 0) || 0),
    matchesCount: Math.max(0, Number(r.matchesCount ?? 0) || 0),
  };
}

function normalizeCommunityPlayers(raw: unknown): RivieraCamCommunityAvatar[] {
  if (!Array.isArray(raw)) return [];
  const out: RivieraCamCommunityAvatar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const id = cleanNullableStr(r.id);
    const photoUrl = cleanNullableStr(r.photoUrl);
    if (!id || !photoUrl) continue;
    out.push({
      id,
      name: cleanNullableStr(r.name) || "Jugador",
      photoUrl,
    });
  }
  return out;
}

const PUBLIC_UNAVAILABLE_ES =
  "No pudimos procesar tu solicitud. Intenta de nuevo en unos minutos.";

/** Nunca mostrar códigos internos crudos al jugador. */
function publicErrorMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const t = raw.trim();
  if (
    t === "service_unavailable" ||
    t === "service unavailable" ||
    /^missing_env:/i.test(t) ||
    /^rpc_error/i.test(t) ||
    /^mail_provider/i.test(t)
  ) {
    return PUBLIC_UNAVAILABLE_ES;
  }
  return t;
}

async function parseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function fetchRivieraCamSession(): Promise<RivieraCamSessionState> {
  try {
    const res = await fetch("/api/rivieracam/session", {
      method: "GET",
      credentials: "include",
    });
    if (!res.ok) {
      return {
        authenticated: false,
        networkError: true,
        error: "No se pudo validar tu sesión. Revisa tu conexión e intenta de nuevo.",
      };
    }
    const data = await parseJson(res);
    if (data.authenticated === true && typeof data.displayName === "string") {
      return {
        authenticated: true,
        displayName: data.displayName,
        expiresAt: String(data.expiresAt || ""),
        playerPass: normalizePlayerPass(data.playerPass),
        communityPlayers: normalizeCommunityPlayers(data.communityPlayers),
      };
    }
    return { authenticated: false };
  } catch {
    return {
      authenticated: false,
      networkError: true,
      error: "No se pudo validar tu sesión. Revisa tu conexión e intenta de nuevo.",
    };
  }
}

/** Login en un paso: Riviera ID + correo → sesión. */
export async function loginRivieraCam(input: {
  rivieraId: string;
  email: string;
}): Promise<{
  ok: boolean;
  status: number;
  displayName?: string;
  expiresAt?: string;
  playerPass?: RivieraCamPlayerPass | null;
  communityPlayers?: RivieraCamCommunityAvatar[];
  error?: string;
}> {
  const res = await fetch("/api/rivieracam/request", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      rivieraId: input.rivieraId,
      email: input.email,
    }),
  });
  const data = await parseJson(res);
  if (res.ok && data.ok === true) {
    return {
      ok: true,
      status: res.status,
      displayName: String(data.displayName || ""),
      expiresAt: String(data.expiresAt || ""),
      playerPass: normalizePlayerPass(data.playerPass),
      communityPlayers: normalizeCommunityPlayers(data.communityPlayers),
    };
  }
  return {
    ok: false,
    status: res.status,
    error: publicErrorMessage(
      data.error,
      res.status >= 500
        ? PUBLIC_UNAVAILABLE_ES
        : "Revisa que tu Riviera ID y tu correo coincidan con los de tu registro"
    ),
  };
}

export async function logoutRivieraCam(): Promise<void> {
  await fetch("/api/rivieracam/logout", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}
