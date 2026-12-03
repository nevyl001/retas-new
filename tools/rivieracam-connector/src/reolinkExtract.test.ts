import assert from "assert";
import { describe, it } from "node:test";

// Mirror of magic detection used in reolinkExtract (kept local for unit test without NVR).
function isRangeMagicError(stderr: string, stdout: string): boolean {
  const blob = `${stderr}\n${stdout}`.toLowerCase();
  return (
    blob.includes("unknown bc media packet magic") ||
    blob.includes("packet magic") ||
    /\b400\b/.test(blob)
  );
}

describe("reolink extract error classification", () => {
  it("detecta unknown bc media packet magic", () => {
    assert.equal(
      isRangeMagicError("error: unknown bc media packet magic", ""),
      true
    );
  });

  it("no marca magic en errores genéricos", () => {
    assert.equal(isRangeMagicError("connection refused", ""), false);
  });
});
