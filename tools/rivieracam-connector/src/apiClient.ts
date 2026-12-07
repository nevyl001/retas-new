import type { ConnectorConfig } from "./config";
import { PIPELINE_VERSION, WATERMARK_VERSION } from "./clipPolicy";

const CONNECTOR_CAPABILITIES_HEADER = `${PIPELINE_VERSION},${WATERMARK_VERSION}`;

async function req(
  cfg: ConnectorConfig,
  method: string,
  path: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${cfg.apiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-RivieraCam-Capabilities": CONNECTOR_CAPABILITIES_HEADER,
    },
    body: body == null ? undefined : JSON.stringify(body),
  });
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: res.status, json };
}

export type HeartbeatResult = {
  ok: boolean;
  vodCoverageRequests: string[];
  /** ISO until which the connector should poll jobs every ~2s. */
  fastPollUntil?: string | null;
};

export type HeartbeatPayload =
  | { presenceOnly: true }
  | { presenceOnly?: false; meta: Record<string, unknown> };

export async function heartbeat(
  cfg: ConnectorConfig,
  payload: HeartbeatPayload | Record<string, unknown>
): Promise<HeartbeatResult> {
  const presenceOnly =
    payload &&
    typeof payload === "object" &&
    (payload as HeartbeatPayload).presenceOnly === true;
  const meta =
    !presenceOnly &&
    payload &&
    typeof payload === "object" &&
    "meta" in payload &&
    (payload as { meta?: Record<string, unknown> }).meta &&
    typeof (payload as { meta: unknown }).meta === "object"
      ? (payload as { meta: Record<string, unknown> }).meta
      : !presenceOnly &&
          payload &&
          typeof payload === "object" &&
          !("presenceOnly" in payload) &&
          !("meta" in payload)
        ? (payload as Record<string, unknown>)
        : undefined;

  const body: Record<string, unknown> = {
    connectorId: cfg.connectorId,
    clubId: cfg.clubId,
  };
  if (presenceOnly) {
    body.presenceOnly = true;
  } else if (meta) {
    body.meta = meta;
  }

  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=heartbeat",
    body
  );
  const raw = Array.isArray(json.vodCoverageRequests)
    ? json.vodCoverageRequests
    : [];
  const fastPollUntil = json.fastPollUntil
    ? String(json.fastPollUntil)
    : null;
  return {
    ok: status === 200 && json.ok === true,
    vodCoverageRequests: raw
      .map((d) => String(d || "").trim())
      .filter(Boolean),
    fastPollUntil,
  };
}

export type RemoteJob = {
  id: string;
  assignmentId: string;
  startAt: string;
  endAt: string;
  createdAt?: string | null;
  sourceRef: string | null;
  localFrom: string;
  localTo: string;
  channel: number;
  recorderAlias: string;
  /** dvr | live_mark | admin_test | scrub_play | history_mark */
  origin: string;
  dedupeKey?: string | null;
  requiresWatermark?: boolean;
};

export type ListJobsResult = {
  jobs: RemoteJob[];
  fastPollUntil: string | null;
  hasPendingJobs: boolean;
};

export async function listJobs(cfg: ConnectorConfig): Promise<ListJobsResult> {
  const { status, json } = await req(
    cfg,
    "GET",
    `/api/rivieracam/connector?op=jobs&clubId=${encodeURIComponent(cfg.clubId)}`
  );
  if (status !== 200 || json.ok !== true) {
    return { jobs: [], fastPollUntil: null, hasPendingJobs: false };
  }
  const jobs = Array.isArray(json.jobs) ? (json.jobs as RemoteJob[]) : [];
  const fastPollUntil = json.fastPollUntil
    ? String(json.fastPollUntil)
    : null;
  return {
    jobs: jobs.map((j) => {
      const origin = String(j.origin || "dvr");
      return {
        ...j,
        origin,
        requiresWatermark:
          typeof j.requiresWatermark === "boolean"
            ? j.requiresWatermark
            : origin !== "scrub_play",
      };
    }),
    fastPollUntil,
    hasPendingJobs: json.hasPendingJobs === true || jobs.length > 0,
  };
}

export async function recoverStaleJobs(
  cfg: ConnectorConfig,
  opts: { onStartup?: boolean; staleMinutes?: number } = {}
): Promise<{ ok: boolean; recoveredCount: number }> {
  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=recover_stale",
    {
      connectorId: cfg.connectorId,
      onStartup: opts.onStartup === true,
      staleMinutes: opts.staleMinutes,
    }
  );
  return {
    ok: status === 200 && json.ok === true,
    recoveredCount: Number(json.recoveredCount || 0),
  };
}

export async function claimJob(
  cfg: ConnectorConfig,
  jobId: string
): Promise<boolean> {
  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=claim",
    {
      jobId,
      connectorId: cfg.connectorId,
    }
  );
  return status === 200 && json.ok === true;
}

export async function getUploadUrl(
  cfg: ConnectorConfig,
  jobId: string
): Promise<{ uploadUrl: string; storagePath: string } | null> {
  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=upload",
    {
      jobId,
      connectorId: cfg.connectorId,
    }
  );
  if (status !== 200 || json.ok !== true) return null;
  const uploadUrl = String(json.uploadUrl || "");
  const storagePath = String(json.storagePath || "");
  if (!uploadUrl || !storagePath) return null;
  return { uploadUrl, storagePath };
}

export async function completeJob(
  cfg: ConnectorConfig,
  input: {
    jobId: string;
    storagePath: string;
    durationMs?: number;
    byteSize?: number;
    sha256?: string;
    pipelineVersion?: string;
    watermarkVersion?: string;
    /** Pipeline stage timings (ms); logged/attached to existing ready write. */
    timings?: Record<string, number | string | undefined>;
  }
): Promise<boolean> {
  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=complete",
    {
      ...input,
      connectorId: cfg.connectorId,
      ok: true,
    }
  );
  return status === 200 && json.ok === true;
}

export async function failJob(
  cfg: ConnectorConfig,
  jobId: string,
  errorCode: string,
  errorMessage?: string
): Promise<void> {
  await req(cfg, "POST", "/api/rivieracam/connector?op=complete", {
    jobId,
    connectorId: cfg.connectorId,
    ok: false,
    errorCode,
    errorMessage,
  });
}
