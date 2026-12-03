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
  sourceKind: "https_playback" | "pending_connector" | string;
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

export async function adminLinkCamera(input: {
  clubId: string;
  courtId: string;
  name: string;
  angleLabel?: string;
  isPrimary?: boolean;
  sourceKind: "https_playback" | "pending_connector";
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
  sourceKind: "https_playback" | "pending_connector";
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
  };
}
