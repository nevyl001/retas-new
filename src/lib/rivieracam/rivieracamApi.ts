export type RivieraCamSessionState =
  | { authenticated: false; networkError?: boolean; error?: string }
  | { authenticated: true; displayName: string; expiresAt: string };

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
