/**
 * GET /api/rivieracam/coverage?assignmentId=&date=YYYY-MM-DD
 * Cobertura del día civil (TZ del club) desde meta.vodCoverageByDate / vodCoverage.
 * Encola pedido on-demand en meta.vodCoverageRequests si falta el día.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { parseSourceRef } = require("./_lib/connectorAuth");
const {
  DAY_START_MIN,
  DAY_END_MIN,
  clampRangeToAuthorizedHours,
} = require("./_lib/scheduleWindow");
const {
  LOOKBACK_DAYS,
  civilDateInTimeZone,
  validateCoverageDate,
} = require("./_lib/civilDate");
const { safeLogError } = require("./_lib/safeLog");
const {
  cloudSegmentsFromSlots,
  isR2Configured,
  getR2EndpointFingerprint,
  listCloudBlocksWithChannelFallback,
  resolveClubSlug,
} = require("./_lib/r2");

/** Hoy: fresco 6 min. Días pasados: varias horas. */
const COVERAGE_FRESH_TODAY_MS = 6 * 60 * 1000;
const COVERAGE_FRESH_PAST_MS = 6 * 60 * 60 * 1000;
/** No re-encolar el mismo día más de una vez cada 20 s por conector. */
const REQUEST_THROTTLE_MS = 20 * 1000;
/** Máximo de fechas pendientes en cola por conector. */
const MAX_PENDING_REQUESTS = 8;

function pendingDaySegments() {
  return [
    {
      startMin: DAY_START_MIN,
      endMin: DAY_END_MIN,
      kind: "pending",
    },
  ];
}

function gapDaySegments() {
  return [
    {
      startMin: DAY_START_MIN,
      endMin: DAY_END_MIN,
      kind: "gap",
    },
  ];
}

function normalizeSegments(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => {
      const clamped = clampRangeToAuthorizedHours(s.startMin, s.endMin);
      if (!clamped) return null;
      return {
        startMin: clamped.startMin,
        endMin: clamped.endMin,
        kind:
          s.kind === "gap"
            ? "gap"
            : s.kind === "cloud"
              ? "cloud"
              : s.kind === "pending"
                ? "pending"
                : "recorded",
      };
    })
    .filter(Boolean);
}

/**
 * Overlay de tramos en nube (kind=cloud) sobre cobertura NVR.
 * Los slots cloud ganan sobre recorded/gap en ese minuto.
 */
function mergeCloudIntoSegments(baseSegments, cloudSegs) {
  if (!cloudSegs.length) return baseSegments;
  if (!baseSegments.length) return cloudSegs;
  // Raster 15-min: preferir cloud > recorded > pending > gap
  const start = DAY_START_MIN;
  const end = DAY_END_MIN;
  const slot = 15;
  const cells = [];
  for (let m = start; m < end; m += slot) {
    let kind = "gap";
    for (const s of baseSegments) {
      if (m >= s.startMin && m < s.endMin) {
        kind = s.kind === "cloud" ? "cloud" : s.kind;
        break;
      }
    }
    for (const s of cloudSegs) {
      if (m >= s.startMin && m < s.endMin) {
        kind = "cloud";
        break;
      }
    }
    cells.push({ startMin: m, endMin: m + slot, kind });
  }
  // Compactar celdas contiguas del mismo kind
  const out = [];
  for (const c of cells) {
    const last = out[out.length - 1];
    if (last && last.kind === c.kind && last.endMin === c.startMin) {
      last.endMin = c.endMin;
    } else {
      out.push({ ...c });
    }
  }
  return out;
}

/**
 * Fuente de verdad nube = ListObjectsV2 únicamente.
 * Nunca marcar cloud desde meta/Supabase si el objeto no está en R2.
 * date/HH-MM de la clave son literales locales (sin Date/UTC).
 */
