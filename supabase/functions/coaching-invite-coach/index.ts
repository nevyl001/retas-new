import { corsHeaders, handleOptions } from "../_shared/cors.ts";
import {
  createCredentialClient,
  logCredentialSelection,
  readPublishableCredential,
  readSecretCredential,
} from "../_shared/supabaseCredentials.ts";
import { newCorrelationId, logError, logWarn } from "../_shared/logger.ts";
import { safeClientMessage } from "../_shared/errors.ts";
import { checkRateLimit, rateLimitedResponse } from "../_shared/rateLimit.ts";

interface RequestBody {
  action?: string;
  coachId?: string;
  password?: string;
  email?: string;
  nombre?: string;
  telefono?: string;
  paisCodigo?: string | null;
  genero?: string;
  categoria?: string;
  edad?: number | null;
  manoDominante?: string | null;
  enCancha?: string | null;
  fuerzas?: string[];
  especialidades?: string[];
  bio?: string | null;
  organizadorId?: string;
}

const MAX_BODY_BYTES = 12_000;
const MODULE = "coaching-invite-coach";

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

Deno.serve(async (req: Request) => {
  const cors = corsHeaders(req);
  const correlationId = newCorrelationId();
  const jsonResponse = (status: number, payload: unknown): Response =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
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
      error: "Sesión de organizador requerida",
    });
  }

  let body: RequestBody;
  try {
    body = (await req.json()) as RequestBody;
  } catch {
    return jsonResponse(400, { ok: false, error: "Cuerpo de solicitud inválido" });
  }

  if (body.action === "reset_password" || body.password !== undefined) {
    return jsonResponse(403, { ok: false, error: "Solo el titular puede administrar su contraseña." });
  }
  const email = (body.email ?? "").trim().toLowerCase();
  const nombre = (body.nombre ?? "").trim();
  const fuerzas = Array.isArray(body.fuerzas) ? body.fuerzas : [];
  const especialidades = Array.isArray(body.especialidades)
    ? body.especialidades
    : [];
  const bio = (body.bio ?? "").trim() || null;

  if (!email || !isValidEmail(email)) {
    return jsonResponse(400, {
      ok: false,
      error: "Correo electrónico inválido",
    });
  }

  if (!nombre) {
    return jsonResponse(400, {
      ok: false,
      error: "El nombre del coach es obligatorio",
    });
  }

  // 1. Validar la identidad del caller (organizador del club)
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
      error: "Sesión de organizador inválida o expirada",
    });
  }

  const supabaseAdmin = createCredentialClient(SUPABASE_URL, secretKey);

  // 2. Rate limit por organizador autenticado (10 llamadas por 10 min)
  const rl = await checkRateLimit(supabaseAdmin, `${MODULE}:${caller.id}`, 10, 600);
  if (!rl.allowed) {
    logWarn({ correlationId, module: MODULE, event: "rate_limited" });
    return rateLimitedResponse(rl, cors);
  }

  // 3. Validar autorización del caller:
  // Administrador Maestro (en admin_users) O un organizador de club con registro activo y coaching_enabled === true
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
    });
    return jsonResponse(500, { ok: false, error: safeClientMessage(correlationId) });
  }

  const isMasterAdmin = Boolean(adminRow);
  let clubOrganizadorId = caller.id;

  if (isMasterAdmin && body.organizadorId?.trim()) {
    clubOrganizadorId = body.organizadorId.trim();
  }

  if (!isMasterAdmin) {
    // Si no es admin maestro, debe ser un organizador con registro activo y coaching_enabled === true expresamente
    const { data: modeRow, error: modeError } = await supabaseAdmin
      .from("organizador_game_modes")
      .select("coaching_enabled")
      .eq("organizador_id", caller.id)
      .maybeSingle();

    if (modeError || !modeRow || modeRow.coaching_enabled !== true) {
      logWarn({
        correlationId,
        module: MODULE,
        event: "forbidden_organizer",
        reason: modeError ? "query_error" : !modeRow ? "no_organizer_row" : "coaching_disabled",
      });
      return jsonResponse(403, {
        ok: false,
        error: "No tienes permisos de organizador de club con Riviera Coaching habilitado.",
      });
    }
  }

  try {
    // 3.1. Pre-flight check: Verificar que la base de datos admite la membresía del coach
    const { error: preflightError } = await supabaseAdmin
      .from("coach_club_memberships")
      .select("id, status, invited_at")
      .limit(0);

    if (preflightError) {
      logError({
        correlationId,
        module: MODULE,
        errorType: "missing_0064_migration",
      });
      return jsonResponse(500, {
        ok: false,
        error:
          "La base de datos de Coaching no está lista para registrar coaches. Operación detenida.",
      });
    }

    // No vincular un perfil no docente por coincidencia de correo. Auth envía
    // el enlace al titular; el organizador nunca recibe la credencial.
    const { data: existingUser, error: lookupError } = await supabaseAdmin
      .from("users").select("id").eq("email", email).maybeSingle();
    if (lookupError) return jsonResponse(503, { ok: false, error: safeClientMessage(correlationId) });

    const isNewUser = !existingUser;
    let targetUserId = existingUser?.id;
    if (!targetUserId) {
      const { data: invite, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(email, {
        redirectTo: "https://appriviera.rivieraopen.com/auth/reset-password",
        data: { name: nombre, account_type: "COACH_ONLY" },
      });
      if (error || !invite.user || invite.user.email_confirmed_at) {
        return jsonResponse(409, { ok: false, error: "No se pudo invitar al entrenador." });
      }
      targetUserId = invite.user.id;
      const { error: profileError } = await supabaseAdmin.from("users")
        .upsert({ id: targetUserId, email, name: nombre }, { onConflict: "id", ignoreDuplicates: true });
      if (profileError) return jsonResponse(500, { ok: false, error: safeClientMessage(correlationId) });
    }

    const { data: existingCoach, error: coachError } = await supabaseAdmin
      .from("riviera_coaches").select("id,coach_code").eq("auth_user_id", targetUserId).maybeSingle();
    if (coachError || (!isNewUser && !existingCoach)) {
      return jsonResponse(409, { ok: false, error: "No se pudo vincular el perfil de entrenador." });
    }
    let coachRecord = existingCoach;
    if (!coachRecord) {
      const { data: coach, error } = await supabaseAdmin.from("riviera_coaches")
        .insert({ auth_user_id: targetUserId, nombre, bio, especialidades, fuerzas })
        .select("id,coach_code").single();
      if (error || !coach) return jsonResponse(500, { ok: false, error: safeClientMessage(correlationId) });
      coachRecord = coach;
    }

    // 7. Verificar si ya existe membresía previa para este coach en este club
    const { data: existingMembership, error: membershipLookupError } = await supabaseAdmin
      .from("coach_club_memberships")
      .select("id, status")
      .eq("coach_id", coachRecord.id)
      .eq("organizador_id", clubOrganizadorId)
      .maybeSingle();

    if (membershipLookupError) {
      logError({
        correlationId,
        module: MODULE,
        errorType: "membership_lookup_failed",
      });
      return jsonResponse(500, {
        ok: false,
        error: safeClientMessage(correlationId),
      });
    }

    // Si ya es miembro ACTIVE en este club, devolver su estado actual sin duplicar ni reiniciar
    if (existingMembership?.status === "ACTIVE") {
      return jsonResponse(200, {
        ok: true,
        alreadyMember: true,
        coachCode: coachRecord.coach_code,
        isNewUser: false,
        membershipStatus: "ACTIVE",
        message: "El coach ya pertenece al club.",
      });
    }

    const previousStatus = existingMembership?.status ?? null;

    // 8. El club habilita el acceso de inmediato. No hay aceptación del coach.
    const { data: membershipRow, error: membershipError } = await supabaseAdmin
      .from("coach_club_memberships")
      .upsert(
        {
          coach_id: coachRecord.id,
          organizador_id: clubOrganizadorId,
          status: "ACTIVE",
          invited_by: caller.id,
          invited_at: new Date().toISOString(),
          activated_at: new Date().toISOString(),
          deactivated_at: null,
          cancelled_at: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "coach_id,organizador_id" }
      )
      .select("id")
      .single();

    if (membershipError) {
      // Si la base de datos no tiene aplicada la migración 0064, fallar de forma controlada
      if (
        membershipError.code === "23514" ||
        membershipError.message?.toLowerCase().includes("check constraint") ||
        membershipError.message?.toLowerCase().includes("coach_club_memberships_status_check")
      ) {
        logError({
          correlationId,
          module: MODULE,
          errorType: "missing_0064_migration",
          detail:
            "Database check constraint does not support PENDING. Migration 0064 is required.",
        });
        return jsonResponse(500, {
          ok: false,
        error:
          "La base de datos de Coaching no admite el alta del coach. Operación detenida.",
        });
      }

      logError({
        correlationId,
        module: MODULE,
        errorType: "membership_upsert_failed",
      });
      return jsonResponse(500, {
        ok: false,
        error: "No se pudo habilitar el acceso del coach en tu club.",
      });
    }

    if (membershipRow?.id) {
      await supabaseAdmin.from("coach_club_membership_audit_log").insert({
        membership_id: membershipRow.id,
        coach_id: coachRecord.id,
        organizador_id: clubOrganizadorId,
        action: previousStatus ? "CLUB_ACTIVATE" : "CLUB_REGISTER",
        performed_by: caller.id,
        previous_status: previousStatus,
        new_status: "ACTIVE",
        details: { access: "club_controlled" },
      });
    }

    return jsonResponse(200, {
      ok: true,
      alreadyMember: false,
      coachCode: coachRecord.coach_code,
      isNewUser,
      membershipStatus: "ACTIVE",
      message: isNewUser ? "Invitación enviada al entrenador." : "Coach vinculado al club.",
    });
  } catch (err) {
    logError({
      correlationId,
      module: MODULE,
      errorType: "unexpected_exception",
    });
    return jsonResponse(500, {
      ok: false,
      error: safeClientMessage(correlationId),
    });
  }
});

