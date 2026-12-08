import assert from "assert";
import { describe, it } from "node:test";
import {
  DEFAULT_R2_MAX_BYTES,
  DEFAULT_R2_MAX_OBJECTS,
  DEFAULT_R2_RETENTION_HOURS,
  parseWarmBlockKey,
  readR2RetentionConfig,
  selectExpiredClipTmpKeys,
  selectWarmBlocksToDelete,
} from "./r2Retention";

describe("r2Retention — ventana circular 40 h / 160 / 9 GB", () => {
  it("lee defaults y env RIVIERACAM_R2_*", () => {
    const d = readR2RetentionConfig({});
    assert.equal(d.retentionHours, DEFAULT_R2_RETENTION_HOURS);
    assert.equal(d.maxBytes, DEFAULT_R2_MAX_BYTES);
    assert.equal(d.maxObjects, DEFAULT_R2_MAX_OBJECTS);

    const custom = readR2RetentionConfig({
      RIVIERACAM_R2_RETENTION_HOURS: "40",
      RIVIERACAM_R2_MAX_BYTES: "9000000000",
    } as NodeJS.ProcessEnv);
    assert.equal(custom.retentionHours, 40);
    assert.equal(custom.maxBytes, 9_000_000_000);
    assert.equal(custom.maxObjects, 160);
  });

  it("parsea claves warm YYYY-MM-DD/HH-MM.mp4", () => {
    const p = parseWarmBlockKey("padelito/ch0/2026-12-08/10-15.mp4");
    assert.ok(p);
    assert.equal(p?.date, "2026-12-08");
    assert.equal(p?.startMin, 10 * 60 + 15);
  });

  it("borra bloques >40 h respecto al más reciente y respeta tope de objetos/bytes", () => {
    const newest = Date.UTC(2026, 11, 8, 18, 0, 0); // 12:00 CDMX approx
    const hour = 3600_000;
    const objs = [
      { key: "padelito/ch0/2026-12-08/12-00.mp4", size: 50_000_000 },
      { key: "padelito/ch0/2026-12-08/11-45.mp4", size: 50_000_000 },
      { key: "padelito/ch0/2026-12-06/11-00.mp4", size: 50_000_000 }, // >40h
      { key: "padelito/ch0/2026-12-05/10-00.mp4", size: 50_000_000 },
    ];
    const plan = selectWarmBlocksToDelete(objs, {
      retentionHours: 40,
      maxBytes: 9_000_000_000,
      maxObjects: 160,
      clipTmpMaxAgeMs: 24 * hour,
    }, newest);
    assert.ok(plan.deleteKeys.some((k) => k.includes("2026-12-05")));
    assert.ok(plan.deleteKeys.some((k) => k.includes("2026-12-06")));
    assert.ok(plan.keep.some((k) => k.key.includes("2026-12-08/12-00")));
    assert.ok(plan.keep.some((k) => k.key.includes("2026-12-08/11-45")));
  });

  it("aplica tope de bytes conservando los más nuevos", () => {
    const objs = [];
    for (let i = 0; i < 5; i++) {
      const m = 12 * 60 - i * 15;
      const hh = String(Math.floor(m / 60)).padStart(2, "0");
      const mm = String(m % 60).padStart(2, "0");
      objs.push({
        key: `padelito/ch0/2026-12-08/${hh}-${mm}.mp4`,
        size: 3_000_000_000,
      });
    }
    const plan = selectWarmBlocksToDelete(objs, {
      retentionHours: 40,
      maxBytes: 9_000_000_000,
      maxObjects: 160,
      clipTmpMaxAgeMs: 86_400_000,
    });
    assert.ok(plan.keep.length <= 3);
    assert.ok(plan.deleteKeys.length >= 2);
    assert.ok(plan.totalBytesAfter <= 9_000_000_000);
  });

  it("selecciona clips/ temporales viejos", () => {
    const now = Date.UTC(2026, 11, 8, 12, 0, 0);
    const keys = selectExpiredClipTmpKeys(
      [
        {
          key: "padelito/clips/old.mp4",
          size: 10,
          lastModifiedMs: now - 30 * 3600_000,
        },
        {
          key: "padelito/clips/new.mp4",
          size: 10,
          lastModifiedMs: now - 2 * 3600_000,
        },
      ],
      24 * 3600_000,
      now
    );
    assert.deepEqual(keys, ["padelito/clips/old.mp4"]);
  });
});