async function resolveCloudFromR2(cons, date, channel, clubId, timeZone) {
  const ep = getR2EndpointFingerprint();
  if (!isR2Configured()) {
    return {
      cloudSlots: [],
      cloudSegs: [],
      r2Probe: {
        configured: false,
        slug: null,
        channel: Number(channel) || 0,
        probes: [],
        ...ep,
      },
    };
  }
  let slug = resolveClubSlug(clubId, null);
  for (const c of cons || []) {
    if (c.meta?.clubSlug || c.meta?.club_slug) {
      slug = resolveClubSlug(clubId, c.meta);
      break;
    }
  }
  let blocks = [];
  let r2Probe = {
    configured: isR2Configured(),
    slug,
    channel: Number(channel) || 0,
    probes: [],
    ...ep,
  };
  try {
    const warmFallback = [];
    for (const c of cons || []) {
      const warmCh = c.meta?.liveChannel ?? c.meta?.r2WarmChannel;
      if (warmCh != null && Number.isFinite(Number(warmCh))) {
        warmFallback.push(Number(warmCh));
      }
      warmFallback.push(0);
    }
    const listed = await listCloudBlocksWithChannelFallback(
      slug,
      channel,
      date,
      warmFallback.length ? warmFallback : [0],
      { timeZone: timeZone || "America/Mexico_City" }
    );
    blocks = listed.blocks;
    r2Probe = {
      configured: isR2Configured(),
      slug,
      channel: listed.channel,
      probes: listed.probes || [],
      ...getR2EndpointFingerprint(),
    };
  } catch (e) {
    blocks = [];
    r2Probe.error =
      e instanceof Error ? e.message.slice(0, 180) : "resolve_failed";
  }
  const cloudSlots = blocks.map((b) => ({
    startMin: b.startMin,
    endMin: b.startMin + 15,
    label: b.label,
    r2Key: b.r2Key,
    size: b.size,
    kind: "cloud",
  }));
  // Segmentos compactos para timeline (sin inventar slots).
  const cloudSegs = cloudSegmentsFromSlots(blocks.map((b) => b.startMin));
  // Propagar r2Key al segmento cuando es un único bloque de 15 min.
  const keyedSegs = cloudSegs.map((seg) => {
    if (seg.endMin - seg.startMin === 15) {
      const hit = cloudSlots.find((s) => s.startMin === seg.startMin);
      if (hit) return { ...seg, r2Key: hit.r2Key };
    }
    return seg;
  });
  return { cloudSlots, cloudSegs: keyedSegs, r2Probe };
}

function coverageFreshMs(date, today) {
  return date === today ? COVERAGE_FRESH_TODAY_MS : COVERAGE_FRESH_PAST_MS;
}

function pickCoverageFromMeta(meta, date, parsed, today) {
  if (!meta || typeof meta !== "object") return null;
  const byDate =
    meta.vodCoverageByDate && typeof meta.vodCoverageByDate === "object"
      ? meta.vodCoverageByDate
      : null;
  const candidates = [];
  if (byDate && byDate[date] && typeof byDate[date] === "object") {
    candidates.push(byDate[date]);
  }
  if (meta.vodCoverage && typeof meta.vodCoverage === "object") {
    candidates.push(meta.vodCoverage);
  }

  let soft = null;
  for (const vc of candidates) {
    if (String(vc.date || "") !== date) continue;
    if (
      parsed.alias &&
      vc.alias &&
      String(vc.alias) !== String(parsed.alias)
    ) {
      continue;
    }
    if (
      parsed.alias &&
      Number.isFinite(Number(parsed.channel)) &&
      vc.channel != null &&
      Number(vc.channel) !== Number(parsed.channel)
    ) {
      continue;
    }
    const fetched = Date.parse(vc.fetchedAt || "");
    const freshMs = coverageFreshMs(date, today);
    const fresh =
      Number.isFinite(fetched) && Date.now() - fetched <= freshMs;
    if (Array.isArray(vc.segments) && vc.segments.length) {
      if (fresh) return { vc, fresh: true };
      if (!soft) soft = { vc, fresh: false };
    }
  }
  return soft;
}

function recordedDatesFromMeta(meta) {
  if (!meta || !Array.isArray(meta.recordedDates)) return [];
  return meta.recordedDates
    .map((d) => String(d || "").trim())
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
}

/**
 * Encola fecha en meta.vodCoverageRequests (merge, con throttle).
 */
