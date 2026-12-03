import { supabase } from "../supabaseClient";
import {
  isOrganizadorAccountType,
  parseOrganizadorAccountType,
  type OrganizadorAccountType,
} from "./organizadorAccountType";

export class OrganizadorTipoConflictError extends Error {
  readonly code = "conflict" as const;
  readonly currentTipo: OrganizadorAccountType | null;
  readonly currentUpdatedAt: string | null;

  constructor(input: {
    currentTipo: OrganizadorAccountType | null;
    currentUpdatedAt: string | null;
  }) {
    super(
      "Otro administrador ya actualizó esta cuenta. Se recargó el tipo vigente."
    );
    this.name = "OrganizadorTipoConflictError";
    this.currentTipo = input.currentTipo;
    this.currentUpdatedAt = input.currentUpdatedAt;
  }
}

export type SetOrganizadorAccountTypeResult = {
  userId: string;
  organizadorTipo: OrganizadorAccountType | null;
  updatedAt: string;
  status: "updated" | "unchanged";
};

type RpcPayload = {
  ok?: boolean;
  status?: string;
  error?: string;
  user_id?: string;
  organizador_tipo?: string | null;
  updated_at?: string | null;
};

export async function setOrganizadorAccountType(input: {
  userId: string;
  tipo: OrganizadorAccountType | null;
  expectedUpdatedAt?: string | null;
}): Promise<SetOrganizadorAccountTypeResult> {
  const tipoArg =
    input.tipo == null
      ? "sin_clasificar"
      : isOrganizadorAccountType(input.tipo)
        ? input.tipo
        : null;

  if (input.tipo != null && tipoArg == null) {
    throw new Error("Tipo de cuenta inválido.");
  }

  const { data, error } = await supabase.rpc("admin_set_organizador_tipo", {
    p_user_id: input.userId,
    p_tipo: tipoArg,
    p_expected_updated_at: input.expectedUpdatedAt ?? null,
  });

  if (error) {
    const msg = error.message || "";
    if (/no_autorizado|42501|permiso|administrador/i.test(msg)) {
      throw new Error(
        "No tienes permisos de administrador maestro para cambiar el tipo de cuenta."
      );
    }
    throw new Error(
      msg || "No se pudo guardar el tipo de cuenta. Intenta de nuevo."
    );
  }

  const body = (data ?? null) as RpcPayload | null;
  if (!body || body.ok !== true) {
    if (body?.error === "conflict") {
      throw new OrganizadorTipoConflictError({
        currentTipo: parseOrganizadorAccountType(body.organizador_tipo),
        currentUpdatedAt: body.updated_at ? String(body.updated_at) : null,
      });
    }
    if (body?.error === "not_found") {
      throw new Error("La cuenta ya no existe.");
    }
    if (body?.error === "invalid_tipo") {
      throw new Error("Tipo de cuenta inválido.");
    }
    throw new Error("No se pudo guardar el tipo de cuenta.");
  }

  return {
    userId: String(body.user_id ?? input.userId),
    organizadorTipo: parseOrganizadorAccountType(body.organizador_tipo),
    updatedAt: String(body.updated_at ?? new Date().toISOString()),
    status: body.status === "unchanged" ? "unchanged" : "updated",
  };
}
