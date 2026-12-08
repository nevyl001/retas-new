import assert from "assert";
import { describe, it } from "node:test";
import { __test } from "./r2Warmup";

describe("r2Warmup — horario [07:00,23:00) y ventana 40 h", () => {
  const {
    collectCandidateSlots,
    isAuthorizedSlotStartMin,
    clampExtractRange,
    isWithinReplayRetention,
    civilLocalToUtcIso,
    DAY_START_MIN,
    DAY_END_MIN,
    SLOT_MIN,
  } = __test;

  it("excluye 06-45 y 23-00; incluye 07-00 y 22-45", () => {
    assert.equal(isAuthorizedSlotStartMin(6 * 60 + 45), false);
    assert.equal(isAuthorizedSlotStartMin(7 * 60), true);
    assert.equal(isAuthorizedSlotStartMin(22 * 60 + 45), true);
    assert.equal(isAuthorizedSlotStartMin(23 * 60), false);
    assert.equal(DAY_START_MIN, 7 * 60);
    assert.equal(DAY_END_MIN, 23 * 60);
    assert.equal(SLOT_MIN, 15);
  });

  it("clampExtractRange descarta cruces vacíos y recorta 22:45–23:15 → 22:45–23:00", () => {
    assert.equal(clampExtractRange(6 * 60 + 45, 7 * 60), null);
    assert.equal(clampExtractRange(23 * 60, 23 * 60 + 15), null);
    assert.deepEqual(clampExtractRange(22 * 60 + 45, 23 * 60 + 15), {
      startMin: 22 * 60 + 45,
      endMin: 23 * 60,
    });
  });

  it("collectCandidateSlots a las 23:10 recupera 22:45 pendiente y omite fuera de horario", () => {
    // Domingo 6 dic 2026 23:10 CDMX → UTC 2026-12-07T05:10:00Z (CST)
    const now = new Date("2026-12-07T05:10:00.000Z");
    const slots = collectCandidateSlots(0, now);
    assert.equal(
      slots.some((s) => s.startMin === 6 * 60 + 45),
      false
    );
    assert.equal(
      slots.some((s) => s.startMin === 23 * 60),
      false
    );
    assert.equal(
      slots.some((s) => s.date === "2026-12-06" && s.startMin === 22 * 60 + 45),
      true
    );
    assert.equal(
      slots.some((s) => s.date === "2026-12-06" && s.startMin === 7 * 60),
      true
    );
  });

  it("ventana 40 h: omite bloque vencido; conserva pendiente reciente", () => {
    const now = new Date("2026-12-07T05:10:00.000Z");
    assert.equal(
      isWithinReplayRetention("2026-12-06", 22 * 60 + 45, now.getTime()),
      true
    );
    assert.equal(
      isWithinReplayRetention("2026-12-04", 22 * 60 + 45, now.getTime()),
      false
    );
    // ~47 h atrás (05-dic 07:00 CDMX) queda fuera de 40 h
    assert.equal(
      isWithinReplayRetention("2026-12-05", 7 * 60, now.getTime()),
      false
    );
  });

  it("reinicio: bloque permitido pendiente aparece una sola vez en candidatos", () => {
    const date = "2026-12-06";
    const startMin = 22 * 60 + 45;
    const now = new Date("2026-12-07T05:10:00.000Z");
    assert.equal(isAuthorizedSlotStartMin(startMin), true);
    assert.equal(isWithinReplayRetention(date, startMin, now.getTime()), true);
    assert.deepEqual(clampExtractRange(startMin, startMin + 15), {
      startMin,
      endMin: startMin + 15,
    });
    const iso = civilLocalToUtcIso(date, startMin);
    assert.match(iso, /2026-12-0[67]T/);
    const again = collectCandidateSlots(0, now).filter(
      (s) => s.date === date && s.startMin === startMin
    );
    assert.equal(again.length, 1);
  });
});
