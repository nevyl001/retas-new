import {
  buildCloudTurnSlots,
  buildMatchHourSlots,
  buildMatchTimelineData,
  buildQuickTurnSlots,
  clampAuthorizedSlotStart,
  clampMediaSeekSeconds,
  daypartForMinute,
  findActiveQuickTurn,
  findMostRecentRecordedDate,
  formatClipDurationLabel,
  formatDecimalMinuteToHms,
  isForwardSeekBlockedAtEdge,
  longestFullCloudMatchDuration,
  pickFirstCloudStartInRange,
  pickLatestCloudStart,
  pickPreferredCloudOrRecordedStart,
  readMediaSeekableBounds,
  resolveRecordedStartMinute,
  summarizeMatchWindow,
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

  test("buildMatchHourSlots solo marca horas con bloques R2 (cloud-only)", () => {
    const hours = buildMatchHourSlots([
      { startMin: 17 * 60, endMin: 18 * 60, kind: "cloud" },
      { startMin: 18 * 60, endMin: 19 * 60, kind: "recorded" },
      { startMin: 20 * 60, endMin: 20 * 60 + 15, kind: "cloud" },
    ]);
    expect(hours.map((h) => h.label)).toEqual(["17:00", "20:00"]);
    expect(hours[0].cloudReady).toBe(true);
    expect(hours[1].cloudReady).toBe(true);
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

  test("clampAuthorizedSlotStart y daypartForMinute respetan ventana estricta 07:00-23:00", () => {
    expect(clampAuthorizedSlotStart(300)).toBe(420); // 05:00 -> 07:00
    expect(clampAuthorizedSlotStart(1380)).toBe(22 * 60 + 45); // 23:00 -> 22:45
    expect(clampAuthorizedSlotStart(19 * 60 + 22)).toBe(19 * 60 + 15);
    expect(daypartForMinute(7 * 60)).toBe("morning");
    expect(daypartForMinute(15 * 60)).toBe("afternoon");
    expect(daypartForMinute(22 * 60 + 45)).toBe("night");
  });

  test("pickPreferredCloudOrRecordedStart elige el primer bloque R2 nunca 07:00 vacío", () => {
    const picked = pickPreferredCloudOrRecordedStart(
      [
        {
          startMin: 8 * 60,
          endMin: 8 * 60 + 15,
          label: "08:00",
          r2Key: "club/ch0/2026-12-07/08-00.mp4",
          kind: "cloud",
        },
        {
          startMin: 9 * 60 + 15,
          endMin: 9 * 60 + 30,
          label: "09:15",
          r2Key: "club/ch0/2026-12-07/09-15.mp4",
          kind: "cloud",
        },
      ],
      [{ startMin: 420, endMin: 1380, kind: "gap" }]
    );
    expect(picked).toBe(8 * 60);
    expect(pickPreferredCloudOrRecordedStart([], [{ startMin: 420, endMin: 1380, kind: "gap" }])).toBeNull();
    // Sin R2 no cae a NVR recorded
    expect(
      pickPreferredCloudOrRecordedStart(
        [],
        [{ startMin: 8 * 60, endMin: 10 * 60, kind: "recorded" }]
      )
    ).toBeNull();
  });

  test("pickFirstCloudStartInRange toma el primer bloque R2 de la franja", () => {
    const slots = [
      {
        startMin: 8 * 60 + 15,
        endMin: 8 * 60 + 30,
        label: "08:15",
        r2Key: "k1",
        kind: "cloud" as const,
      },
      {
        startMin: 9 * 60,
        endMin: 9 * 60 + 15,
        label: "09:00",
        r2Key: "k2",
        kind: "cloud" as const,
      },
    ];
    expect(pickFirstCloudStartInRange(slots, 7 * 60, 12 * 60)).toBe(8 * 60 + 15);
    expect(pickFirstCloudStartInRange(slots, 12 * 60, 18 * 60)).toBeNull();
  });

  test("summarizeMatchWindow y buildMatchTimelineData calculan turnos de 90 min y cierran en 23:00", () => {
    const summary = summarizeMatchWindow({
      startMin: 19 * 60,
      durationMin: 90,
      cloudSlots: [
        { startMin: 19 * 60, endMin: 19 * 60 + 15, label: "19:00", r2Key: "k1", kind: "cloud" },
        { startMin: 19 * 60 + 15, endMin: 19 * 60 + 30, label: "19:15", r2Key: "k2", kind: "cloud" },
      ],
      coverage: [
        { startMin: 19 * 60, endMin: 20 * 60 + 30, kind: "recorded" },
      ],
    });
    expect(summary.startLabel).toBe("19:00");
    expect(summary.endLabel).toBe("20:30");
    expect(summary.totalBlocks).toBe(6);
    expect(summary.cloudReadyCount).toBe(2);
    // Cloud-only: recordedCount = bloques con R2
    expect(summary.recordedCount).toBe(2);
    expect(summary.allCloudReady).toBe(false);

    const lateSummary = summarizeMatchWindow({
      startMin: 22 * 60,
      durationMin: 90,
      cloudSlots: [],
      coverage: [],
    });
    expect(lateSummary.endLabel).toBe("23:00");
    expect(lateSummary.actualDurationMin).toBe(60);
    expect(lateSummary.recordedCount).toBe(0);
    expect(lateSummary.firstAvailableMin).toBeNull();
    expect(lateSummary.isPartial).toBe(false);

    const partialSummary = summarizeMatchWindow({
      startMin: 9 * 60,
      durationMin: 90,
      cloudSlots: [
        { startMin: 9 * 60 + 15, endMin: 9 * 60 + 30, label: "09:15", r2Key: "club/ch0/2026-12-07/09-15.mp4", kind: "cloud" },
      ],
      coverage: [
        { startMin: 420, endMin: 9 * 60 + 15, kind: "gap" },
        { startMin: 9 * 60 + 15, endMin: 9 * 60 + 30, kind: "cloud", r2Key: "club/ch0/2026-12-07/09-15.mp4" },
        { startMin: 9 * 60 + 30, endMin: 1380, kind: "gap" },
      ],
    });
    expect(partialSummary.isPartial).toBe(true);
    expect(partialSummary.cloudReadyCount).toBe(1);
    expect(partialSummary.availableRangeText).toBe("09:15–09:30");
    expect(partialSummary.firstAvailableMin).toBe(9 * 60 + 15);
    expect(partialSummary.firstAvailableR2Key).toBe("club/ch0/2026-12-07/09-15.mp4");

    const timeline = buildMatchTimelineData({
      matchStartMin: 19 * 60,
      matchEndMin: 20 * 60 + 30,
      coverage: [{ startMin: 19 * 60, endMin: 20 * 60 + 30, kind: "recorded" }],
      cloudSlots: [{ startMin: 19 * 60, endMin: 19 * 60 + 15, label: "19:00", r2Key: "k1", kind: "cloud" }],
    });
    expect(timeline.ticks[0].label).toBe("19:00");
    expect(timeline.ticks[timeline.ticks.length - 1].label).toBe("20:30");
    expect(timeline.segments[0]).toEqual({ startMin: 19 * 60, endMin: 19 * 60 + 15, kind: "cloud" });
    // Solo el bloque R2 cuenta como reproducible
    expect(timeline.maxCloudMin).toBe(19 * 60 + 15);

    // Recorte real hasta maxCloudTime dentro del último bloque parcial (12:00:00 → 12:05:46)
    const actualEndMin = 12 * 60 + 346 / 60;
    const partialCloudTimeline = buildMatchTimelineData({
      matchStartMin: 12 * 60,
      matchEndMin: 13 * 60,
      coverage: [
        { startMin: 12 * 60, endMin: 12 * 60 + 15, kind: "cloud", r2Key: "club/ch0/2026-12-07/12-00.mp4" },
        { startMin: 12 * 60 + 15, endMin: 13 * 60, kind: "gap" },
      ],
      cloudSlots: [
        { startMin: 12 * 60, endMin: 12 * 60 + 15, label: "12:00", r2Key: "club/ch0/2026-12-07/12-00.mp4", kind: "cloud" },
      ],
      loadedSlotEnd: { slotStartMin: 12 * 60, actualEndMin },
    });
    expect(partialCloudTimeline.maxCloudMin).toBeCloseTo(actualEndMin, 5);
    expect(partialCloudTimeline.segments).toHaveLength(2);
    expect(partialCloudTimeline.segments[0].kind).toBe("cloud");
    expect(partialCloudTimeline.segments[0].endMin).toBeCloseTo(actualEndMin, 5);
    expect(partialCloudTimeline.segments[1].kind).toBe("gap");
    expect(partialCloudTimeline.segments[1].startMin).toBeCloseTo(actualEndMin, 5);
    expect(partialCloudTimeline.segments[1].endMin).toBe(13 * 60);

    // Helpers seekable / clamp / +10s edge
    expect(clampMediaSeekSeconds({ targetSec: 352, minSec: 0, maxCloudSec: 346, seekableMaxSec: 346 })).toBe(346);
    expect(clampMediaSeekSeconds({ targetSec: -5, minSec: 0, maxCloudSec: 346, seekableMaxSec: 346 })).toBe(0);
    expect(isForwardSeekBlockedAtEdge(344.5, 346, 1)).toBe(false);
    expect(isForwardSeekBlockedAtEdge(345.1, 346, 1)).toBe(true);
    expect(
      readMediaSeekableBounds({
        duration: 346,
        seekable: {
          length: 1,
          start: () => 0,
          end: () => 400,
        } as unknown as TimeRanges,
      })
    ).toEqual({ minSec: 0, maxSec: 346 });
  });

  test("pickLatestCloudStart elige el bloque R2 más reciente", () => {
    expect(
      pickLatestCloudStart([
        {
          startMin: 18 * 60,
          endMin: 18 * 60 + 15,
          label: "18:00",
          r2Key: "k-early",
          kind: "cloud",
        },
        {
          startMin: 19 * 60 + 45,
          endMin: 20 * 60,
          label: "19:45",
          r2Key: "k-late",
          kind: "cloud",
        },
      ])
    ).toBe(19 * 60 + 45);
    expect(pickLatestCloudStart([])).toBeNull();
  });

  test("longestFullCloudMatchDuration baja a 60 cuando 90 no está completo en R2", () => {
    const hourBlocks = [0, 15, 30, 45].map((q) => ({
      startMin: 18 * 60 + q,
      endMin: 18 * 60 + q + 15,
      label: `18:${String(q).padStart(2, "0")}`,
      r2Key: `k-${q}`,
      kind: "cloud" as const,
    }));
    expect(
      longestFullCloudMatchDuration({
        startMin: 18 * 60,
        cloudSlots: hourBlocks,
        coverage: hourBlocks.map((b) => ({
          startMin: b.startMin,
          endMin: b.endMin,
          kind: "cloud" as const,
          r2Key: b.r2Key,
        })),
      })
    ).toBe(60);
    expect(
      longestFullCloudMatchDuration({
        startMin: 18 * 60,
        cloudSlots: hourBlocks.slice(0, 2),
        coverage: [],
      })
    ).toBeNull();
  });
});
