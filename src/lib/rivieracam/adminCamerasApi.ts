import { supabase } from "../supabaseClient";

export type RivieraCamAdminClub = {
  id: string;
  name: string;
  email: string | null;
  courtCount: number;
  publishedCameraCount: number;
  /** Logo configurado en Riviera Cam (prioridad sobre el oficial). */
  logoUrl: string | null;
};

export type RivieraCamAdminCameraRow = {
  assignmentId: string;
  cameraId: string;
  name: string;
  angleLabel: string | null;
  sourceKind: "https_playback" | "pending_connector" | "club_connector" | string;
  sourceRef: string | null;
  hasPlaybackUrl: boolean;
  offersLive: boolean;
  offersDvr: boolean;
  isPrimary: boolean;
  published: boolean;
  signalState: string;
  recordingState: string;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  publishedAt: string | null;
};

export type RivieraCamAdminCourtRow = {
  id: string;
  clubId: string;
  name: string;
  photoUrl: string | null;
  timeZone: string;
  active: boolean;
  cameras: RivieraCamAdminCameraRow[];
};

function asArray<T>(raw: unknown): T[] {
  return Array.isArray(raw) ? (raw as T[]) : [];
}

export async function adminListCamClubs(): Promise<RivieraCamAdminClub[]> {
  const { data, error } = await supabase.rpc("rivieracam_admin_list_clubs");
  if (error) throw new Error(error.message || "No se pudo cargar clubes");
  return asArray<RivieraCamAdminClub>(data).map((c) => ({
    id: String(c.id),
    name: String(c.name || "Club"),
    email: c.email ?? null,
    courtCount: Number(c.courtCount || 0),
    publishedCameraCount: Number(c.publishedCameraCount || 0),
    logoUrl:
      typeof c.logoUrl === "string" && c.logoUrl.trim() ? c.logoUrl.trim() : null,
  }));
}

export async function adminSetClubLogo(input: {
  clubId: string;
  logoUrl: string | null;
}): Promise<{ ok: boolean; logoUrl?: string | null; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_set_club_logo", {
    p_club_id: input.clubId,
    p_logo_url: input.logoUrl,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; logoUrl?: string | null; error?: string };
  if (row?.ok !== true) {
    const code = row?.error || "save_failed";
    const message =
      code === "invalid_logo_url"
        ? "La URL del logo no es válida para este club."
        : code === "club_not_found"
          ? "No se encontró el club."
          : "No se pudo guardar el logo.";
    return { ok: false, error: message };
  }
  return {
    ok: true,
    logoUrl:
      typeof row.logoUrl === "string" && row.logoUrl.trim()
        ? row.logoUrl.trim()
        : null,
  };
}

export async function adminListCourtRows(
  clubId: string
): Promise<RivieraCamAdminCourtRow[]> {
  const { data, error } = await supabase.rpc("rivieracam_admin_list_court_rows", {
    p_club_id: clubId,
  });
  if (error) throw new Error(error.message || "No se pudieron cargar canchas");
  return asArray<Record<string, unknown>>(data).map((row) => ({
    id: String(row.id),
    clubId: String(row.clubId),
    name: String(row.name),
    photoUrl: (row.photoUrl as string) || null,
    timeZone: String(row.timeZone || "America/Mexico_City"),
    active: Boolean(row.active),
    cameras: asArray<Record<string, unknown>>(row.cameras).map((cam) => ({
      assignmentId: String(cam.assignmentId),
      cameraId: String(cam.cameraId),
      name: String(cam.name),
      angleLabel: (cam.angleLabel as string) || null,
      sourceKind: String(cam.sourceKind || "pending_connector"),
      sourceRef: (cam.sourceRef as string) || null,
      hasPlaybackUrl: Boolean(cam.hasPlaybackUrl),
      offersLive: Boolean(cam.offersLive),
      offersDvr: Boolean(cam.offersDvr),
      isPrimary: Boolean(cam.isPrimary),
      published: Boolean(cam.published),
      signalState: String(cam.signalState || "needs_config"),
      recordingState: String(cam.recordingState || "unknown"),
      lastCheckedAt: (cam.lastCheckedAt as string) || null,
      verifiedAt: (cam.verifiedAt as string) || null,
      publishedAt: (cam.publishedAt as string) || null,
    })),
  }));
}

export async function adminUpsertCourt(input: {
  clubId: string;
  name: string;
  courtId?: string | null;
  photoUrl?: string | null;
  timeZone?: string;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_upsert_court", {
    p_club_id: input.clubId,
    p_name: input.name,
    p_court_id: input.courtId || null,
    p_photo_url: input.photoUrl || null,
    p_time_zone: input.timeZone || "America/Mexico_City",
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; id?: string; error?: string };
  return {
    ok: row?.ok === true,
    id: row?.id,
    error: row?.error,
  };
}