async function enqueueCoverageRequest(admin, connectorRow, date) {
  // Releer meta justo antes de escribir para no pisar liveState del heartbeat.
  const { data: fresh } = await admin
    .from("rivieracam_connectors")
    .select("id, meta")
    .eq("id", connectorRow.id)
    .maybeSingle();
  const meta =
    fresh?.meta && typeof fresh.meta === "object" ? { ...fresh.meta } : {};
  const reqs = Array.isArray(meta.vodCoverageRequests)
    ? meta.vodCoverageRequests.map((d) => String(d || "").trim())
    : [];
  const throttle =
    meta.vodCoverageRequestAt && typeof meta.vodCoverageRequestAt === "object"
      ? { ...meta.vodCoverageRequestAt }
      : {};
  const last = Date.parse(throttle[date] || "");
  if (Number.isFinite(last) && Date.now() - last < REQUEST_THROTTLE_MS) {
    return { enqueued: false, reason: "throttled" };
  }
  if (reqs.includes(date)) {
    return { enqueued: false, reason: "already_queued" };
  }
  if (reqs.length >= MAX_PENDING_REQUESTS) {
    return { enqueued: false, reason: "queue_full" };
  }
  reqs.push(date);
  meta.vodCoverageRequests = reqs;
  throttle[date] = new Date().toISOString();
  meta.vodCoverageRequestAt = throttle;
  const { error } = await admin
    .from("rivieracam_connectors")
    .update({ meta, updated_at: new Date().toISOString() })
    .eq("id", connectorRow.id);
  if (error) {
    safeLogError("coverage_enqueue", error);
    return { enqueued: false, reason: "update_failed" };
  }
  return { enqueued: true };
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
  const dateRaw = String(req.query?.date || "").trim();
  if (!assignmentId) {
    json(res, 400, { ok: false, error: "assignment_and_date_required" });
    return;
  }

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("coverage", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const { data: asg } = await admin
      .from("rivieracam_camera_assignments")
      .select(
        "id, club_id, court_id, camera_id, published, valid_to, rivieracam_cameras(source_kind, source_ref, offers_dvr), rivieracam_courts(time_zone)"
      )
      .eq("id", assignmentId)
      .maybeSingle();

    if (!asg || asg.valid_to) {
      json(res, 404, { ok: false, error: "not_found" });
      return;
    }
    if (!asg.published) {
      json(res, 404, { ok: false, error: "not_published" });
      return;
    }

    const timeZone =
      (asg.rivieracam_courts && asg.rivieracam_courts.time_zone) ||
      "America/Mexico_City";
    const today = civilDateInTimeZone(timeZone);
    const validated = validateCoverageDate(dateRaw, timeZone, {
      lookbackDays: LOOKBACK_DAYS,
    });
    if (!validated.ok) {
      json(res, 400, {
        ok: false,
        error: validated.error,
        message:
          validated.error === "date_in_future"
            ? "No se puede consultar una fecha futura"
            : validated.error === "date_too_old"
              ? "Solo se consultan las últimas 48 horas"
              : "Fecha inválida",
      });
      return;
    }
    const date = validated.date;

    const cam = asg.rivieracam_cameras || {};
    const sourceKind = cam.source_kind || "pending_connector";
    const parsed = parseSourceRef(cam.source_ref);

    if (sourceKind === "https_playback" && cam.offers_dvr) {
      json(res, 200, {
        ok: true,
        status: "ready",
        connectorOnline: true,
        recordedDates: null,
        segments: [
          {
            startMin: DAY_START_MIN,
            endMin: DAY_END_MIN,
            kind: "recorded",
          },
        ],
      });
      return;
    }

    if (sourceKind !== "club_connector") {
      json(res, 200, {
        ok: true,
        status: "pending",
        connectorOnline: false,
        recordedDates: [],
        segments: pendingDaySegments(),
      });
      return;
    }

    const { data: cons } = await admin
      .from("rivieracam_connectors")
      .select("id, last_seen_at, revoked_at, meta")
      .eq("club_id", asg.club_id)
      .is("revoked_at", null);
    // Heartbeat cada ~30s: 120s tolera 2–3 ciclos perdidos por microcortes.
    const cutoff = Date.now() - 120_000;
    const onlineCons = (cons || []).filter(
      (c) => c.last_seen_at && Date.parse(c.last_seen_at) >= cutoff
    );
    const connectorOnline = onlineCons.length > 0;

    // ListObjectsV2: única fuente de verdad para kind=cloud (+ r2Key).
    const allCons = cons || [];
    const { cloudSlots, cloudSegs, r2Probe } = await resolveCloudFromR2(
      onlineCons.length ? onlineCons : allCons,
      date,
      parsed.channel,
      asg.club_id,
      timeZone
    );

    if (!connectorOnline) {
      // Sin puente: si hay pre-carga en nube, servir cobertura cloud.
      if (cloudSegs.length) {
        json(res, 200, {
          ok: true,
          status: "ready",
          connectorOnline: false,
          recordedDates: null,
          segments: cloudSegs,
          cloudSlots,
          r2Probe,
          source: "r2",
        });
        return;
      }
      json(res, 200, {
        ok: true,
        status: "connector_offline",
        connectorOnline: false,
        recordedDates: [],
        segments: pendingDaySegments(),
      });
      return;
    }

    let recordedDates = [];
    for (const c of onlineCons) {
      const rd = recordedDatesFromMeta(c.meta);
      if (rd.length) {
        recordedDates = rd;
        break;
      }
    }

    // Día conocido sin grabación NVR: si hay bloques en R2, servir cloud.
    if (
      recordedDates.length > 0 &&
      !recordedDates.includes(date) &&
      date !== today
    ) {
      if (cloudSegs.length) {
        json(res, 200, {
          ok: true,
          status: "ready",
          connectorOnline: true,
          recordedDates,
          segments: cloudSegs,
          cloudSlots,
          r2Probe,
          source: "r2",
        });
        return;
      }
      json(res, 200, {
        ok: true,
        status: "gap",
        connectorOnline: true,
        recordedDates,
        segments: gapDaySegments(),
        cloudSlots: [],
        r2Probe,
        message: "Sin grabación en horario de cancha",
      });
      return;
    }

    let coverageHit = null;
    let targetConnector = onlineCons[0] || null;
    for (const c of onlineCons) {
      const hit = pickCoverageFromMeta(c.meta, date, parsed, today);
      if (!hit) continue;
      targetConnector = c;
      if (hit.fresh) {
        coverageHit = hit;
        break;
      }
      if (!coverageHit) coverageHit = hit;
    }

    if (coverageHit && coverageHit.vc) {
      const base = normalizeSegments(coverageHit.vc.segments);
      const segments = mergeCloudIntoSegments(base, cloudSegs);
      const hasPlayable = segments.some(
        (s) => s.kind === "recorded" || s.kind === "cloud"
      );
      const hasError = Boolean(coverageHit.vc.error);
      // Inventario viejo o con error no se congela: re-encolar. Hueco fresco
      // sin error sí se publica como gap.
      const needsRefresh = !coverageHit.fresh || hasError;
      if (needsRefresh && targetConnector) {
        await enqueueCoverageRequest(admin, targetConnector, date);
      }
      if (!hasPlayable && needsRefresh) {
        json(res, 200, {
          ok: true,
          status: "searching",
          connectorOnline: true,
          recordedDates,
          segments: cloudSegs.length ? cloudSegs : pendingDaySegments(),
          cloudSlots,
          r2Probe,
          coverageFetchedAt: coverageHit.vc.fetchedAt || null,
          hint: "Buscando grabaciones…",
        });
        return;
      }
      json(res, 200, {
        ok: true,
        status: hasPlayable ? "ready" : "gap",
        connectorOnline: true,
        recordedDates,
        segments: segments.length ? segments : gapDaySegments(),
        cloudSlots,
        r2Probe,
        coverageFetchedAt: coverageHit.vc.fetchedAt || null,
        message: hasPlayable
          ? undefined
          : "Sin grabación en horario de cancha",
      });
      return;
    }

    // Sin cobertura NVR: cloud-only o searching.
    if (cloudSegs.length) {
      json(res, 200, {
        ok: true,
        status: "ready",
        connectorOnline: true,
        recordedDates,
        segments: cloudSegs,
        cloudSlots,
        r2Probe,
        source: "r2",
      });
      return;
    }

    // Sin cobertura: encolar pedido on-demand y responder searching.
    if (targetConnector) {
      await enqueueCoverageRequest(admin, targetConnector, date);
    }

    json(res, 200, {
      ok: true,
      status: "searching",
      connectorOnline: true,
      recordedDates,
      segments: pendingDaySegments(),
      cloudSlots: [],
      r2Probe,
      hint: "Buscando grabaciones…",
    });
  } catch (err) {
    safeLogError("coverage", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
