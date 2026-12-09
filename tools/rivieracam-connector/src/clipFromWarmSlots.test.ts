import assert from "assert";
import { describe, it } from "node:test";
import { __test } from "./clipFromWarmSlots";

describe("clipFromWarmSlots — selección de slots", () => {
  it("cubre 15 s dentro de un solo slot", () => {
    // 12:03:00 → 12:03:15 → solo 12:00
    assert.deepEqual(
      __test.neededSlotStarts(12 * 60 + 3, 12 * 60 + 3 + 15 / 60),
      [12 * 60]
    );
  });

  it("cubre un clip que cruza el borde de 15 min", () => {
    // 12:14 → 12:16 → 12:00 y 12:15
    assert.deepEqual(__test.neededSlotStarts(12 * 60 + 14, 12 * 60 + 16), [
      12 * 60,
      12 * 60 + 15,
    ]);
  });

  it("incluye el slot siguiente cuando el clip cruza :00 con segundos", () => {
    // 11:59:39 → 12:00:04 (caso real que fallaba pidiendo solo 11:45)
    const start = 11 * 60 + 59 + 39 / 60;
    const end = 12 * 60 + 0 + 4 / 60;
    assert.deepEqual(__test.neededSlotStarts(start, end), [
      11 * 60 + 45,
      12 * 60,
    ]);
  });

  it("no pide el slot 12:00 si el fin es exactamente 12:00:00", () => {
    assert.deepEqual(
      __test.neededSlotStarts(11 * 60 + 59, 12 * 60),
      [11 * 60 + 45]
    );
  });
});
