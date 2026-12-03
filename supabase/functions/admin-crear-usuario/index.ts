import { type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, handleOptions } from "../_shared/cors.ts";
import {
  createCredentialClient,
  logCredentialSelection,
  readPublishableCredential,
  readSecretCredential,
} from "../_shared/supabaseCredentials.ts";
import { newCorrelationId, logError, logWarn } from "../_shared/logger.ts";
import { safeClientMessage, internalErrorDetail } from "../_shared/errors.ts";
import { checkRateLimit, rateLimitedResponse } from "../_shared/rateLimit.ts";

type AccountRole = "organizador" | "admin_maestro";
type OrganizadorTipo =
  | "club"
  | "circuito"
  | "comunidad"
  | "usuario_individual";

interface RequestBody {
  email?: string;
  name?: string;
  password?: string;
  role?: AccountRole;
  /** Clasificación administrativa; obligatoria para organizador. */
  organizador_tipo?: string | null;
  /** Alias legado por si un cliente envía camelCase. */
  organizadorTipo?: string | null;
}

function parseOrganizadorTipo(raw: unknown): OrganizadorTipo | null {
  if (raw == null) return null;
  const value = String(raw).trim().toLowerCase();
  if (
    value === "club" ||
    value === "circuito" ||
    value === "comunidad" ||
    value === "usuario_individual"
  ) {
    return value;
  }
  return null;
}

const MAX_BODY_BYTES = 10_000;
const MODULE = "admin-crear-usuario";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const publishableKey = readPublishableCredential();
const secretKey = readSecretCredential();
logCredentialSelection({ module: MODULE, secret: secretKey, publishable: publishableKey });

if (!SUPABASE_URL) {
  throw new Error("Missing Supabase env vars.");
}


function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function mapAuthCreateError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("already been registered") || lower.includes("already exists")) {
    return "Ya existe una cuenta con ese correo electrónico.";
  }
  if (lower.includes("password")) {
    return "La contraseña no cumple los requisitos mínimos de seguridad.";
  }
  return "No se pudo crear la cuenta de acceso.";
}

