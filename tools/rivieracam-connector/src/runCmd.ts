import { spawn } from "child_process";

export type CmdResult = {
  code: number;
  stdout: string;
  stderr: string;
};

export function runCmd(
  bin: string,
  args: string[],
  opts?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }
): Promise<CmdResult> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      env: { ...process.env, ...(opts?.env || {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer =
      opts?.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            child.kill("SIGKILL");
          }, opts.timeoutMs)
        : null;
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: String(err.message || err) });
    });
  });
}
