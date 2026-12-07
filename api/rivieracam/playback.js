/**
 * GET /api/rivieracam/playback?assignmentId=&at=
 * Ventana scrub alineada a slots de 15 min (origin scrub_play, pipeline pv2).
 * El jugador elige horario de partido; dentro del slot el seek es local en el MP4.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { utcToDeviceLocal, parseSourceRef } = require("./_lib/connectorAuth");
const {
  buildClipDedupeKey,
  hasCurrentPipelineVersion,
  SIGNED_URL_TTL_SEC,
} = require("./_lib/clipPolicy");
const {
  isWithinAuthorizedHours,
  isAuthorizedSlotStartMin,
  OUTSIDE_AUTHORIZED_HOURS_MESSAGE,
} = require("./_lib/scheduleWindow");
const {
  civilDateInTimeZone,
  validateCoverageDate,
} = require("./_lib/civilDate");
const { safeLogError } = require("./_lib/safeLog");
const {
  isR2Configured,
  snapStartMin,
  getR2SignedGetUrl,
  resolveR2KeyForSlot,
  civilLocalToUtcMs,
  resolveClubSlug,
  findLatestR2Block,
  SIGNED_GET_TTL_SEC,
} = require("./_lib/r2");

/** 15 min: equilibrio entre 1 espera al NVR y seek libre en el teléfono. */
const CLIP_WINDOW_SEC = 15 * 60;
const SLOT_MS = CLIP_WINDOW_SEC * 1000;

function windowAround(atIso) {
  const t = Date.parse(atIso);
  if (!Number.isFinite(t)) {
    const start = new Date();
    return {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + SLOT_MS).toISOString(),
    };
  }
  // Slot fijo: 16:00–16:15, 16:15–16:30… Prefetch y «Ver» comparten dedupe_key.
  const startMs = Math.floor(t / SLOT_MS) * SLOT_MS;
  const endMs = startMs + SLOT_MS;
  return {
    startAt: new Date(startMs).toISOString(),
    endAt: new Date(endMs).toISOString(),
  };
}

/**
 * Busca una ventana scrub_play vigente con pipeline pv2 que cubra atIso.
 * Ignora clips viejos acelerados (pre-pv2) y clips de descarga (history_mark/live_mark).
 */
async function findCurrentScrubJob(admin, assignmentId, atIso) {
  const { data: rows } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, status, origin, dedupe_key, start_at, end_at, expires_at")
    .eq("assignment_id", assignmentId)
    .eq("origin", "scrub_play")
    .lte("start_at", atIso)
    .gt("end_at", atIso)
    .in("status", ["ready", "uploading", "claimed", "queued"])
    .order("created_at", { ascending: false })
    .limit(10);

  const valid = (rows || []).filter((r) =>
    hasCurrentPipelineVersion(r.dedupe_key, "scrub_play")
  );
  if (!valid.length) return null;

  const priority = { ready: 0, uploading: 1, claimed: 2, queued: 3 };
  valid.sort((a, b) => (priority[a.status] ?? 9) - (priority[b.status] ?? 9));

  for (const job of valid) {
    if (job.status === "ready") {
      const { data: clip } = await admin
        .from("rivieracam_clips")
        .select("storage_path, expires_at")
        .eq("job_id", job.id)
        .maybeSingle();
      if (
        clip?.storage_path &&
        (!clip.expires_at || Date.parse(clip.expires_at) > Date.now())
      ) {
        return { kind: "ready", job, storagePath: clip.storage_path };
      }
      continue;
    }
    return { kind: "preparing", job };
  }
  return null;
}