async function rollbackAuthUser(
  admin: SupabaseClient,
  userId: string
): Promise<boolean> {
  const { error } = await admin.auth.admin.deleteUser(userId);
  return !error;
}

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  const correlationId = newCorrelationId();
  const jsonResponse = (status: number, payload: unknown): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...cors, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return handleOptions(req);
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { ok: false, error: "Método no permitido" });
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) {
    return jsonResponse(413, { ok: false, error: "Solicitud demasiado grande" });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return jsonResponse(401, {
      ok: false,
      error: "Sesión de administrador requerida",
    });
  }

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return jsonResponse(400, { ok: false, error: "Cuerpo de solicitud inválido" });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  const name = (body.name ?? "").trim();
  const password = body.password ?? "";
  const role: AccountRole =
    body.role === "admin_maestro" ? "admin_maestro" : "organizador";
  const organizadorTipo = parseOrganizadorTipo(
    body.organizador_tipo ?? body.organizadorTipo
  );

  if (!email || !isValidEmail(email)) {
    return jsonResponse(400, {
      ok: false,
      error: "Correo electrónico inválido",
    });
  }

  if (!name) {
    return jsonResponse(400, {
      ok: false,
      error: "El nombre es obligatorio",
    });
  }

  if (password.length < 8) {
    return jsonResponse(400, {
      ok: false,
      error: "La contraseña debe tener al menos 8 caracteres",
    });
  }

  if (role === "organizador" && !organizadorTipo) {
    return jsonResponse(400, {
      ok: false,
      error:
        "Elige el tipo de cuenta (Club, Circuito de torneos, Comunidad o Usuario individual).",
    });
  }

  const supabaseCaller = createCredentialClient(
    SUPABASE_URL,
    publishableKey,
    authHeader,
  );

  const {
    data: { user: caller },
    error: callerError,
  } = await supabaseCaller.auth.getUser();

  if (callerError || !caller) {
    return jsonResponse(401, {
      ok: false,
      error: "Sesión de administrador inválida o expirada",
    });
  }

  const supabaseAdmin = createCredentialClient(SUPABASE_URL, secretKey);

  // Rate limit por admin autenticado — antes de tocar admin_users o Auth,
  // para no dejar hacer ni siquiera el lookup de permisos en un burst.
  const rl = await checkRateLimit(supabaseAdmin, `${MODULE}:${caller.id}`, 5, 600);
  if (!rl.allowed) {
    logWarn({ correlationId, module: MODULE, event: "rate_limited", actorId: caller.id });
    return rateLimitedResponse(rl, cors);
  }

  const { data: adminRow, error: adminLookupError } = await supabaseAdmin
    .from("admin_users")
    .select("id")
    .eq("user_id", caller.id)
    .maybeSingle();

  if (adminLookupError) {
    logError({
      correlationId,
      module: MODULE,
      errorType: "admin_lookup_failed",
      detail: internalErrorDetail(adminLookupError),
    });
    return jsonResponse(500, { ok: false, error: safeClientMessage(correlationId) });
  }

  if (!adminRow) {
    return jsonResponse(403, {
      ok: false,
      error: "No tienes permisos de administrador maestro",
    });
  }

  const { data: createdAuth, error: createAuthError } =
    await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata:
        role === "organizador"
          ? { account_type: "CLUB_ADMIN", role: "organizador" }
          : { role: "admin_maestro" },
      user_metadata: {
        name,
        ...(role === "organizador" ? { account_type: "CLUB_ADMIN" } : {}),
      },
    });

  if (createAuthError || !createdAuth.user) {
    return jsonResponse(400, {
      ok: false,
      error: mapAuthCreateError(createAuthError?.message ?? ""),
    });
  }

  const newUserId = createdAuth.user.id;

  const { error: profileError } = await supabaseAdmin.from("users").insert({
    id: newUserId,
    email,
    name,
    ...(role === "organizador" && organizadorTipo
      ? { organizador_tipo: organizadorTipo }
      : {}),
  });

  if (profileError) {
    const rolledBack = await rollbackAuthUser(supabaseAdmin, newUserId);
    if (!rolledBack) {
      return jsonResponse(500, {
        ok: false,
        error:
          "Se creó la cuenta de acceso pero falló el perfil y no se pudo revertir automáticamente. Revisa en Supabase Auth si quedó un usuario huérfano con ese correo.",
        user_id: newUserId,
        email,
      });
    }
    return jsonResponse(500, {
      ok: false,
      error: "No se pudo crear el perfil del usuario",
    });
  }

  if (role === "organizador") {
    const { error: clubEntityError } = await supabaseAdmin
      .from("organizador_game_modes")
      .upsert({ organizador_id: newUserId }, { onConflict: "organizador_id" });
    if (clubEntityError) {
      await supabaseAdmin.from("users").delete().eq("id", newUserId);
      const rolledBack = await rollbackAuthUser(supabaseAdmin, newUserId);
      if (!rolledBack) {
        return jsonResponse(500, {
          ok: false,
          error:
            "Se creó la cuenta pero no la entidad de club y no se pudo revertir automáticamente.",
          user_id: newUserId,
          email,
        });
      }
      return jsonResponse(500, {
        ok: false,
        error: "No se pudo crear la entidad de club del organizador",
      });
    }
  }

  if (role === "admin_maestro") {
    const { error: adminInsertError } = await supabaseAdmin
      .from("admin_users")
      .insert({
        user_id: newUserId,
        email,
      });

    if (adminInsertError) {
      const rolledBack = await rollbackAuthUser(supabaseAdmin, newUserId);
      if (!rolledBack) {
        return jsonResponse(500, {
          ok: false,
          error:
            "Se creó el usuario pero falló al asignar permisos de administrador y no se pudo revertir automáticamente. Revisa manualmente en Auth y en public.users.",
          user_id: newUserId,
          email,
        });
      }
      return jsonResponse(500, {
        ok: false,
        error: "No se pudo asignar el rol de administrador maestro",
      });
    }
  }

  return jsonResponse(200, {
    ok: true,
    user_id: newUserId,
    email,
    role,
    organizador_tipo: role === "organizador" ? organizadorTipo : null,
  });
});
