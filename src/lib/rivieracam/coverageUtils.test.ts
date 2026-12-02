import {
  labelToMinutes,
  minutesToLabel,
  statusAtMinute,
} from "./coverageUtils";
import { getDemoCoverageForCourt } from "./demoCatalog";

describe("rivieracam coverageUtils", () => {
  it("parsea y formatea horas con minutos (20:40)", () => {
    expect(labelToMinutes("20:40")).toBe(20 * 60 + 40);
    expect(minutesToLabel(20 * 60 + 40)).toBe("20:40");
  });

  it("distingue hueco y siguiente grabación en Cancha Central demo", () => {
    const segs = getDemoCoverageForCourt("aca-c1");
    const atGap = statusAtMinute(segs, 20 * 60 + 42);
    expect(atGap).toEqual(
      expect.objectContaining({
        kind: "gap",
        nextRecordedStartMin: 20 * 60 + 45,
      })
    );
    const atRecorded = statusAtMinute(segs, 20 * 60 + 30);
    expect(atRecorded.kind).toBe("recorded");
  });

  it("marca disponibilidad pendiente en canchas sin DVR demo", () => {
    const segs = getDemoCoverageForCourt("aca-c3");
    expect(statusAtMinute(segs, 20 * 60 + 40).kind).toBe("pending");
  });
});
