import assert from "assert";
import { describe, it } from "node:test";
import { parseEndpointRow, endpointWorkerKey } from "./cameraCatalog";
import {
  snapSlotStart,
  workerBackoffMs,
  slotLabel,
  currentOpenSlot,
} from "./slotClock";
import { buildWarmObjectKey, normalizeClubSlug } from "./r2Client";
import { libx264FallbackArgs } from "./ffmpeg";

describe("hub slot clock", () => {
  it("snapSlotStart alinea a 00/15/30/45", () => {
    assert.equal(snapSlotStart(0), 0);
    assert.equal(snapSlotStart(14), 0);
    assert.equal(snapSlotStart(15), 15);
    assert.equal(snapSlotStart(29), 15);
    assert.equal(snapSlotStart(45), 45);
    assert.equal(snapSlotStart(59), 45);
  });

  it("workerBackoffMs 30→60→120", () => {
    assert.equal(workerBackoffMs(0), 30_000);
    assert.equal(workerBackoffMs(1), 60_000);
    assert.equal(workerBackoffMs(2), 120_000);
    assert.equal(workerBackoffMs(9), 120_000);
  });

  it("slotLabel formatea HH-MM", () => {
    assert.equal(slotLabel(0), "00-00");
    assert.equal(slotLabel(75), "01-15");
    assert.equal(slotLabel(23 * 60 + 45), "23-45");
  });

  it("currentOpenSlot usa America/Mexico_City", () => {
    const open = currentOpenSlot("America/Mexico_City");
    assert.match(open.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(open.startMin % 15, 0);
    assert.equal(open.endMin - open.startMin, 15);
    assert.ok(open.remainingSec >= 1 && open.remainingSec <= 15 * 60);
  });
});

describe("hub catalog parse", () => {
  it("parseEndpointRow normaliza slug y canal", () => {
    const ep = parseEndpointRow({
      camera_id: "cam-1",
      club_id: "club-1",
      club_slug: "Padelito Warehouse!",
      channel: 2,
      rtsp_main_url: "rtsp://user:pass@1.2.3.4:554/h264Preview_01_main",
      recording_enabled: true,
      connector_id: "conn-1",
      connector_token: "tok",
    });
    assert.ok(ep);
    assert.equal(ep!.clubSlug, "padelito-warehouse");
    assert.equal(ep!.channel, 2);
    assert.equal(ep!.rtspMainUrl?.startsWith("rtsp://"), true);
    assert.equal(
      endpointWorkerKey(ep!),
      "padelito-warehouse|ch2|cam-1"
    );
  });

  it("rechaza filas sin ids", () => {
    assert.equal(parseEndpointRow({ club_slug: "x" }), null);
  });
});

describe("hub R2 keys multi-club", () => {
  it("buildWarmObjectKey respeta slug explícito", () => {
    assert.equal(
      buildWarmObjectKey(0, "2026-12-09", 7 * 60 + 15, "club-a"),
      "club-a/ch0/2026-12-09/07-15.mp4"
    );
    assert.equal(normalizeClubSlug("Foo Bar"), "foo-bar");
  });
});

describe("encode Linux profile", () => {
  it("libx264 fallback incluye CRF20 veryfast maxrate 6500k", () => {
    const args = libx264FallbackArgs();
    assert.ok(args.includes("libx264"));
    assert.ok(args.includes("veryfast"));
    assert.ok(args.includes("20"));
    assert.ok(args.includes("6500k"));
    assert.ok(args.includes("13000k"));
    assert.ok(args.includes("high"));
  });
});
