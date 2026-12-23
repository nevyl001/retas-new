/**
 * Tests automatizados de política de clips, validación, dedupe pv2/wm2,
 * rate limit (máx 3 en proceso), upsert sin reseteo, descarga firmada y stale claims.
 * Ejecutar con: node --test api/rivieracam/_lib/clipPolicy.test.js
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { describe, it } = require("node:test");

const policy = require("./clipPolicy");
const { handleClipsRequest } = require("../clips");

describe("clipPolicy — validación de rangos y constantes", () => {
  const now = new Date("2026-12-04T20:00:00.000Z"); // 14:00 CST

  it("acepta rangos válidos entre 2 s y 300 s dentro de 07:00–23:00 civil", () => {
    const ok2 = policy.validateClipRange({
      startAt: "2026-12-03T15:45:00.000Z", // 09:45 CST
      endAt: "2026-12-03T15:45:02.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(ok2.ok, true);
    assert.equal(ok2.durationSec, 2);

    const ok300 = policy.validateClipRange({
      startAt: "2026-12-03T15:45:00.000Z",
      endAt: "2026-12-03T15:50:00.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(ok300.ok, true);
    assert.equal(ok300.durationSec, 300);
  });

  it("rechaza fin <= inicio, < 2 s, > 300 s, fuera de 07–23, futuro y > 48 h", () => {
    const rev = policy.validateClipRange({
      startAt: "2026-12-03T15:45:10.000Z",
      endAt: "2026-12-03T15:45:05.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(rev.ok, false);
    assert.equal(rev.error, "invalid_range");

    const short = policy.validateClipRange({
      startAt: "2026-12-03T15:45:00.000Z",
      endAt: "2026-12-03T15:45:01.500Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(short.ok, false);
    assert.equal(short.error, "clip_too_short");

    const long = policy.validateClipRange({
      startAt: "2026-12-03T15:45:00.000Z",
      endAt: "2026-12-03T15:50:01.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(long.ok, false);
    assert.equal(long.error, "clip_too_long");

    const early = policy.validateClipRange({
      startAt: "2026-12-03T12:30:00.000Z", // 06:30 CST
      endAt: "2026-12-03T12:31:00.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(early.ok, false);
    assert.equal(early.error, "outside_authorized_hours");

    const future = policy.validateClipRange({
      startAt: "2026-12-04T20:05:00.000Z",
      endAt: "2026-12-04T20:06:00.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(future.ok, false);
    assert.equal(future.error, "date_in_future");

    const old = policy.validateClipRange({
      startAt: "2026-10-15T15:45:00.000Z",
      endAt: "2026-10-15T15:46:00.000Z",
      timeZone: "America/Mexico_City",
      now,
    });
    assert.equal(old.ok, false);
    assert.equal(old.error, "date_too_old");
  });

  it("sincroniza constantes canónicas entre API, conector y UI", () => {
    const connSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../tools/rivieracam-connector/src/clipPolicy.ts"),
      "utf8"
    );
    const uiSrc = fs.readFileSync(
      path.resolve(__dirname, "../../../src/lib/rivieracam/clipPolicy.ts"),
      "utf8"
    );
    for (const [name, val] of [
      ["MIN_CLIP_SEC", String(policy.MIN_CLIP_SEC)],
      ["MAX_CLIP_SEC", String(policy.MAX_CLIP_SEC)],
      ["PIPELINE_VERSION", `"${policy.PIPELINE_VERSION}"`],
      ["WATERMARK_VERSION", `"${policy.WATERMARK_VERSION}"`],
      ["MAX_INFLIGHT_CLIPS_PER_PLAYER", String(policy.MAX_INFLIGHT_CLIPS_PER_PLAYER)],
      ["STALE_CLAIM_MINUTES", String(policy.STALE_CLAIM_MINUTES)],
    ]) {
      assert.match(connSrc, new RegExp(`export const ${name}\\s*=\\s*${val}`), `conector ${name}`);
      assert.match(uiSrc, new RegExp(`export const ${name}\\s*=\\s*${val}`), `ui ${name}`);
    }
  });
});

describe("clipPolicy — dedupe pv2/wm2, nombre sanitizado, prioridad y stale claims", () => {
  it("versiona dedupe_key y rechaza clips viejos sin marca/pv2", () => {
    const scrub = policy.buildClipDedupeKey(
      "asg-1",
      "2026-12-03T15:45:00Z",
      "2026-12-03T15:46:30Z",
      "scrub_play"
    );
    const dl = policy.buildClipDedupeKey(
      "asg-1",
      "2026-12-03T15:45:00Z",
      "2026-12-03T15:46:30Z",
      "history_mark"
    );
    assert.ok(scrub.endsWith("|pv2"));
    assert.ok(dl.endsWith("|pv2|wm2"));
    assert.notEqual(scrub, dl);

    assert.equal(policy.hasCurrentPipelineVersion(scrub, "scrub_play"), true);
    assert.equal(policy.hasCurrentPipelineVersion(dl, "history_mark"), true);
    // Clip antiguo sin pv2 ni wm2 nunca pasa
    assert.equal(
      policy.hasCurrentPipelineVersion(
        "asg-1|2026-12-03T15:45:00.000Z|2026-12-03T15:46:30.000Z",
        "history_mark"
      ),
      false
    );
    assert.equal(
      policy.hasCurrentPipelineVersion(scrub, "history_mark"),
      false
    );
  });

  it("construye nombre de descarga sanitizado sin caracteres peligrosos", () => {
    const fn = policy.buildClipDownloadFilename({
      courtName: "Cancha 1 / ¡Pro! ../hack",
      startAt: "2026-12-03T15:45:00.000Z", // 09:45 CST
      endAt: "2026-12-03T15:50:00.000Z", // 09:50 CST
      timeZone: "America/Mexico_City",
    });
    assert.match(fn, /^[a-z0-9_.-]+\.mp4$/);
    assert.ok(fn.startsWith("riviera-open_cancha-1"));
    assert.ok(fn.endsWith("_2026-12-03_0945-0950.mp4"));
    assert.equal(fn.includes("/"), false);

    const clean = policy.buildClipDownloadFilename({
      courtName: "Cancha 1",
      startAt: "2026-12-03T15:45:00.000Z",
      endAt: "2026-12-03T15:50:00.000Z",
      timeZone: "America/Mexico_City",
    });
    assert.equal(clean, "riviera-open_cancha-1_2026-12-03_0945-0950.mp4");
  });

  it("prioriza descargas sobre scrub_play y descarta scrubs queued obsoletos", () => {
    const { ordered, supersededScrubIds } = policy.prioritizeConnectorJobs([
      { id: "s1", origin: "scrub_play", status: "queued", assignment_id: "a1", created_at: "2026-12-04T10:00:00Z" },
      { id: "s2", origin: "scrub_play", status: "queued", assignment_id: "a1", created_at: "2026-12-04T10:00:05Z" },
      { id: "d1", origin: "history_mark", status: "queued", assignment_id: "a1", created_at: "2026-12-04T10:00:10Z" },
      { id: "d2", origin: "live_mark", status: "queued", assignment_id: "a2", created_at: "2026-12-04T10:00:08Z" },
    ]);
    assert.deepEqual(ordered.map((x) => x.id), ["d2", "d1", "s2"]);
    assert.deepEqual(supersededScrubIds, ["s1"]);
  });

  it("recupera stale claims > N min y jobs del mismo conector al arrancar", () => {
    const nowMs = Date.parse("2026-12-04T12:00:00.000Z");
    const rows = [
      { id: "old", status: "claimed", connector_id: "other", claimed_at: "2026-12-04T11:45:00.000Z" },
      { id: "fresh_same", status: "uploading", connector_id: "conn-1", claimed_at: "2026-12-04T11:59:30.000Z" },
      { id: "fresh_other", status: "claimed", connector_id: "other", claimed_at: "2026-12-04T11:58:00.000Z" },
      { id: "done", status: "ready", connector_id: "conn-1", claimed_at: "2026-12-04T11:00:00.000Z" },
    ];
    const onBoot = policy.findStaleClaimJobIds(rows, {
      connectorId: "conn-1",
      onStartup: true,
      staleMinutes: 10,
      nowMs,
    });
    assert.deepEqual(onBoot.sort(), ["fresh_same", "old"]);

    const periodic = policy.findStaleClaimJobIds(rows, {
      connectorId: "conn-1",
      onStartup: false,
      staleMinutes: 10,
      nowMs,
    });
    assert.deepEqual(periodic, ["old"]);
  });

  it("impide entregar jobs pv2/wm2 a conectores antiguos y rechaza complete sin watermarkVersion", () => {
    const wmJob = {
      origin: "history_mark",
      dedupe_key: "asg-1|2026-12-03T15:45:00.000Z|2026-12-03T15:45:10.000Z|pv2|wm2",
    };
    const scrubJob = {
      origin: "scrub_play",
      dedupe_key: "asg-1|2026-12-03T15:45:00.000Z|2026-12-03T15:46:30.000Z|pv2",
    };

    const emptyCaps = policy.parseConnectorCapabilities("", {});
    assert.equal(policy.connectorCanProcessJob(wmJob, emptyCaps), false);
    assert.equal(policy.connectorCanProcessJob(scrubJob, emptyCaps), false);

    const onlyPv2 = policy.parseConnectorCapabilities("pv2", {});
    assert.equal(policy.connectorCanProcessJob(scrubJob, onlyPv2), true);
    assert.equal(policy.connectorCanProcessJob(wmJob, onlyPv2), false);

    const fullCaps = policy.parseConnectorCapabilities("pv2,wm2", {});
    assert.equal(policy.connectorCanProcessJob(scrubJob, fullCaps), true);
    assert.equal(policy.connectorCanProcessJob(wmJob, fullCaps), true);

    assert.equal(policy.validateCompleteWatermark(wmJob, {}).ok, false);
    assert.equal(
      policy.validateCompleteWatermark(wmJob, { watermarkVersion: "wm2" }).ok,
      true
    );
    assert.equal(policy.validateCompleteWatermark(scrubJob, {}).ok, true);
  });
});

/** Mock liviano de Supabase Admin para probar handleClipsRequest end-to-end. */
function makeMockAdmin(state) {
  let idSeq = 1;
  return {
    storage: {
      from() {
        return {
          async createSignedUrl(storagePath, ttl, opts) {
            state.signCalls.push({ storagePath, ttl, opts });
            return {
              data: { signedUrl: `https://signed.example/${storagePath}?dl=${opts?.download || ""}` },
              error: null,
            };
          },
        };
      },
    },
    from(table) {
      const filters = [];
      let op = "select";
      let payload = null;
      let selectOpts = null;
      const chain = {
        select(_cols, opts) {
          selectOpts = opts || null;
          return chain;
        },
        insert(row) {
          op = "insert";
          payload = row;
          if (table === "rivieracam_assignment_audit") {
            state.audits.push({ ...row, created_at: new Date().toISOString() });
          }
          return Promise.resolve({ data: row, error: null });
        },
        update(row) {
          op = "update";
          payload = row;
          return chain;
        },
        upsert(row) {
          op = "upsert";
          payload = row;
          return chain;
        },
        eq(col, val) {
          filters.push((r) => String(r[col]) === String(val));
          return chain;
        },
        in(col, vals) {
          const set = new Set(vals.map(String));
          filters.push((r) => set.has(String(r[col])));
          return chain;
        },
        contains(col, obj) {
          filters.push((r) =>
            Object.entries(obj).every(([k, v]) => String(r?.[col]?.[k]) === String(v))
          );
          return chain;
        },
        gte() {
          return chain;
        },
        order() {
          return chain;
        },
        limit() {
          return chain;
        },
        async maybeSingle() {
          return exec(true);
        },
        then(resolve, reject) {
          return exec(false).then(resolve, reject);
        },
      };

      async function exec(single) {
        if (table === "rivieracam_camera_assignments") {
          const hit = state.assignments.find((r) => filters.every((f) => f(r))) || null;
          return { data: hit, error: null };
        }
        if (table === "rivieracam_clip_limits") {
          return { data: null, error: null };
        }
        if (table === "rivieracam_assignment_audit") {
          const list = state.audits.filter((r) => filters.every((f) => f(r)));
          return { data: single ? list[0] || null : list, error: null };
        }
        if (table === "rivieracam_clips") {
          const hit = state.clips.find((r) => filters.every((f) => f(r))) || null;
          return { data: hit, error: null };
        }
        if (table === "rivieracam_clip_jobs") {
          if (op === "select") {
            const list = state.jobs.filter((r) => filters.every((f) => f(r)));
            if (selectOpts?.head && selectOpts?.count === "exact") {
              return { count: list.length, data: null, error: null };
            }
            return { data: single ? list[0] || null : list, error: null };
          }
          if (op === "update") {
            const hit = state.jobs.find((r) => filters.every((f) => f(r)));
            if (hit) Object.assign(hit, payload);
            return { data: hit || null, error: null };
          }
          if (op === "upsert") {
            const exists = state.jobs.find((r) => r.dedupe_key === payload.dedupe_key);
            if (exists) return { data: null, error: null };
            const row = { id: `job-${idSeq++}`, ...payload };
            state.jobs.push(row);
            return { data: row, error: null };
          }
        }
        return { data: null, error: null };
      }
      return chain;
    },
  };
}

