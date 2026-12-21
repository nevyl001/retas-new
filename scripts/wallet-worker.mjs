// Una ejecución del programador privado. No importa .env ni escribe respuestas de proveedores.
import { setTimeout as wait } from "node:timers/promises";

const { WALLET_ORIGIN: origin, WALLET_WORKER_SECRET: secret } = process.env;
const batches = Number(process.env.WALLET_WORKER_BATCHES || 1);
if (
  !origin ||
  !origin.startsWith("https://") ||
  new URL(origin).origin !== origin ||
  !secret ||
  secret.length < 32 ||
  !Number.isInteger(batches) ||
  batches < 1 ||
  batches > 50
) {
  throw new Error("Configuración de sincronización incompleta");
}
let failures = 0;
let completed = 0;
for (let i = 0; i < batches; i++) {
  if (i) await wait(1200);
  const response = await fetch(origin + "/api/wallet", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(55000),
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + secret,
    },
    body: JSON.stringify({ action: "worker" }),
  });
  const result = await response.json();
  if (!Number.isInteger(result.failed) || !Number.isInteger(result.processed)) {
    throw new Error(
      "El servidor rechazó la sincronización (" + response.status + ")",
    );
  }
  completed += result.processed;
  failures += result.failed;
  if (result.processed + result.failed < 4) break;
}
process.stdout.write(JSON.stringify({ completed, failures }) + "\n");
if (failures) process.exitCode = 1;
