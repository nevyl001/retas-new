/**
 * Tope defensivo: mismo jobId procesado >N veces en ventana → ignorar.
 *
 * Flags:
 * - RIVIERACAM_JOB_LOOP_GUARD (default true)
 * - RIVIERACAM_JOB_LOOP_GUARD_MAX (default 3)
 * - RIVIERACAM_JOB_LOOP_GUARD_WINDOW_MS (default 300000 = 5 min)
 */

type GuardState = {
  times: number[];
  logged: boolean;
};

const states = new Map<string, GuardState>();

function envFlagTrue(name: string, defaultTrue = true): boolean {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === "") return defaultTrue;
  const v = String(raw).trim().toLowerCase();
  return v !== "false" && v !== "0" && v !== "off";
}

function guardMax(): number {
  const raw = Number(process.env.RIVIERACAM_JOB_LOOP_GUARD_MAX || 3);
  if (!Number.isFinite(raw) || raw < 1) return 3;
  return Math.min(20, Math.floor(raw));
}

function guardWindowMs(): number {
  const raw = Number(process.env.RIVIERACAM_JOB_LOOP_GUARD_WINDOW_MS || 300_000);
  if (!Number.isFinite(raw) || raw < 10_000) return 300_000;
  return Math.min(3_600_000, Math.floor(raw));
}

export type JobLoopGuardResult =
  | { blocked: false; count: number }
  | { blocked: true; count: number; shouldLog: boolean };

/**
 * Registra un intento de procesar jobId. Si supera el tope, blocked=true.
 * shouldLog es true solo la primera vez que se cruza el umbral (un único log).
 */
export function noteJobProcessing(jobId: string, nowMs = Date.now()): JobLoopGuardResult {
  if (!envFlagTrue("RIVIERACAM_JOB_LOOP_GUARD", true)) {
    return { blocked: false, count: 0 };
  }
  const id = String(jobId || "").trim();
  if (!id) return { blocked: false, count: 0 };

  const windowMs = guardWindowMs();
  const max = guardMax();
  let st = states.get(id);
  if (!st) {
    st = { times: [], logged: false };
    states.set(id, st);
  }
  st.times = st.times.filter((t) => nowMs - t <= windowMs);
  st.times.push(nowMs);
  const count = st.times.length;
  if (count > max) {
    const shouldLog = !st.logged;
    st.logged = true;
    return { blocked: true, count, shouldLog };
  }
  return { blocked: false, count };
}

/** Solo tests. */
export function __resetJobLoopGuardForTests(): void {
  states.clear();
}

export const __test = {
  guardMax,
  guardWindowMs,
  envFlagTrue,
};
