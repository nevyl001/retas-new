/**
 * POST/GET /api/rivieracam/connector?op=heartbeat|jobs|claim|upload|complete
 * Un solo serverless (límite Hobby) para el puente local del club.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json, readJsonBody } = require("./_lib/http");
const {
  loadConnectorFromRequest,
  parseSourceRef,
  utcToDeviceLocal,
} = require("./_lib/connectorAuth");
const {
  STALE_CLAIM_MINUTES,
  isWatermarkedOrigin,
  prioritizeConnectorJobs,
  findStaleClaimJobIds,
  parseConnectorCapabilities,
  connectorCanProcessJob,
  validateCompleteWatermark,
} = require("./_lib/clipPolicy");
const { safeLogError } = require("./_lib/safeLog");
const {
  readFastPollUntilIso,
  fastPollFromJobs,
} = require("./_lib/fastPoll");

const CLIP_TTL_DAYS = 7;

function opOf(req) {
  const q = String(req.query?.op || "").trim().toLowerCase();
  if (q) return q;
  const url = String(req.url || "");
  if (url.includes("heartbeat")) return "heartbeat";
  if (url.includes("jobs-claim") || url.includes("claim")) return "claim";
  if (url.includes("upload")) return "upload";
  if (url.includes("jobs-complete") || url.includes("complete")) return "complete";
  if (url.includes("jobs")) return "jobs";
  return "";
}

function normalizeCoverageDateList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const d = String(item || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || seen.has(d)) continue;
    seen.add(d);
    out.push(d);
  }
  return out;
}

/**
 * Fusiona meta del puente con pedidos de inventario hechos por la API.
 * Conserva vodCoverageRequests hasta que el puente las ack-ee o publique byDate.
 */
function mergeConnectorMeta(existing, incoming) {
  const prev = existing && typeof existing === "object" ? existing : {};
  const next = incoming && typeof incoming === "object" ? incoming : {};
  const merged = { ...prev, ...next };

  const prevByDate =
    prev.vodCoverageByDate && typeof prev.vodCoverageByDate === "object"
      ? prev.vodCoverageByDate
      : {};
  const nextByDate =
    next.vodCoverageByDate && typeof next.vodCoverageByDate === "object"
      ? next.vodCoverageByDate
      : {};
  const byDate = { ...prevByDate, ...nextByDate };
  merged.vodCoverageByDate = byDate;

  const prevDates = Array.isArray(prev.recordedDates) ? prev.recordedDates : [];
  const nextDates = Array.isArray(next.recordedDates) ? next.recordedDates : [];
  if (nextDates.length) {
    merged.recordedDates = normalizeCoverageDateList(nextDates);
  } else if (prevDates.length) {
    merged.recordedDates = normalizeCoverageDateList(prevDates);
  }

  const ack = new Set(normalizeCoverageDateList(next.vodCoverageAckDates));
  // Pedidos que la API escribió en meta (prev). El puente no reescribe la cola;
  // solo envía acks + byDate.
  const prevReqs = normalizeCoverageDateList(prev.vodCoverageRequests);
  const kept = [];
  const seen = new Set();
  for (const d of prevReqs) {
    if (seen.has(d) || ack.has(d)) continue;
    if (byDate[d] && Array.isArray(byDate[d].segments)) continue;
    seen.add(d);
    kept.push(d);
  }
  merged.vodCoverageRequests = kept;
  delete merged.vodCoverageAckDates;

  // Pre-warm R2: fusionar slots por fecha (unión, no reemplazo destructivo).
  const prevWarm =
    prev.r2WarmByDate && typeof prev.r2WarmByDate === "object"
      ? prev.r2WarmByDate
      : {};
  const nextWarm =
    next.r2WarmByDate && typeof next.r2WarmByDate === "object"
      ? next.r2WarmByDate
      : {};
  const warmDates = new Set([
    ...Object.keys(prevWarm),
    ...Object.keys(nextWarm),
  ]);
  if (warmDates.size) {
    const mergedWarm = {};
    for (const d of warmDates) {
      const a = prevWarm[d] && typeof prevWarm[d] === "object" ? prevWarm[d] : {};
      const b = nextWarm[d] && typeof nextWarm[d] === "object" ? nextWarm[d] : {};
      const slotSet = new Set();
      for (const src of [a.slots, b.slots]) {
        if (!Array.isArray(src)) continue;
        for (const s of src) slotSet.add(String(s));
      }
      mergedWarm[d] = {
        channel: b.channel != null ? b.channel : a.channel != null ? a.channel : 0,
        slots: Array.from(slotSet).sort(),
        updatedAt:
          b.updatedAt || a.updatedAt || new Date().toISOString(),
      };
    }
    merged.r2WarmByDate = mergedWarm;
  }
  if (next.clubSlug) merged.clubSlug = String(next.clubSlug);
  if (typeof next.r2WarmEnabled === "boolean") {
    merged.r2WarmEnabled = next.r2WarmEnabled;
  }
  return merged;
}

