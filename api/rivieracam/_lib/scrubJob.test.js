/**
 * node --test api/rivieracam/_lib/scrubJob.test.js
 */
const assert = require("assert");
const { describe, it, beforeEach, afterEach } = require("node:test");
const scrub = require("./scrubJob");

function makeAdmin(state) {
  return {
    from(table) {
      const filters = [];
      let single = false;
      let op = "select";
      let payload = null;
      let lastUpsertRow = null;
      const chain = {
        select() {
          // Tras upsert, .select().maybeSingle() sigue en pipeline upsert.
          if (op === "upsert") return chain;
          op = "select";
          return chain;
        },
        eq(col, val) {
          filters.push((r) => r[col] === val);
          return chain;
        },
        neq(col, val) {
          filters.push((r) => r[col] !== val);
          return chain;
        },
        in(col, vals) {
          const set = vals;
          filters.push((r) => {
            if (col === "id") return set.includes(r.id);
            return set.includes(r[col]);
          });
          return chain;
        },
        limit() {
          return chain;
        },
        update(p) {
          op = "update";
          payload = p;
          return chain;
        },
        upsert(p) {
          op = "upsert";
          payload = p;
          return chain;
        },
        maybeSingle() {
          single = true;
          return exec();
        },
        then(resolve, reject) {
          return exec().then(resolve, reject);
        },
      };
      async function exec() {
        if (table !== "rivieracam_clip_jobs") {
          return { data: single ? null : [], error: null };
        }
        if (op === "select") {
          const list = state.jobs.filter((r) => filters.every((f) => f(r)));
          return { data: single ? list[0] || null : list, error: null };
        }
        if (op === "update") {
          for (const row of state.jobs) {
            if (filters.every((f) => f(row))) Object.assign(row, payload);
          }
          return { data: null, error: null };
        }
        if (op === "upsert") {
          state.upsertCalls.push({ ...payload });
          const exists = state.jobs.find(
            (r) => r.dedupe_key === payload.dedupe_key
          );
          if (exists) {
            Object.assign(exists, payload);
            lastUpsertRow = exists;
            return { data: exists, error: null };
          }
          const row = {
            id: `job-${state.jobs.length + 1}`,
            ...payload,
          };
          state.jobs.push(row);
          lastUpsertRow = row;
          return { data: row, error: null };
        }
        return { data: null, error: null };
      }
      return chain;
    },
  };
}

describe("scrubJob — errores permanentes vs transitorios", () => {
  it("marca clip_too_long / invalid_range / segmento como permanentes", () => {
    assert.equal(scrub.isPermanentClipJobError("clip_too_long"), true);
    assert.equal(scrub.isPermanentClipJobError("invalid_range"), true);
    assert.equal(scrub.isPermanentClipJobError("segment_missing"), true);
    assert.equal(scrub.isPermanentClipJobError("no_recordings_in_window"), true);
    assert.equal(scrub.isPermanentClipJobError("nvr_unreachable"), false);
  });
});

describe("enqueueScrubJob — no requeue permanente", () => {
  let prevFlag;
  let prevRetries;
  beforeEach(() => {
    prevFlag = process.env.RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT;
    prevRetries = process.env.RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES;
    process.env.RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT = "true";
    process.env.RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES = "2";
  });
  afterEach(() => {
    if (prevFlag == null) delete process.env.RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT;
    else process.env.RIVIERACAM_SCRUB_NO_REQUEUE_PERMANENT = prevFlag;
    if (prevRetries == null) delete process.env.RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES;
    else process.env.RIVIERACAM_SCRUB_MAX_TRANSIENT_RETRIES = prevRetries;
  });

  const row = {
    assignmentId: "asg-1",
    clubId: "club-1",
    courtId: "court-1",
    cameraId: "cam-1",
  };
  const startAt = "2026-12-07T20:00:00.000Z";
  const endAt = "2026-12-07T20:15:00.000Z";

  it("devuelve el failed permanente sin upsert a queued", async () => {
    const existing = {
      id: "job-perm",
      dedupe_key: "asg-1|2026-12-07T20:00:00.000Z|2026-12-07T20:15:00.000Z|pv2",
      assignment_id: "asg-1",
      status: "failed",
      error_code: "clip_too_long",
      error_message: "too long",
      retry_count: 0,
      start_at: startAt,
      end_at: endAt,
      origin: "scrub_play",
    };
    const state = { jobs: [existing], upsertCalls: [] };
    const out = await scrub.enqueueScrubJob(makeAdmin(state), row, startAt, endAt);
    assert.equal(out.id, "job-perm");
    assert.equal(out.status, "failed");
    assert.equal(state.upsertCalls.length, 0);
  });

  it("reencola failed transitorio hasta max 2 reintentos", async () => {
    const existing = {
      id: "job-tr",
      dedupe_key: "asg-1|2026-12-07T20:00:00.000Z|2026-12-07T20:15:00.000Z|pv2",
      assignment_id: "asg-1",
      status: "failed",
      error_code: "nvr_unreachable",
      error_message: "down",
      retry_count: 0,
      start_at: startAt,
      end_at: endAt,
      origin: "scrub_play",
    };
    const state = { jobs: [existing], upsertCalls: [] };
    const out = await scrub.enqueueScrubJob(makeAdmin(state), row, startAt, endAt);
    assert.equal(out.status, "queued");
    assert.equal(out.retry_count, 1);
    assert.equal(state.upsertCalls.length, 1);

    existing.status = "failed";
    existing.error_code = "nvr_unreachable";
    existing.retry_count = 1;
    const out2 = await scrub.enqueueScrubJob(makeAdmin(state), row, startAt, endAt);
    assert.equal(out2.retry_count, 2);

    existing.status = "failed";
    existing.error_code = "nvr_unreachable";
    existing.retry_count = 2;
    state.upsertCalls.length = 0;
    const out3 = await scrub.enqueueScrubJob(makeAdmin(state), row, startAt, endAt);
    assert.equal(out3.status, "failed");
    assert.equal(state.upsertCalls.length, 0);
  });
});