async function enqueueScrubJob(admin, row, startAt, endAt) {
  const dedupeKey = buildClipDedupeKey(
    row.assignmentId,
    startAt,
    endAt,
    "scrub_play"
  );
  const { data: existing } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, status, start_at, end_at")
    .eq("dedupe_key", dedupeKey)
    .maybeSingle();
  if (
    existing &&
    ["ready", "queued", "claimed", "uploading"].includes(existing.status)
  ) {
    return existing;
  }

  // Cancelar solo scrubs queued que NO se solapan con la nueva ventana.
  // Así el prefetch del mismo slot (o del siguiente) no se mata al pulsar Ver.
  try {
    const { data: queued } = await admin
      .from("rivieracam_clip_jobs")
      .select("id, dedupe_key, start_at, end_at")
      .eq("assignment_id", row.assignmentId)
      .eq("origin", "scrub_play")
      .eq("status", "queued")
      .neq("dedupe_key", dedupeKey)
      .limit(20);
    const startMs = Date.parse(startAt);
    const endMs = Date.parse(endAt);
    const toExpire = (queued || [])
      .filter((j) => {
        const js = Date.parse(j.start_at);
        const je = Date.parse(j.end_at);
        if (!Number.isFinite(js) || !Number.isFinite(je)) return true;
        const overlaps = js < endMs && je > startMs;
        return !overlaps;
      })
      .map((j) => j.id);
    if (toExpire.length) {
      await admin
        .from("rivieracam_clip_jobs")
        .update({
          status: "expired",
          error_code: "superseded_scrub",
          error_message: "Reemplazado por otra búsqueda más reciente",
          updated_at: new Date().toISOString(),
        })
        .in("id", toExpire);
    }
  } catch (err) {
    safeLogError("playback_supersede", err);
  }

  const { data, error } = await admin
    .from("rivieracam_clip_jobs")
    .upsert(
      {
        dedupe_key: dedupeKey,
        assignment_id: row.assignmentId,
        club_id: row.clubId,
        court_id: row.courtId,
        camera_id: row.cameraId,
        start_at: startAt,
        end_at: endAt,
        status: "queued",
        origin: "scrub_play",
        connector_id: null,
        claimed_at: null,
        ready_at: null,
        expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
        updated_at: new Date().toISOString(),
        error_code: null,
        error_message: null,
      },
      { onConflict: "dedupe_key" }
    )
    .select("id, status, start_at, end_at")
    .maybeSingle();
  if (error) throw error;
  return data;
}