export type RivieraCamAdminConnector = {
  id: string;
  clubId: string;
  name: string;
  tokenPrefix: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  online: boolean;
  meta: {
    aliases?: string[];
    recorderAlias?: string;
    channels?: Array<{ index: number; name: string }>;
  };
};

export function buildClubConnectorSourceRef(input: {
  connectorId: string;
  alias: string;
  channel: number;
}): string {
  return `connector:${input.connectorId}|alias:${input.alias}|ch:${input.channel}`;
}

export function parseClubConnectorSourceRef(sourceRef: string | null | undefined): {
  connectorId: string | null;
  alias: string | null;
  channel: number;
} {
  const out = { connectorId: null as string | null, alias: null as string | null, channel: 0 };
  for (const part of String(sourceRef || "").split("|")) {
    const [k, ...rest] = part.split(":");
    const v = rest.join(":");
    if (k === "connector") out.connectorId = v;
    if (k === "alias") out.alias = v;
    if (k === "ch") out.channel = Number(v) || 0;
  }
  return out;
}

export async function adminListConnectors(
  clubId: string
): Promise<RivieraCamAdminConnector[]> {
  const { data, error } = await supabase.rpc("rivieracam_admin_list_connectors", {
    p_club_id: clubId,
  });
  if (error) throw new Error(error.message || "No se pudieron cargar conectores");
  return asArray<Record<string, unknown>>(data).map((c) => ({
    id: String(c.id),
    clubId: String(c.clubId),
    name: String(c.name || "Puente"),
    tokenPrefix: String(c.tokenPrefix || ""),
    lastSeenAt: (c.lastSeenAt as string) || null,
    revokedAt: (c.revokedAt as string) || null,
    online: Boolean(c.online),
    meta: (c.meta as RivieraCamAdminConnector["meta"]) || {},
  }));
}

export async function adminIssueConnector(input: {
  clubId: string;
  name?: string;
}): Promise<{
  ok: boolean;
  connectorId?: string;
  token?: string;
  tokenPrefix?: string;
  error?: string;
}> {
  const { data, error } = await supabase.rpc("rivieracam_admin_issue_connector", {
    p_club_id: input.clubId,
    p_name: input.name || "Puente del club",
  });
  if (error) return { ok: false, error: error.message };
  const row = data as {
    ok?: boolean;
    connectorId?: string;
    token?: string;
    tokenPrefix?: string;
    error?: string;
  };
  return {
    ok: row?.ok === true,
    connectorId: row?.connectorId,
    token: row?.token,
    tokenPrefix: row?.tokenPrefix,
    error: row?.error,
  };
}

export async function adminRevokeConnector(
  connectorId: string
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_revoke_connector", {
    p_connector_id: connectorId,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminEnqueueTestClip(input: {
  assignmentId: string;
  startAt: string;
  endAt: string;
}): Promise<{ ok: boolean; jobId?: string; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_enqueue_test_clip", {
    p_assignment_id: input.assignmentId,
    p_start_at: input.startAt,
    p_end_at: input.endAt,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; jobId?: string; error?: string };
  return { ok: row?.ok === true, jobId: row?.jobId, error: row?.error };
}

export async function adminLinkCamera(input: {
  clubId: string;
  courtId: string;
  name: string;
  angleLabel?: string;
  isPrimary?: boolean;
  sourceKind: "https_playback" | "pending_connector" | "club_connector";
  sourceRef?: string;
  playbackUrl?: string;
  offersLive?: boolean;
  offersDvr?: boolean;
}): Promise<{ ok: boolean; cameraId?: string; assignmentId?: string; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_link_camera", {
    p_club_id: input.clubId,
    p_court_id: input.courtId,
    p_name: input.name,
    p_angle_label: input.angleLabel || null,
    p_is_primary: Boolean(input.isPrimary),
    p_source_kind: input.sourceKind,
    p_source_ref: input.sourceRef || null,
    p_playback_url: input.playbackUrl || null,
    p_offers_live: Boolean(input.offersLive),
    p_offers_dvr: Boolean(input.offersDvr),
  });
  if (error) return { ok: false, error: error.message };
  const row = data as {
    ok?: boolean;
    cameraId?: string;
    assignmentId?: string;
    error?: string;
  };
  return {
    ok: row?.ok === true,
    cameraId: row?.cameraId,
    assignmentId: row?.assignmentId,
    error: row?.error,
  };
}

