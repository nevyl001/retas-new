import fs from "fs";
import os from "os";
import path from "path";

export function connectorHome(): string {
  const override = String(process.env.RIVIERACAM_CONNECTOR_HOME || "").trim();
  if (override) return path.resolve(override);
  return path.join(os.homedir(), ".rivieracam-connector");
}

export function configPath(): string {
  return path.join(connectorHome(), "config.json");
}

export function cacheDir(): string {
  return path.join(connectorHome(), "cache");
}

export function blocksCacheDir(): string {
  return path.join(cacheDir(), "blocks");
}

/** Caché local de slots warm de 15 min (reuso para clips sin re-bajar del NVR). */
export function warmSlotsCacheDir(): string {
  return path.join(cacheDir(), "warm-slots");
}

export function tempDir(): string {
  return path.join(cacheDir(), "tmp");
}

export function ensureDirs(): void {
  for (const d of [
    connectorHome(),
    cacheDir(),
    blocksCacheDir(),
    warmSlotsCacheDir(),
    tempDir(),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }
}
