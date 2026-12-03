/**
 * GET /api/rivieracam/catalog
 * Catálogo publicado para jugador con sesión Riviera Cam válida.
 */
const { createAdminClient } = require("./_lib/supabaseAdmin");
const { json } = require("./_lib/http");
const { loadValidSession } = require("./_lib/session");
const { safeLogError } = require("./_lib/safeLog");

/**
 * Cuando no hay clubes publicados, describe la asociación que falta
 * (cámara↔cancha / publicación) para diagnóstico en la UI.
 */
async function detectAssociationGap(admin) {
  try {
    const [
      { count: cameraCount, error: camErr },
      { count: courtCount, error: courtErr },
      { count: assignmentCount, error: asgErr },
      { count: publishedCount, error: pubErr },
      { data: orphanCams, error: orphanErr },
      { data: bareCourts, error: bareErr },
    ] = await Promise.all([
      admin
        .from("rivieracam_cameras")
        .select("id", { count: "exact", head: true })
        .eq("active", true),
      admin
        .from("rivieracam_courts")
        .select("id", { count: "exact", head: true })
        .eq("active", true),
      admin
        .from("rivieracam_camera_assignments")
        .select("id", { count: "exact", head: true })
        .is("valid_to", null),
      admin
        .from("rivieracam_camera_assignments")
        .select("id", { count: "exact", head: true })
        .is("valid_to", null)
        .eq("published", true),
      admin
        .from("rivieracam_cameras")
        .select("id, name, club_id")
        .eq("active", true)
        .limit(40),
      admin
        .from("rivieracam_courts")
        .select("id, name, club_id")
        .eq("active", true)
        .limit(40),
    ]);

    if (camErr || courtErr || asgErr || pubErr || orphanErr || bareErr) {
      return null;
    }

    const cams = Array.isArray(orphanCams) ? orphanCams : [];
    const courts = Array.isArray(bareCourts) ? bareCourts : [];
    const nCams = cameraCount || 0;
    const nCourts = courtCount || 0;
    const nAsg = assignmentCount || 0;
    const nPub = publishedCount || 0;

    if (nCams === 0 && nCourts === 0) {
      return null;
    }

    if (nCams > 0 && nCourts === 0) {
      const sample = cams[0]?.name ? ` («${cams[0].name}»)` : "";
      return `Hay ${nCams} cámara${nCams === 1 ? "" : "s"} registrada${
        nCams === 1 ? "" : "s"
      }${sample}, pero falta crear canchas y asociar cada cámara a una cancha.`;
    }

    if (nCourts > 0 && nCams === 0) {
      const sample = courts[0]?.name ? ` («${courts[0].name}»)` : "";
      return `Hay ${nCourts} cancha${nCourts === 1 ? "" : "s"}${sample}, pero falta registrar cámaras físicas y asociarlas.`;
    }

    if (nCams > 0 && nCourts > 0 && nAsg === 0) {
      return `Hay ${nCams} cámara${nCams === 1 ? "" : "s"} y ${nCourts} cancha${
        nCourts === 1 ? "" : "s"
      }, pero falta la asociación cámara ↔ cancha (asignación publicada).`;
    }

    if (nAsg > 0 && nPub === 0) {
      return `Hay ${nAsg} asociación${
        nAsg === 1 ? "" : "es"
      } cámara ↔ cancha, pero ninguna está publicada para jugadores.`;
    }

    return null;
  } catch {
    return null;
  }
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

  let admin;
  try {
    admin = createAdminClient();
  } catch (err) {
    safeLogError("catalog", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
    return;
  }

  try {
    const session = await loadValidSession(admin, req);
    if (!session) {
      json(res, 401, { ok: false, error: "unauthenticated" });
      return;
    }

    const { data, error } = await admin.rpc(
      "rivieracam_player_published_catalog"
    );
    if (error) {
      safeLogError("catalog", error);
      json(res, 503, { ok: false, error: "service_unavailable" });
      return;
    }

    const clubs = Array.isArray(data) ? data : [];
    let associationGap = null;
    if (clubs.length === 0) {
      associationGap = await detectAssociationGap(admin);
    }

    json(res, 200, {
      ok: true,
      clubs,
      associationGap,
    });
  } catch (err) {
    safeLogError("catalog", err);
    json(res, 503, { ok: false, error: "service_unavailable" });
  }
};
