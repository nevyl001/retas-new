/**
 * Carga tools/rivieracam-connector/.secrets/padelito.env (y opcionales)
 * en process.env sin pisar variables ya definidas por LaunchAgent.
 */
import fs from "fs";
import path from "path";

const CANDIDATES = [
  path.join(__dirname, "..", ".secrets", "padelito.env"),
  path.join(
    process.env.HOME || "",
    ".rivieracam-connector",
    "secrets",
    "padelito.env"
  ),
];

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const i = trimmed.indexOf("=");
    if (i <= 0) continue;
    const key = trimmed.slice(0, i).trim();
    let val = trimmed.slice(i + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key) out[key] = val;
  }
  return out;
}

export function loadConnectorSecrets(): { loadedFrom: string | null; keys: string[] } {
  for (const file of CANDIDATES) {
    if (!file || !fs.existsSync(file)) continue;
    try {
      const parsed = parseEnvFile(fs.readFileSync(file, "utf8"));
      const keys: string[] = [];
      for (const [k, v] of Object.entries(parsed)) {
        if (process.env[k] == null || process.env[k] === "") {
          process.env[k] = v;
          keys.push(k);
        }
      }
      return { loadedFrom: file, keys };
    } catch {
      /* try next */
    }
  }
  return { loadedFrom: null, keys: [] };
}