function makeRes() {
  const out = { statusCode: 200, headers: {}, body: "" };
  return {
    setHeader(k, v) { out.headers[k] = v; },
    end(txt) { out.body = String(txt || ""); },
    get statusCode() { return out.statusCode; },
    set statusCode(v) { out.statusCode = v; },
    json() { return JSON.parse(out.body || "{}"); },
  };
}

describe("handleClipsRequest — dedupe ready, rate limit 3, no servir sin marca y firma on-click", () => {
  const fixedNow = new Date("2026-12-04T20:00:00.000Z");
  const baseAssignment = {
    id: "asg-1",
    club_id: "club-1",
    court_id: "court-1",
    camera_id: "cam-1",
    published: true,
    valid_to: null,
    rivieracam_courts: { name: "Cancha 1", time_zone: "America/Mexico_City" },
  };

  it("reutiliza job ready con pv2|wm2 sin resetear a queued y firma solo con download=1", async (t) => {
    t.mock.method(Date, "now", () => fixedNow.getTime());
    const dk = policy.buildClipDedupeKey(
      "asg-1",
      "2026-12-03T15:45:00.000Z",
      "2026-12-03T15:45:30.000Z",
      "history_mark"
    );
    const state = {
      assignments: [baseAssignment],
      jobs: [{
        id: "job-ready",
        dedupe_key: dk,
        assignment_id: "asg-1",
        status: "ready",
        origin: "history_mark",
        start_at: "2026-12-03T15:45:00.000Z",
        end_at: "2026-12-03T15:45:30.000Z",
      }],
      clips: [{
        job_id: "job-ready",
        storage_path: "club-1/job-ready.mp4",
        duration_ms: 30000,
        expires_at: "2026-12-11T00:00:00.000Z",
      }],
      audits: [],
      signCalls: [],
    };
    const admin = makeMockAdmin(state);
    const session = { jugadorId: "jug-1" };

    // POST mismo rango -> reutiliza ready, status NO vuelve a queued
    const resPost = makeRes();
    await handleClipsRequest(
      { method: "POST", query: {} },
      resPost,
      {
        admin,
        loadValidSession: async () => session,
        now: fixedNow,
        body: {
          assignmentId: "asg-1",
          startAt: "2026-12-03T15:45:00.000Z",
          endAt: "2026-12-03T15:45:30.000Z",
          origin: "history_mark",
        },
      }
    );
    assert.equal(resPost.statusCode, 200);
    assert.equal(resPost.json().status, "ready");
    assert.equal(state.jobs[0].status, "ready");
    assert.equal(state.signCalls.length, 0);

    // GET poll (sin download=1) -> NO firma URL prematuramente
    const resPoll = makeRes();
    await handleClipsRequest(
      { method: "GET", query: { jobId: "job-ready" } },
      resPoll,
      { admin, loadValidSession: async () => session, now: fixedNow }
    );
    assert.equal(resPoll.statusCode, 200);
    assert.equal(resPoll.json().status, "ready");
    assert.equal(resPoll.json().downloadUrl, undefined);
    assert.equal(state.signCalls.length, 0);

    // GET download=1 -> firma URL con Content-Disposition sanitizado
    const resDl = makeRes();
    await handleClipsRequest(
      { method: "GET", query: { jobId: "job-ready", download: "1" } },
      resDl,
      { admin, loadValidSession: async () => session, now: fixedNow }
    );
    assert.equal(resDl.statusCode, 200);
    assert.equal(state.signCalls.length, 1);
    assert.equal(
      state.signCalls[0].opts.download,
      "riviera-open_cancha-1_2026-12-03_0945-0945.mp4"
    );
    assert.ok(resDl.json().downloadUrl.includes("riviera-open_cancha-1"));
  });

  it("nunca sirve un clip antiguo sin marca de agua (dedupe sin wm2)", async () => {
    const state = {
      assignments: [baseAssignment],
      jobs: [{
        id: "job-old",
        dedupe_key: "asg-1|2026-12-03T15:45:00.000Z|2026-12-03T15:45:30.000Z",
        assignment_id: "asg-1",
        status: "ready",
        origin: "history_mark",
        start_at: "2026-12-03T15:45:00.000Z",
        end_at: "2026-12-03T15:45:30.000Z",
      }],
      clips: [{
        job_id: "job-old",
        storage_path: "club-1/job-old.mp4",
        duration_ms: 30000,
        expires_at: "2026-12-11T00:00:00.000Z",
      }],
      audits: [],
      signCalls: [],
    };
    const admin = makeMockAdmin(state);
    const res = makeRes();
    await handleClipsRequest(
      { method: "GET", query: { jobId: "job-old", download: "1" } },
      res,
      { admin, loadValidSession: async () => ({ jugadorId: "jug-1" }), now: fixedNow }
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, "expired");
    assert.equal(state.signCalls.length, 0);
  });

  it("bloquea el 4º clip simultáneo del mismo jugador con HTTP 429", async () => {
    const state = {
      assignments: [baseAssignment],
      jobs: [],
      clips: [],
      audits: [],
      signCalls: [],
    };
    const admin = makeMockAdmin(state);
    const session = { jugadorId: "jug-1" };

    for (let i = 0; i < 3; i += 1) {
      const res = makeRes();
      await handleClipsRequest(
        { method: "POST", query: {} },
        res,
        {
          admin,
          loadValidSession: async () => session,
          now: fixedNow,
          body: {
            assignmentId: "asg-1",
            startAt: `2026-12-03T15:4${i}:00.000Z`,
            endAt: `2026-12-03T15:4${i}:10.000Z`,
            origin: "history_mark",
          },
        }
      );
      assert.equal(res.statusCode, 200);
    }

    // 4º clip simultáneo del mismo jugador -> 429
    const res4 = makeRes();
    await handleClipsRequest(
      { method: "POST", query: {} },
      res4,
      {
        admin,
        loadValidSession: async () => session,
        now: fixedNow,
        body: {
          assignmentId: "asg-1",
          startAt: "2026-12-03T15:44:00.000Z",
          endAt: "2026-12-03T15:44:10.000Z",
          origin: "history_mark",
        },
      }
    );
    assert.equal(res4.statusCode, 429);
    assert.equal(res4.json().error, "clip_rate_limited");

    // Otro jugador sí puede crear su clip
    const resOther = makeRes();
    await handleClipsRequest(
      { method: "POST", query: {} },
      resOther,
      {
        admin,
        loadValidSession: async () => ({ jugadorId: "jug-2" }),
        now: fixedNow,
        body: {
          assignmentId: "asg-1",
          startAt: "2026-12-03T15:44:00.000Z",
          endAt: "2026-12-03T15:44:10.000Z",
          origin: "history_mark",
        },
      }
    );
    assert.equal(resOther.statusCode, 200);
  });
});