async function resolveAssignmentMeta(admin, assignmentId) {
  const { data: asg } = await admin
    .from("rivieracam_camera_assignments")
    .select(
      "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(name, angle_label, offers_live, offers_dvr, source_kind, source_ref), rivieracam_courts(name, time_zone)"
    )
    .eq("id", assignmentId)
    .maybeSingle();
  if (!asg || asg.valid_to || !asg.published) return null;
  return {
    assignmentId: asg.id,
    clubId: asg.club_id,
    courtId: asg.court_id,
    cameraId: asg.camera_id,
    cameraName: asg.rivieracam_cameras?.name || null,
    angleLabel: asg.rivieracam_cameras?.angle_label || null,
    courtName: asg.rivieracam_courts?.name || null,
    offersLive: Boolean(asg.rivieracam_cameras?.offers_live),
    offersDvr: Boolean(asg.rivieracam_cameras?.offers_dvr),
    sourceKind: asg.rivieracam_cameras?.source_kind || "club_connector",
    sourceRef: asg.rivieracam_cameras?.source_ref || null,
    timeZone: asg.rivieracam_courts?.time_zone || "America/Mexico_City",
  };
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "GET") {
    json(res, 405, { ok: false, error: "method_not_allowed" });
    return;
  }

  const assignmentId = String(req.query?.assignmentId || "").trim();
  if (!assignmentId) {
    json(res, 400, { ok: false, error: "assignment_required" });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("playback", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const cloudOnly =
      String(req.query?.cloudOnly || req.query?.cloud || "").trim() === "1" ||
      String(req.query?.mode || "").trim().toLowerCase() === "cloud";
    const wantLatest =
      String(req.query?.latest || "").trim() === "1" ||
      String(req.query?.at || "").trim().toLowerCase() === "latest";
    const r2KeyParam = String(req.query?.r2Key || req.query?.key || "").trim();
    const atRaw = String(req.query?.at || "").trim();
    const dateLitEarly = String(req.query?.date || "").trim();
    const startMinLitEarly = Number(req.query?.startMin);
    // Si viene r2Key / date+startMin, el reloj sale del tramo pedido (no Date.now).
    let atMs = NaN;
    if (r2KeyParam) {
      const m =
        /^[^/]+\/ch\d+\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i.exec(
          r2KeyParam
        );
      if (m) {
        const startMin = Number(m[2]) * 60 + Number(m[3]);
        const ms = civilLocalToUtcMs(
          m[1],
          startMin,
          "America/Mexico_City"
        );
        if (Number.isFinite(ms)) atMs = ms;
      }
    }
    if (
      !Number.isFinite(atMs) &&
      /^\d{4}-\d{2}-\d{2}$/.test(dateLitEarly) &&
      Number.isFinite(startMinLitEarly)
    ) {
      const ms = civilLocalToUtcMs(
        dateLitEarly,
        snapStartMin(startMinLitEarly),
        "America/Mexico_City"
      );
      if (Number.isFinite(ms)) atMs = ms;
    }
    if (!Number.isFinite(atMs)) {
      atMs = wantLatest
        ? Date.now()
        : atRaw && atRaw !== "latest"
          ? Date.parse(atRaw)
          : Date.now();
    }
    if (!Number.isFinite(atMs) && !r2KeyParam) {
      json(res, 400, { ok: false, error: "invalid_timestamp" });
      return;
    }
    if (!Number.isFinite(atMs)) atMs = Date.now();
    let atIso = new Date(atMs).toISOString();

    const { data, error } = await admin.rpc("rivieracam_player_playback", {
      p_assignment_id: assignmentId,
      p_at: atIso,
    });
    if (error) {
      safeLogError("playback", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    const timeZone = data?.timeZone || "America/Mexico_City";
    if (!isWithinAuthorizedHours(atIso, timeZone)) {
      json(res, 404, {
        ok: false,
        error: "outside_authorized_hours",
        status: "gap",
        message: OUTSIDE_AUTHORIZED_HOURS_MESSAGE,
      });
      return;
    }

    if (data?.ok === true && data.playbackUrl && !data.storagePath) {
      json(res, 200, {
        ok: true,
        playbackUrl: data.playbackUrl,
        cameraName: data.cameraName,
        angleLabel: data.angleLabel,
        courtName: data.courtName,
        offersLive: Boolean(data.offersLive),
        offersDvr: Boolean(data.offersDvr),
        timeZone,
        sourceKind: data.sourceKind || "https_playback",
        status: "ready",
        windowSec: CLIP_WINDOW_SEC,
      });
      return;
    }

    const errCode = data?.error || "not_available";
    // outside_assignment_window: la RPC corta si p_at < valid_from. Para DVR
    // publicado y activo seguimos con scrub si el día cae en la retención (el
    // NVR puede tener grabación de antes de publicar la asignación).
    const softErrors = [
      "preparing",
      "needs_job",
      "no_playable_video",
      "outside_assignment_window",
    ];
    if (data?.ok !== true && !softErrors.includes(errCode)) {
      if (errCode === "pending_connector") {
        json(res, 404, {
          ok: false,
          error: "pending_connector",
          status: "pending",
        });
        return;
      }
      json(res, 404, {
        ok: false,
        error: errCode,
        status: "gap",
        message: "Sin grabación en este horario",
      });
      return;
    }

    // Para club_connector: filtrar estrictamente por scrub_play + pv2
    // (evita servir MP4 acelerados pre-pv2 o colisionar con jobs history_mark).
    const meta =
      data?.clubId && data?.courtId && data?.cameraId
        ? {
            assignmentId,
            clubId: data.clubId,
            courtId: data.courtId,
            cameraId: data.cameraId,
            cameraName: data.cameraName,
            angleLabel: data.angleLabel,
            courtName: data.courtName,
            offersLive: Boolean(data.offersLive),
            offersDvr: Boolean(data.offersDvr),
            sourceKind: data.sourceKind || "club_connector",
            sourceRef: data.sourceRef || null,
            timeZone,
          }
        : await resolveAssignmentMeta(admin, assignmentId);

    if (!meta) {
      json(res, 404, {
        ok: false,
        error: "not_found",
        status: "gap",
        message: "Sin grabación en este horario",
      });
      return;
    }

    if (errCode === "outside_assignment_window") {
      if (!meta.offersDvr || meta.sourceKind !== "club_connector") {
        json(res, 404, {
          ok: false,
          error: "outside_assignment_window",
          status: "gap",
          message: "Sin grabación en este horario",
        });
        return;
      }
      const civil = civilDateInTimeZone(meta.timeZone, new Date(atIso));
      const dateOk = validateCoverageDate(civil, meta.timeZone);
      if (!dateOk.ok) {
        json(res, 404, {
          ok: false,
          error: dateOk.error,
          status: "gap",
          message:
            dateOk.error === "date_too_old"
              ? "Solo se consultan las últimas 48 horas"
              : "Sin grabación en este horario",
        });
        return;
      }
    }

    // Prefijo R2: firmar clave literal (r2Key) o slot local sin reescribir por UTC.
    if (isR2Configured() && meta.sourceKind === "club_connector") {
      try {
        const parsed = parseSourceRef(meta.sourceRef);
        let clubSlug = resolveClubSlug(meta.clubId, null);
        if (meta.clubId) {
          const { data: cons } = await admin
            .from("rivieracam_connectors")
            .select("meta")
            .eq("club_id", meta.clubId)
            .is("revoked_at", null);
          for (const c of cons || []) {
            if (c.meta?.clubSlug) {
              clubSlug = resolveClubSlug(meta.clubId, c.meta);
              break;
            }
          }
        }

        let objectKey = null;
        let startMin = null;
        let civil = null;

        // Solo `latest=1` pide el último bloque global.
        if (wantLatest && !r2KeyParam) {
          const latest = await findLatestR2Block(clubSlug, parsed.channel);
          if (latest) {
            objectKey = latest.objectKey;
            startMin = latest.startMin;
            civil = latest.date;
          }
        }

        if (!objectKey) {
          // Literales del cliente (date + startMin) o derivados del at local.
          const dateLit = String(req.query?.date || "").trim();
          const startMinLit = Number(req.query?.startMin);
          if (
            /^\d{4}-\d{2}-\d{2}$/.test(dateLit) &&
            Number.isFinite(startMinLit)
          ) {
            civil = dateLit;
            startMin = snapStartMin(startMinLit);
          } else if (r2KeyParam) {
            const m =
              /\/(\d{4}-\d{2}-\d{2})\/(\d{2})-(\d{2})\.mp4$/i.exec(r2KeyParam);
            if (m) {
              civil = m[1];
              startMin = Number(m[2]) * 60 + Number(m[3]);
            }
          }
          if (civil == null || startMin == null) {
            civil = civilDateInTimeZone(
              meta.timeZone || "America/Mexico_City",
              new Date(atIso)
            );
            const fmt = new Intl.DateTimeFormat("en-GB", {
              timeZone: meta.timeZone || "America/Mexico_City",
              hour: "2-digit",
              minute: "2-digit",
              hour12: false,
              hourCycle: "h23",
            });
            const parts = Object.fromEntries(
              fmt.formatToParts(new Date(atIso)).map((p) => [p.type, p.value])
            );
            startMin = snapStartMin(
              Number(parts.hour) * 60 + Number(parts.minute)
            );
          }

          const warmFallback = [0];
          if (meta.clubId) {
            const { data: cons } = await admin
              .from("rivieracam_connectors")
              .select("meta")
              .eq("club_id", meta.clubId)
              .is("revoked_at", null);
            for (const c of cons || []) {
              const warmCh = c.meta?.liveChannel ?? c.meta?.r2WarmChannel;
              if (warmCh != null && Number.isFinite(Number(warmCh))) {
                warmFallback.push(Number(warmCh));
              }
            }
          }

          if (
            startMin != null &&
            !isAuthorizedSlotStartMin(snapStartMin(startMin))
          ) {
            json(res, 404, {
              ok: false,
              error: "outside_authorized_hours",
              status: "gap",
              message: OUTSIDE_AUTHORIZED_HOURS_MESSAGE,
            });
            return;
          }

          const resolved = await resolveR2KeyForSlot({
            clubSlug,
            channel: parsed.channel,
            date: civil,
            startMin,
            r2Key: r2KeyParam || null,
            fallbackChannels: warmFallback,
            timeZone: meta.timeZone || timeZone || "America/Mexico_City",
          });
          if (resolved) {
            objectKey = resolved.objectKey;
            startMin = resolved.startMin;
            civil = resolved.date;
          } else {
            objectKey = null;
          }
        }

        if (objectKey) {
          const signedUrl = await getR2SignedGetUrl(
            objectKey,
            SIGNED_GET_TTL_SEC
          );
          if (signedUrl) {
            const winStartMs = civilLocalToUtcMs(
              civil,
              startMin,
              meta.timeZone || "America/Mexico_City"
            );
            const slotStartAt = Number.isFinite(winStartMs)
              ? new Date(winStartMs).toISOString()
              : atIso;
            const slotEndAt = Number.isFinite(winStartMs)
              ? new Date(winStartMs + SLOT_MS).toISOString()
              : new Date(Date.parse(atIso) + SLOT_MS).toISOString();
            json(res, 200, {
              ok: true,
              playbackUrl: signedUrl,
              url: signedUrl,
              mode: "cloud",
              cameraName: meta.cameraName,
              angleLabel: meta.angleLabel,
              courtName: meta.courtName,
              offersLive: meta.offersLive,
              offersDvr: meta.offersDvr,
              timeZone: meta.timeZone,
              sourceKind: meta.sourceKind,
              status: "ready",
              source: "r2",
              r2Key: objectKey,
              cloudDate: civil,
              cloudStartMin: startMin,
              windowStartAt: slotStartAt,
              windowEndAt: slotEndAt,
              windowSec: CLIP_WINDOW_SEC,
            });
            return;
          }
        }

        if (cloudOnly || wantLatest || r2KeyParam) {
          json(res, 404, {
            ok: false,
            error: "cloud_not_ready",
            status: "gap",
            message: "Aún no hay tramo pre-cargado en la nube",
            r2Configured: isR2Configured(),
            cloudDate: civil || null,
            cloudStartMin: startMin,
          });
          return;
        }
      } catch (r2err) {
        safeLogError("playback_r2", r2err);
        if (cloudOnly || r2KeyParam) {
          json(res, 503, { ok: false, error: "r2_unavailable", status: "error" });
          return;
        }
      }
    } else if (cloudOnly || r2KeyParam) {
      json(res, 404, {
        ok: false,
        error: "r2_not_configured",
        status: "gap",
        message: "Nube no configurada",
      });
      return;
    }

    const scrubMatch = await findCurrentScrubJob(admin, assignmentId, atIso);
    if (scrubMatch?.kind === "ready") {
      const { data: signed, error: signErr } = await admin.storage
        .from("rivieracam-clips")
        .createSignedUrl(scrubMatch.storagePath, SIGNED_URL_TTL_SEC);
      if (signErr || !signed?.signedUrl) {
        safeLogError("playback", signErr || new Error("sign_failed"));
        json(res, 503, { ok: false, error: "sign_failed" });
        return;
      }
      json(res, 200, {
        ok: true,
        playbackUrl: signed.signedUrl,
        cameraName: meta.cameraName,
        angleLabel: meta.angleLabel,
        courtName: meta.courtName,
        offersLive: meta.offersLive,
        offersDvr: meta.offersDvr,
        timeZone: meta.timeZone,
        sourceKind: meta.sourceKind,
        status: "ready",
        windowStartAt: scrubMatch.job.start_at || null,
        windowEndAt: scrubMatch.job.end_at || null,
        windowSec: CLIP_WINDOW_SEC,
      });
      return;
    }

    if (scrubMatch?.kind === "preparing") {
      json(res, 202, {
        ok: false,
        error: "preparing",
        status: "preparing",
        jobId: scrubMatch.job.id,
        jobStatus: scrubMatch.job.status,
        message: "Preparando tramo de 15 min…",
        windowSec: CLIP_WINDOW_SEC,
      });
      return;
    }

    // Verificar conectividad del conector antes de encolar un nuevo scrub.
    if (meta.clubId) {
      const { data: cons } = await admin
        .from("rivieracam_connectors")
        .select("last_seen_at")
        .eq("club_id", meta.clubId)
        .is("revoked_at", null);
      // Heartbeat cada ~30s: 120s tolera 2–3 ciclos perdidos por microcortes.
      const cutoff = Date.now() - 120_000;
      const online = (cons || []).some(
        (c) => c.last_seen_at && Date.parse(c.last_seen_at) >= cutoff
      );
      if (!online && meta.sourceRef) {
        json(res, 503, {
          ok: false,
          error: "connector_offline",
          status: "connector_offline",
          message: "Equipo del club desconectado",
        });
        return;
      }
    }

    const { startAt, endAt } = windowAround(atIso);
    try {
      const job = await enqueueScrubJob(admin, meta, startAt, endAt);
      json(res, 202, {
        ok: false,
        error: "searching",
        status: "searching",
        jobId: job?.id,
        message: "Cargando tramo para reproducir…",
        localFrom: utcToDeviceLocal(startAt, meta.timeZone),
        localTo: utcToDeviceLocal(endAt, meta.timeZone),
        windowStartAt: startAt,
        windowEndAt: endAt,
        windowSec: CLIP_WINDOW_SEC,
      });
      return;
    } catch (e) {
      safeLogError("playback_enqueue", e);
      json(res, 503, { ok: false, error: "enqueue_failed" });
      return;
    }
  } catch (err) {
    safeLogError("playback", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
