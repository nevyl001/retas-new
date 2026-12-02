export type RivieraCamSessionState =
  | { authenticated: false }
  | { authenticated: true; displayName: string; expiresAt: string };

async function parseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function fetchRivieraCamSession(): Promise<RivieraCamSessionState> {
  const res = await fetch("/api/rivieracam/session", {
    method: "GET",
    credentials: "include",
  });
  const data = await parseJson(res);
  if (data.authenticated === true && typeof data.displayName === "string") {
    return {
      authenticated: true,
      displayName: data.displayName,
      expiresAt: String(data.expiresAt || ""),
    };
  }
  return { authenticated: false };
}

export async function requestRivieraCamCode(input: {
  rivieraId: string;
  email: string;
}): Promise<{
  ok: boolean;
  status: number;
  challengeId?: string;
  expiresAt?: string;
  mailMode?: string;
  mailLabel?: string;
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
      challengeId: String(data.challengeId || ""),
      expiresAt: String(data.expiresAt || ""),
      mailMode: typeof data.mailMode === "string" ? data.mailMode : undefined,
      mailLabel: typeof data.mailLabel === "string" ? data.mailLabel : undefined,
    };
  }
  return {
    ok: false,
    status: res.status,
    error:
      typeof data.error === "string"
        ? data.error
        : "No se pudo continuar. Inténtalo de nuevo.",
  };
}

export async function verifyRivieraCamCode(input: {
  challengeId: string;
  code: string;
  rivieraId?: string;
}): Promise<{
  ok: boolean;
  status: number;
  displayName?: string;
  expiresAt?: string;
  error?: string;
}> {
  const res = await fetch("/api/rivieracam/verify", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      challengeId: input.challengeId,
      code: input.code,
      rivieraId: input.rivieraId,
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
    error:
      typeof data.error === "string"
        ? data.error
        : "Código incorrecto o vencido. Solicita uno nuevo si es necesario.",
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
