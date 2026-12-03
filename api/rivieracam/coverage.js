/**
 * GET /api/rivieracam/coverage?assignmentId=&date=YYYY-MM-DD
 * Cobertura del día civil (TZ del club) + encola jobs para ventanas pedidas.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const {
  clipDedupeKey,
  civilLocalToUtcGuess,
  utcToDeviceLocal,
} = require("./_lib/connectorAuth");
const { safeLogError } = require("./_lib/safeLog");

const DAY_START = "07:00:00";
const DAY_END = "23:00:00";

function minutesFromLabel(hhmmss) {
  const [h, m] = String(hhmmss).split(":").map(Number);
  return h * 60 + m;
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
    const court = asg.rivieracam_courts || {};
    const timeZone = court.time_zone || "America/Mexico_City";
    const sourceKind = cam.source_kind || "pending_connector";

    // Connector online?
    let connectorOnline = false;
    if (sourceKind === "club_connector") {
      const { data: cons } = await admin
        .from("rivieracam_connectors")
        .select("last_seen_at, revoked_at")
        .eq("club_id", asg.club_id)
        .is("revoked_at", null);
      const cutoff = Date.now() - 2 * 60 * 1000;
      connectorOnline = (cons || []).some(
        (c) => c.last_seen_at && Date.parse(c.last_seen_at) >= cutoff
      );
    }

    const dayStartUtc = civilLocalToUtcGuess(`${date}T${DAY_START}`, timeZone);
    const dayEndUtc = civilLocalToUtcGuess(`${date}T${DAY_END}`, timeZone);

    if (sourceKind === "https_playback" && cam.offers_dvr) {
      json(res, 200, {
        ok: true,
        status: "ready",
        connectorOnline: true,
        segments: [
          {
            startMin: minutesFromLabel(DAY_START),
            endMin: minutesFromLabel(DAY_END),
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
            startMin: minutesFromLabel(DAY_START),
            endMin: minutesFromLabel(DAY_END),
            kind: "pending",
          },
        ],
      });
      return;
    }

    if (!connectorOnline) {
      json(res, 200, {
        ok: true,
        status: "connector_offline",
        connectorOnline: false,
        segments: [
          {
            startMin: minutesFromLabel(DAY_START),
            endMin: minutesFromLabel(DAY_END),
            kind: "pending",
          },
        ],
      });
      return;
    }

    // Ready clips overlapping the civil day.
    const { data: jobs } = await admin
      .from("rivieracam_clip_jobs")
      .select("id, start_at, end_at, status")
      .eq("assignment_id", assignmentId)
      .lt("start_at", dayEndUtc)
      .gt("end_at", dayStartUtc)
      .in("status", ["ready", "queued", "claimed", "uploading"]);

    const ready = (jobs || []).filter((j) => j.status === "ready");
    const preparing = (jobs || []).filter((j) =>
      ["queued", "claimed", "uploading"].includes(j.status)
    );

    if (ready.length === 0 && preparing.length === 0) {
      json(res, 200, {
        ok: true,
        status: "searching",
        connectorOnline: true,
        segments: [
          {
            startMin: minutesFromLabel(DAY_START),
            endMin: minutesFromLabel(DAY_END),
            kind: "pending",
          },
        ],
        hint: "Selecciona una hora y pulsa Ver grabación para solicitar el clip",
      });
      return;
    }

    const segments = [];
    for (const j of ready) {
      const localStart = utcToDeviceLocal(j.start_at, timeZone);
      const localEnd = utcToDeviceLocal(j.end_at, timeZone);
      if (!localStart || !localEnd) continue;
      const startMin = minutesFromLabel(localStart.slice(11, 19));
      const endMin = minutesFromLabel(localEnd.slice(11, 19));
      if (endMin > startMin) {
        segments.push({
          startMin,
          endMin,
          kind: "recorded",
          jobId: j.id,
        });
      }
    }
    segments.sort((a, b) => a.startMin - b.startMin);

    // Fill gaps as gap kind between timeline bounds.
    const filled = [];
    let cursor = minutesFromLabel(DAY_START);
    const endBound = minutesFromLabel(DAY_END);
    for (const seg of segments) {
      if (seg.startMin > cursor) {
        filled.push({ startMin: cursor, endMin: seg.startMin, kind: "gap" });
      }
      filled.push(seg);
      cursor = Math.max(cursor, seg.endMin);
    }
    if (cursor < endBound) {
      filled.push({
        startMin: cursor,
        endMin: endBound,
        kind: preparing.length ? "pending" : "gap",
      });
    }

    json(res, 200, {
      ok: true,
      status: preparing.length ? "preparing" : "ready",
      connectorOnline: true,
      segments: filled.length
        ? filled
        : [
            {
              startMin: minutesFromLabel(DAY_START),
              endMin: minutesFromLabel(DAY_END),
              kind: "pending",
            },
          ],
    });
  } catch (err) {
    safeLogError("coverage", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
