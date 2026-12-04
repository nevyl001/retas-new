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
};

export async function heartbeat(
  cfg: ConnectorConfig,
  meta: Record<string, unknown>
): Promise<HeartbeatResult> {
  const { status, json } = await req(
    cfg,
    "POST",
    "/api/rivieracam/connector?op=heartbeat",
    {
      connectorId: cfg.connectorId,
      clubId: cfg.clubId,
      meta,
    }
  );
  const raw = Array.isArray(json.vodCoverageRequests)
    ? json.vodCoverageRequests
    : [];
  return {
    ok: status === 200 && json.ok === true,
    vodCoverageRequests: raw
      .map((d) => String(d || "").trim())
      .filter(Boolean),
  };
}

export type RemoteJob = {
  id: string;
  assignmentId: string;
  startAt: string;
  endAt: string;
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

export async function listJobs(cfg: ConnectorConfig): Promise<RemoteJob[]> {
  const { status, json } = await req(
    cfg,
    "GET",
    `/api/rivieracam/connector?op=jobs&clubId=${encodeURIComponent(cfg.clubId)}`
  );
  if (status !== 200 || json.ok !== true) return [];
  const jobs = Array.isArray(json.jobs) ? (json.jobs as RemoteJob[]) : [];
  return jobs.map((j) => {
    const origin = String(j.origin || "dvr");
    return {
      ...j,
      origin,
      requiresWatermark:
        typeof j.requiresWatermark === "boolean"
          ? j.requiresWatermark
          : origin !== "scrub_play",
    };
  });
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