async function handleHeartbeat(admin, connector, req, res) {
  const body = (await readJsonBody(req)) || {};
  if (body.clubId && String(body.clubId) !== String(connector.clubId)) {
    json(res, 403, { ok: false, error: "club_mismatch" });
    return;
  }

  const presenceOnly = body.presenceOnly === true;
  const hasIncomingMeta = body.meta && typeof body.meta === "object";

  // Presence ligera: solo last_seen_at (sin reescribir meta ni cámaras).
  if (presenceOnly || !hasIncomingMeta) {
    const nowIso = new Date().toISOString();
    const { data: freshPresence, error: touchErr } = await admin
      .from("rivieracam_connectors")
      .update({
        last_seen_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", connector.id)
      .select("coverage:meta->vodCoverageRequests,fast_poll_until:meta->fastPollUntil")
      .maybeSingle();
    if (touchErr || !freshPresence) {
      if (touchErr) safeLogError("connector/heartbeat_presence", touchErr);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
    const existingMeta = {
      vodCoverageRequests: freshPresence.coverage,
      fastPollUntil: freshPresence.fast_poll_until,
    };
    json(res, 200, {
      ok: true,
      connectorId: connector.id,
      clubId: connector.clubId,
      presenceOnly: true,
      vodCoverageRequests: normalizeCoverageDateList(
        existingMeta.vodCoverageRequests
      ),
      fastPollUntil: readFastPollUntilIso(existingMeta),
    });
    return;
  }

  const incoming = body.meta;
  // Releer meta: la API puede haber encolado vodCoverageRequests desde el
  // load inicial del Bearer.
  const { data: freshRow, error: readError } = await admin
    .from("rivieracam_connectors")
    .select("meta")
    .eq("id", connector.id)
    .maybeSingle();
  // Nunca sobrescribir los metadatos si la lectura completa falló.
  if (readError || !freshRow) {
    if (readError) safeLogError("connector/heartbeat_read", readError);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }
  const meta = mergeConnectorMeta(freshRow.meta || {}, incoming);
  const { error } = await admin
    .from("rivieracam_connectors")
    .update({
      last_seen_at: new Date().toISOString(),
      meta,
      updated_at: new Date().toISOString(),
    })
    .eq("id", connector.id);
  if (error) {
    safeLogError("connector/heartbeat", error);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  // Propagate live presence solo a cámaras de este puente (source_ref / live_input_id).
  // Nunca uses un URL global RIVIERACAM_LIVE_HLS_URL.
  const liveState = String(meta.liveState || "");
  const liveInputId = meta.liveInputId
    ? String(meta.liveInputId)
    : "pilot_local_hls";
  if (liveState === "live" || liveState === "offline") {
    const patch = {
      live_status: liveState === "live" ? "live" : "offline",
      live_last_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (typeof meta.latencyEstimateMs === "number") {
      patch.live_latency_ms = Math.max(
        0,
        Math.min(60000, meta.latencyEstimateMs)
      );
    }
    const liveMode = String(meta.liveMode || "");
    const isCfUid =
      liveMode === "cf_stream" &&
      liveInputId &&
      liveInputId !== "pilot_local_hls" &&
      !/^https?:\/\//i.test(liveInputId);

    // Cloudflare Stream: UID en live_input_id; limpia túnel viejo para que
    // el jugador no siga pidiendo manifiestos a localhost.run.
    if (isCfUid) {
      patch.live_input_id = liveInputId;
      patch.live_playback_id = null;
    } else if (
      meta.hlsPublicBase &&
      String(meta.hlsPublicBase).startsWith("https://")
    ) {
      patch.live_playback_id = String(meta.hlsPublicBase).replace(/\/$/, "");
      patch.live_input_id = liveInputId;
    }

    const alias = String(meta.recorderAlias || "").trim();
    const channel =
      meta.liveChannel != null && meta.liveChannel !== ""
        ? Number(meta.liveChannel)
        : null;

    if (alias && channel != null && !Number.isNaN(channel)) {
      const { data: cams } = await admin
        .from("rivieracam_cameras")
        .select("id, source_ref, live_input_id")
        .eq("club_id", connector.clubId);
      const ids = (cams || [])
        .filter((c) => {
          const p = parseSourceRef(c.source_ref);
          if (p && p.alias === alias && Number(p.channel) === channel) {
            if (isCfUid) {
              // Migrar piloto / túnel → UID CF, o refrescar el mismo UID.
              const cur = String(c.live_input_id || "");
              return (
                cur === liveInputId ||
                cur === "pilot_local_hls" ||
                cur === "" ||
                /^https?:\/\//i.test(cur)
              );
            }
            // local_hls: siempre el canal del alias, aunque quede un UID CF
            // huérfano (sin Stream contratado) que ocultaría el túnel.
            return true;
          }
          return String(c.live_input_id || "") === liveInputId;
        })
        .map((c) => c.id);
      if (ids.length) {
        if (!isCfUid && patch.live_playback_id) {
          // Restaurar origen piloto cuando el puente publica túnel.
          patch.live_input_id = "pilot_local_hls";
        }
        await admin.from("rivieracam_cameras").update(patch).in("id", ids);
      }
    } else {
      await admin
        .from("rivieracam_cameras")
        .update(patch)
        .eq("club_id", connector.clubId)
        .eq("live_input_id", liveInputId);
    }
  }

  json(res, 200, {
    ok: true,
    connectorId: connector.id,
    clubId: connector.clubId,
    vodCoverageRequests: normalizeCoverageDateList(meta.vodCoverageRequests),
    fastPollUntil: readFastPollUntilIso(meta),
  });
}

async function handleJobs(admin, connector, req, res) {
  const caps = parseConnectorCapabilities(
    req.headers["x-rivieracam-capabilities"],
    connector.meta
  );
  const { data: jobs, error } = await admin
    .from("rivieracam_clip_jobs")
    .select(
      "id, assignment_id, club_id, court_id, camera_id, start_at, end_at, status, origin, dedupe_key, created_at"
    )
    .eq("club_id", connector.clubId)
    .in("status", ["queued", "uploading"])
    .order("created_at", { ascending: true })
    .limit(25);

  if (error) {
    safeLogError("connector/jobs", error);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  const { ordered, supersededScrubIds } = prioritizeConnectorJobs(jobs || []);

  if (supersededScrubIds.length > 0) {
    try {
      await admin
        .from("rivieracam_clip_jobs")
        .update({
          status: "expired",
          error_code: "superseded_scrub",
          error_message: "Reemplazado por otra búsqueda más reciente",
          updated_at: new Date().toISOString(),
        })
        .in("id", supersededScrubIds)
        .eq("status", "queued");
    } catch (e) {
      safeLogError("connector/jobs_supersede", e);
    }
  }

  const eligible = ordered.filter((j) => connectorCanProcessJob(j, caps));
  const out = [];
  for (const j of eligible.slice(0, 10)) {
    const { data: cam } = await admin
      .from("rivieracam_cameras")
      .select("source_ref, source_kind")
      .eq("id", j.camera_id)
      .maybeSingle();
    const { data: court } = await admin
      .from("rivieracam_courts")
      .select("time_zone")
      .eq("id", j.court_id)
      .maybeSingle();
    const parsed = parseSourceRef(cam?.source_ref);
    const tz = court?.time_zone || "America/Mexico_City";
    const origin = j.origin || "dvr";
    out.push({
      id: j.id,
      assignmentId: j.assignment_id,
      startAt: j.start_at,
      endAt: j.end_at,
      createdAt: j.created_at || null,
      sourceRef: cam?.source_ref || null,
      localFrom: utcToDeviceLocal(j.start_at, tz),
      localTo: utcToDeviceLocal(j.end_at, tz),
      channel: parsed.channel,
      recorderAlias: parsed.alias,
      origin,
      dedupeKey: j.dedupe_key || null,
      requiresWatermark: isWatermarkedOrigin(origin),
    });
  }
  // Misma lectura de jobs: sin query extra. Tiene prioridad sobre meta legacy.
  const fromJobs = fastPollFromJobs(jobs || []);
  const fromMeta = readFastPollUntilIso(
    connector.meta && typeof connector.meta === "object" ? connector.meta : null
  );
  const fastPollUntil = fromJobs.fastPollUntil || fromMeta;
  json(res, 200, {
    ok: true,
    jobs: out,
    fastPollUntil,
    hasPendingJobs: fromJobs.hasPendingJobs || out.length > 0,
  });
}

async function handleRecoverStale(admin, connector, req, res) {
  const body = (await readJsonBody(req)) || {};
  const staleMinutes = Number(body.staleMinutes || STALE_CLAIM_MINUTES);
  const onStartup = body.onStartup === true;

  const { data: rows, error } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, status, connector_id, claimed_at, updated_at, created_at")
    .eq("club_id", connector.clubId)
    .in("status", ["claimed", "uploading"])
    .limit(50);

  if (error) {
    safeLogError("connector/recover_stale", error);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  const staleIds = findStaleClaimJobIds(rows || [], {
    connectorId: connector.id,
    onStartup,
    staleMinutes,
  });

  if (staleIds.length > 0) {
    const nowIso = new Date().toISOString();
    const { error: updErr } = await admin
      .from("rivieracam_clip_jobs")
      .update({
        status: "failed",
        error_code: "stale_claim",
        error_message:
          "El equipo del club se reinició o tardó demasiado; vuelve a intentarlo.",
        updated_at: nowIso,
      })
      .in("id", staleIds)
      .eq("club_id", connector.clubId)
      .in("status", ["claimed", "uploading"]);
    if (updErr) {
      safeLogError("connector/recover_stale_upd", updErr);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }
  }

  json(res, 200, {
    ok: true,
    recoveredCount: staleIds.length,
    recoveredIds: staleIds,
    staleMinutes,
  });
}

async function handleClaim(admin, connector, req, res) {
  const body = (await readJsonBody(req)) || {};
  const jobId = String(body.jobId || "").trim();
  if (!jobId) {
    json(res, 400, { ok: false, error: "job_required" });
    return;
  }
  const { data: job } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, club_id, status")
    .eq("id", jobId)
    .maybeSingle();
  if (!job || String(job.club_id) !== String(connector.clubId)) {
    json(res, 404, { ok: false, error: "not_found" });
    return;
  }
  if (!["queued", "uploading"].includes(job.status)) {
    json(res, 409, { ok: false, error: "not_claimable" });
    return;
  }
  const { error } = await admin
    .from("rivieracam_clip_jobs")
    .update({
      status: "claimed",
      connector_id: connector.id,
      claimed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      error_code: null,
      error_message: null,
    })
    .eq("id", jobId)
    .eq("club_id", connector.clubId);
  if (error) {
    safeLogError("connector/claim", error);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }
  json(res, 200, { ok: true, jobId });
}

async function handleUpload(admin, connector, req, res) {
  const body = (await readJsonBody(req)) || {};
  const jobId = String(body.jobId || "").trim();
  if (!jobId) {
    json(res, 400, { ok: false, error: "job_required" });
    return;
  }
  const { data: job } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, club_id, status, connector_id")
    .eq("id", jobId)
    .maybeSingle();
  if (!job || String(job.club_id) !== String(connector.clubId)) {
    json(res, 404, { ok: false, error: "not_found" });
    return;
  }
  if (!["claimed", "uploading"].includes(job.status)) {
    json(res, 409, { ok: false, error: "not_uploadable" });
    return;
  }
  if (job.connector_id && String(job.connector_id) !== String(connector.id)) {
    json(res, 403, { ok: false, error: "connector_mismatch" });
    return;
  }
  const storagePath = `${connector.clubId}/${jobId}.mp4`;
  const { data: signed, error } = await admin.storage
    .from("rivieracam-clips")
    .createSignedUploadUrl(storagePath);
  if (error || !signed?.signedUrl) {
    safeLogError("connector/upload", error || new Error("no_signed"));
    json(res, 503, { ok: false, error: "sign_failed" });
    return;
  }
  await admin
    .from("rivieracam_clip_jobs")
    .update({
      status: "uploading",
      connector_id: connector.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);
  json(res, 200, {
    ok: true,
    uploadUrl: signed.signedUrl,
    storagePath,
    token: signed.token || null,
  });
}

async function handleComplete(admin, connector, req, res) {
  const body = (await readJsonBody(req)) || {};
  const jobId = String(body.jobId || "").trim();
  if (!jobId) {
    json(res, 400, { ok: false, error: "job_required" });
    return;
  }
  const { data: job } = await admin
    .from("rivieracam_clip_jobs")
    .select("id, club_id, status, origin, dedupe_key")
    .eq("id", jobId)
    .maybeSingle();
  if (!job || String(job.club_id) !== String(connector.clubId)) {
    json(res, 404, { ok: false, error: "not_found" });
    return;
  }
  if (body.ok === false) {
    await admin
      .from("rivieracam_clip_jobs")
      .update({
        status: "failed",
        error_code: String(body.errorCode || "failed").slice(0, 80),
        error_message: body.errorMessage
          ? String(body.errorMessage).slice(0, 500)
          : null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", jobId);
    json(res, 200, { ok: true, status: "failed" });
    return;
  }
  const wmCheck = validateCompleteWatermark(job, body);
  if (!wmCheck.ok) {
    json(res, 400, {
      ok: false,
      error: wmCheck.error,
      message: wmCheck.message,
    });
    return;
  }
  const storagePath = String(body.storagePath || "").trim();
  if (!storagePath.startsWith(`${connector.clubId}/`)) {
    json(res, 400, { ok: false, error: "invalid_storage_path" });
    return;
  }
  const expiresAt = new Date(
    Date.now() + CLIP_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();
  const readyAt = new Date().toISOString();
  const { error: clipErr } = await admin.from("rivieracam_clips").upsert(
    {
      job_id: jobId,
      storage_path: storagePath,
      duration_ms:
        typeof body.durationMs === "number" ? body.durationMs : null,
      byte_size: typeof body.byteSize === "number" ? body.byteSize : null,
      sha256: body.sha256 ? String(body.sha256) : null,
      content_type: "video/mp4",
      ready_at: readyAt,
      expires_at: expiresAt,
    },
    { onConflict: "job_id" }
  );
  if (clipErr) {
    safeLogError("connector/complete", clipErr);
    json(res, 503, { ok: false, error: "clip_persist_failed" });
    return;
  }
  // timings viaja en el body de la transición ready ya existente (sin write extra).
  // Se deja en error_message solo como JSON diagnóstico compacto si viene;
  // el GET de clips no lo expone en status ready.
  let timingsNote = null;
  if (body.timings && typeof body.timings === "object") {
    try {
      timingsNote = JSON.stringify({ timings: body.timings }).slice(0, 900);
    } catch {
      timingsNote = null;
    }
  }
  await admin
    .from("rivieracam_clip_jobs")
    .update({
      status: "ready",
      ready_at: readyAt,
      expires_at: expiresAt,
      connector_id: connector.id,
      error_code: null,
      error_message: timingsNote,
      updated_at: readyAt,
    })
    .eq("id", jobId);
  json(res, 200, { ok: true, status: "ready" });
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const op = opOf(req);
  if (!op) {
    json(res, 400, { ok: false, error: "op_required" });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("connector", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const connector = await loadConnectorFromRequest(admin, req, op);
    if (!connector) {
      json(res, 401, { ok: false, error: "unauthorized" });
      return;
    }

    if (op === "heartbeat") {
      if (req.method !== "POST") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleHeartbeat(admin, connector, req, res);
      return;
    }
    if (op === "jobs") {
      if (req.method !== "GET") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleJobs(admin, connector, req, res);
      return;
    }
    if (op === "claim") {
      if (req.method !== "POST") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleClaim(admin, connector, req, res);
      return;
    }
    if (op === "upload") {
      if (req.method !== "POST") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleUpload(admin, connector, req, res);
      return;
    }
    if (op === "complete") {
      if (req.method !== "POST") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleComplete(admin, connector, req, res);
      return;
    }
    if (op === "recover_stale") {
      if (req.method !== "POST") {
        json(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      await handleRecoverStale(admin, connector, req, res);
      return;
    }

    json(res, 400, { ok: false, error: "unknown_op" });
  } catch (err) {
    safeLogError("connector", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
