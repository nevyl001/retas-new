import {
  buildCloudTurnSlots,
  buildDarkCalendarMonth,
  buildMatchHourSlots,
  buildQuickTurnSlots,
  findActiveQuickTurn,
  findMostRecentRecordedDate,
  formatClipDurationLabel,
  formatDecimalMinuteToHms,
  resolveRecordedStartMinute,
} from "./studioUtils";

describe("studioUtils", () => {
  test("buildCloudTurnSlots ordena newest-first con r2Key literal", () => {
    const turns = buildCloudTurnSlots([
      {
        startMin: 20 * 60 + 45,
        endMin: 21 * 60,
        label: "20:45",
        r2Key: "padelito/ch0/2026-12-06/20-45.mp4",
        kind: "cloud",
      },
      {
        startMin: 21 * 60,
        endMin: 21 * 60 + 15,
        label: "21:00",
        r2Key: "padelito/ch0/2026-12-06/21-00.mp4",
        kind: "cloud",
      },
    ]);
    expect(turns.map((t) => t.label)).toEqual(["21:00", "20:45"]);
    expect(turns[0].r2Key).toBe("padelito/ch0/2026-12-06/21-00.mp4");
  });

  test("buildMatchHourSlots marca horas cloud vs NVR", () => {
    const hours = buildMatchHourSlots([
      { startMin: 17 * 60, endMin: 18 * 60, kind: "cloud" },
      { startMin: 18 * 60, endMin: 19 * 60, kind: "recorded" },
      { startMin: 20 * 60, endMin: 20 * 60 + 15, kind: "cloud" },
    ]);
    expect(hours.map((h) => h.label)).toEqual(["17:00", "18:00", "20:00"]);
    expect(hours[0].cloudReady).toBe(true);
    expect(hours[1].cloudReady).toBe(false);
    expect(hours[2].cloudReady).toBe(true);
  });

  test("buildQuickTurnSlots agrupa tramos contiguos y divide bloques largos en turnos de 90 min", () => {
    const slots = buildQuickTurnSlots([
      { startMin: 540, endMin: 720, kind: "recorded" }, // 09:00-12:00 (180 min -> 2 turnos de 90)
      { startMin: 1080, endMin: 1170, kind: "recorded" }, // 18:00-19:30 (90 min)
      { startMin: 1171, endMin: 1260, kind: "recorded" }, // gap 1 min -> fusionado con anterior -> 18:00-21:00 -> 2 turnos
    ]);
    expect(slots.map((s) => s.rangeLabel)).toEqual([
      "09:00–10:30",
      "10:30–12:00",
      "18:00–19:30",
      "19:30–21:00",
    ]);
    expect(findActiveQuickTurn(slots, 1100)?.rangeLabel).toBe("18:00–19:30");
  });

  test("resolveRecordedStartMinute alinea a inicio de slot 15 min; cloud gana en preferLatest", () => {
    const segs = [
      { startMin: 540, endMin: 600, kind: "recorded" as const },
      { startMin: 600, endMin: 1080, kind: "gap" as const },
      { startMin: 1080, endMin: 1200, kind: "recorded" as const },
      { startMin: 1200, endMin: 1260, kind: "cloud" as const },
    ];
    // 560 → slot 09:15 (555)
    expect(resolveRecordedStartMinute(segs, 560, false)).toBe(555);
    // fuera de tramo → último bloque (cloud 21:00 = 1260 → start 1245? end 1260 → floor(1259/15)*15=1245)
    expect(resolveRecordedStartMinute(segs, 700, false)).toBe(1245);
    expect(resolveRecordedStartMinute(segs, 560, true)).toBe(1245);
    expect(resolveRecordedStartMinute([{ startMin: 420, endMin: 1380, kind: "gap" }], 700)).toBeNull();
  });

  test("findMostRecentRecordedDate devuelve la fecha YYYY-MM-DD más reciente", () => {
    expect(findMostRecentRecordedDate(["2026-12-01", "2026-12-05", "2026-12-03"])).toBe(
      "2026-12-05"
    );
    expect(findMostRecentRecordedDate([])).toBeNull();
  });

  test("formatDecimalMinuteToHms y formatClipDurationLabel formatean sin saltos", () => {
    expect(formatDecimalMinuteToHms(19 * 60 + 42.25)).toBe("19:42:15");
    expect(formatClipDurationLabel(25)).toBe("25s");
    expect(formatClipDurationLabel(75)).toBe("1m 15s");
  });

  test("buildDarkCalendarMonth marca grabaciones y deshabilita fuera de rango", () => {
    const cells = buildDarkCalendarMonth({
      year: 2026,
      monthZeroBased: 11,
      selectedDate: "2026-12-05",
      today: "2026-12-06",
      minDate: "2026-11-10",
      maxDate: "2026-12-06",
      recordedDates: new Set(["2026-12-03", "2026-12-05"]),
    });
    expect(cells).toHaveLength(42);
    const dec5 = cells.find((c) => c.date === "2026-12-05");
    const dec10 = cells.find((c) => c.date === "2026-12-10");
    expect(dec5?.isSelected).toBe(true);
    expect(dec5?.hasRecording).toBe(true);
    expect(dec10?.disabled).toBe(true);
  });
});
