import { resolvePlayableVideoUrl } from "./catalog";
import {
  buildClubConnectorSourceRef,
  parseClubConnectorSourceRef,
} from "./adminCamerasApi";
import { civilDateAndMinutesToUtcIso } from "./civilTime";

describe("rivieracam admin/player playback helpers", () => {
  it("no ofrece Ver grabación sin videoUrl", () => {
    expect(
      resolvePlayableVideoUrl({
        startMin: 0,
        endMin: 1,
        kind: "recorded",
      })
    ).toBeNull();
  });

  it("acepta solo URL no vacía", () => {
    expect(
      resolvePlayableVideoUrl({
        startMin: 0,
        endMin: 1,
        kind: "recorded",
        videoUrl: "https://example.com/clip.mp4",
      })
    ).toBe("https://example.com/clip.mp4");
  });
});

describe("club_connector source_ref", () => {
  it("build/parse round-trip scoped a connector+alias+canal", () => {
    const ref = buildClubConnectorSourceRef({
      connectorId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      alias: "riviera-nev",
      channel: 0,
    });
    expect(ref).toBe(
      "connector:aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee|alias:riviera-nev|ch:0"
    );
    expect(parseClubConnectorSourceRef(ref)).toEqual({
      connectorId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      alias: "riviera-nev",
      channel: 0,
    });
  });

  it("aisla dos clubes con el mismo alias/canal vía connectorId distinto", () => {
    const a = buildClubConnectorSourceRef({
      connectorId: "club-a",
      alias: "riviera-nev",
      channel: 0,
    });
    const b = buildClubConnectorSourceRef({
      connectorId: "club-b",
      alias: "riviera-nev",
      channel: 0,
    });
    expect(a).not.toBe(b);
    expect(parseClubConnectorSourceRef(a).connectorId).toBe("club-a");
    expect(parseClubConnectorSourceRef(b).connectorId).toBe("club-b");
  });
});

describe("civilTime → UTC (player / coverage)", () => {
  it("dedupe key conceptual: assignment|start|end", () => {
    const assignmentId = "asg-1";
    const start = civilDateAndMinutesToUtcIso(
      "2026-03-01",
      20 * 60,
      "America/Mexico_City"
    );
    const end = civilDateAndMinutesToUtcIso(
      "2026-03-01",
      20 * 60 + 1,
      "America/Mexico_City"
    );
    const key = `${assignmentId}|${start}|${end}`;
    expect(key).toContain("asg-1|");
    expect(Date.parse(start)).toBeLessThan(Date.parse(end));
  });

  it("20:00 America/Mexico_City en marzo es UTC-6", () => {
    const iso = civilDateAndMinutesToUtcIso(
      "2026-03-01",
      20 * 60,
      "America/Mexico_City"
    );
    // CST (no DST in MX after 2022 policy) → 02:00 UTC next day
    expect(iso.startsWith("2026-03-02T02:00:00")).toBe(true);
  });
});
