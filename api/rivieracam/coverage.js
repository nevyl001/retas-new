/**
 * GET /api/rivieracam/coverage?assignmentId=&date=YYYY-MM-DD
 * Cobertura del día civil (TZ del club) desde meta.vodCoverage del conector.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { parseSourceRef } = require("./_lib/connectorAuth");
const {
  DAY_START_MIN,
  DAY_END_MIN,
} = require("./_lib/scheduleWindow");
const { safeLogError } = require("./_lib/safeLog");

const COVERAGE_FRESH_MS = 6 * 60 * 1000;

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
  const date = String(req.query?.date || "").trim();
  if (!assignmentId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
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

    const cam = asg.rivieracam_cameras || {};
    const sourceKind = cam.source_kind || "pending_connector";
    const parsed = parseSourceRef(cam.source_ref);

    if (sourceKind === "https_playback" && cam.offers_dvr) {
      json(res, 200, {
        ok: true,
        status: "ready",
        connectorOnline: true,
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
        segments: [
          {
            startMin: DAY_START_MIN,
            endMin: DAY_END_MIN,
            kind: "pending",
          },
        ],
      });
      return;
    }

    const { data: cons } = await admin
      .from("rivieracam_connectors")
      .select("last_seen_at, revoked_at, meta")
      .eq("club_id", asg.club_id)
      .is("revoked_at", null);
    const cutoff = Date.now() - 2 * 60 * 1000;
    const onlineCons = (cons || []).filter(
      (c) => c.last_seen_at && Date.parse(c.last_seen_at) >= cutoff
    );
    const connectorOnline = onlineCons.length > 0;

    if (!connectorOnline) {
      json(res, 200, {
        ok: true,
        status: "connector_offline",
        connectorOnline: false,
        segments: [
          {
            startMin: DAY_START_MIN,
            endMin: DAY_END_MIN,
            kind: "pending",
          },
        ],
      });
      return;
    }

    // Prefer coverage matching alias|channel|date from heartbeat meta.
    let coverage = null;
    for (const c of onlineCons) {
      const vc = c.meta && c.meta.vodCoverage;
      if (!vc || typeof vc !== "object") continue;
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
      if (!Number.isFinite(fetched) || Date.now() - fetched > COVERAGE_FRESH_MS) {
        continue;
      }
      if (Array.isArray(vc.segments) && vc.segments.length) {
        coverage = vc;
        break;
      }
    }

    // Same date but stale / any channel match as soft fallback.
    if (!coverage) {
      for (const c of onlineCons) {
        const vc = c.meta && c.meta.vodCoverage;
        if (!vc || typeof vc !== "object") continue;
        if (String(vc.date || "") !== date) continue;
        if (Array.isArray(vc.segments) && vc.segments.length) {
          coverage = vc;
          break;
        }
      }
    }

    if (!coverage) {
      json(res, 200, {
        ok: true,
        status: "searching",
        connectorOnline: true,
        segments: [
          {
            startMin: DAY_START_MIN,
            endMin: DAY_END_MIN,
            kind: "pending",
          },
        ],
        hint: "El puente está inventariando grabaciones del NVR…",
      });
      return;
    }

    const segments = coverage.segments
      .map((s) => ({
        startMin: Number(s.startMin),
        endMin: Number(s.endMin),
        kind: s.kind === "gap" ? "gap" : "recorded",
      }))
      .filter(
        (s) =>
          Number.isFinite(s.startMin) &&
          Number.isFinite(s.endMin) &&
          s.endMin > s.startMin
      );

    json(res, 200, {
      ok: true,
      status: segments.some((s) => s.kind === "recorded") ? "ready" : "gap",
      connectorOnline: true,
      segments: segments.length
        ? segments
        : [
            {
              startMin: DAY_START_MIN,
              endMin: DAY_END_MIN,
              kind: "gap",
            },
          ],
      coverageFetchedAt: coverage.fetchedAt || null,
    });
  } catch (err) {
    safeLogError("coverage", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