export async function adminUpdateCameraSource(input: {
  assignmentId: string;
  sourceKind: "https_playback" | "pending_connector" | "club_connector";
  sourceRef?: string;
  playbackUrl?: string;
  offersLive?: boolean;
  offersDvr?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc(
    "rivieracam_admin_update_camera_source",
    {
      p_assignment_id: input.assignmentId,
      p_source_kind: input.sourceKind,
      p_source_ref: input.sourceRef || null,
      p_playback_url: input.playbackUrl || null,
      p_offers_live: input.offersLive ?? null,
      p_offers_dvr: input.offersDvr ?? null,
    }
  );
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminSetSignalState(
  assignmentId: string,
  signalState: "ok" | "no_signal" | "needs_config" | "unknown"
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_set_signal_state", {
    p_assignment_id: assignmentId,
    p_signal_state: signalState,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminSetLiveBinding(input: {
  assignmentId: string;
  liveInputId: string;
  livePlaybackId?: string;
  offersLive?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_set_live_binding", {
    p_assignment_id: input.assignmentId,
    p_live_input_id: input.liveInputId,
    p_live_playback_id: input.livePlaybackId || null,
    p_offers_live: input.offersLive !== false,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminConfirmAndPublish(
  assignmentId: string,
  confirmVisual: boolean
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc(
    "rivieracam_admin_confirm_and_publish",
    {
      p_assignment_id: assignmentId,
      p_confirm_visual: confirmVisual,
    }
  );
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminDeactivateAssignment(
  assignmentId: string
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.rpc(
    "rivieracam_admin_deactivate_assignment",
    { p_assignment_id: assignmentId }
  );
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; error?: string };
  return { ok: row?.ok === true, error: row?.error };
}

export async function adminReassignCamera(input: {
  assignmentId: string;
  newCourtId: string;
  isPrimary?: boolean;
}): Promise<{ ok: boolean; assignmentId?: string; error?: string }> {
  const { data, error } = await supabase.rpc("rivieracam_admin_reassign_camera", {
    p_assignment_id: input.assignmentId,
    p_new_court_id: input.newCourtId,
    p_is_primary: Boolean(input.isPrimary),
  });
  if (error) return { ok: false, error: error.message };
  const row = data as { ok?: boolean; assignmentId?: string; error?: string };
  return {
    ok: row?.ok === true,
    assignmentId: row?.assignmentId,
    error: row?.error,
  };
}

export async function adminGetPreview(assignmentId: string): Promise<{
  ok: boolean;
  playbackUrl?: string | null;
  clubName?: string;
  courtName?: string;
  cameraName?: string;
  angleLabel?: string | null;
  signalState?: string;
  sourceKind?: string;
  offersLive?: boolean;
  offersDvr?: boolean;
  error?: string;
}> {
  const { data, error } = await supabase.rpc("rivieracam_admin_get_preview", {
    p_assignment_id: assignmentId,
  });
  if (error) return { ok: false, error: error.message };
  const row = data as Record<string, unknown>;
  if (row?.ok !== true) {
    return { ok: false, error: String(row?.error || "preview_failed") };
  }
  return {
    ok: true,
    playbackUrl: (row.playbackUrl as string) || null,
    clubName: String(row.clubName || ""),
    courtName: String(row.courtName || ""),
    cameraName: String(row.cameraName || ""),
    angleLabel: (row.angleLabel as string) || null,
    signalState: String(row.signalState || ""),
    sourceKind: String(row.sourceKind || ""),
    offersLive: Boolean(row.offersLive),
    offersDvr: Boolean(row.offersDvr),
  };
}

/** Directo autenticado para master admin (Bearer). No expone el túnel. */
export async function adminLoadLivePreview(assignmentId: string): Promise<{
  ok: boolean;
  status?: string;
  hlsUrl?: string;
  message?: string;
  error?: string;
}> {
  const { data: sess } = await supabase.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) {
    return { ok: false, error: "Sin sesión de administrador" };
  }
  try {
    const res = await fetch(
      `/api/rivieracam/live?assignmentId=${encodeURIComponent(assignmentId)}`,
      {
        method: "GET",
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      status?: string;
      hlsUrl?: string;
      message?: string;
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        error:
          data.error === "unauthenticated"
            ? "No autorizado para probar el directo"
            : data.error || `HTTP ${res.status}`,
      };
    }
    if (data.ok && data.status === "live" && data.hlsUrl) {
      return { ok: true, status: "live", hlsUrl: data.hlsUrl };
    }
    return {
      ok: false,
      status: data.status || "offline",
      message: data.message || "Directo no disponible",
      error: data.message || data.error || "offline",
    };
  } catch {
    return { ok: false, error: "No se pudo consultar el directo" };
  }
}
