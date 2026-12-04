import assert from "assert";
import { describe, it } from "node:test";
import {
  consolidateCoverageSegments,
  isRangeMagicError,
  parseVodSearchFiles,
  pickOverlappingFile,
} from "./reolinkExtract";

describe("reolink extract error classification", () => {
  it("detecta unknown bc media packet magic", () => {
    assert.equal(
      isRangeMagicError("error: unknown bc media packet magic", ""),
      true
    );
    assert.equal(
      isRangeMagicError(
        "",
        'backend error: unknown bc media packet magic: [6c, 25, 8f, 6f]'
      ),
      true
    );
  });

  it("no marca magic en errores genéricos", () => {
    assert.equal(isRangeMagicError("connection refused", ""), false);
  });
});

describe("parseVodSearchFiles", () => {
  it("lee data.items con startTime/endTime (payload real CLI)", () => {
    const files = parseVodSearchFiles({
      ok: true,
      data: {
        items: [
          {
            channel: 0,
            name: "0120261204085958",
            startTime: "2026-12-04T08:59:58",
            endTime: "2026-12-04T10:00:01",
            fileSize: 149422080,
            streamType: "subStream",
          },
        ],
      },
    });
    assert.equal(files.length, 1);
    assert.equal(files[0].name, "0120261204085958");
    assert.equal(files[0].start, "2026-12-04T08:59:58");
    assert.equal(files[0].end, "2026-12-04T10:00:01");
  });

  it("acepta files legacy", () => {
    const files = parseVodSearchFiles({
      data: {
        files: [{ name: "a", start: "2026-01-01T07:00:00", end: "2026-01-01T08:00:00" }],
      },
    });
    assert.equal(files.length, 1);
    assert.equal(files[0].start, "2026-01-01T07:00:00");
  });
});

describe("pickOverlappingFile", () => {
  it("elige el bloque que solapa fromLocal", () => {
    const pick = pickOverlappingFile(
      [
        {
          name: "early",
          start: "2026-12-04T08:00:00",
          end: "2026-12-04T09:00:00",
        },
        {
          name: "mid",
          start: "2026-12-04T09:00:00",
          end: "2026-12-04T10:00:00",
        },
      ],
      "2026-12-04T09:15:00",
      "2026-12-04T09:16:30"
    );
    assert.equal(pick?.name, "mid");
  });
});

describe("consolidateCoverageSegments", () => {
  it("rellena gaps 07-23", () => {
    const segs = consolidateCoverageSegments(
      [
        {
          name: "a",
          start: "2026-12-04T08:00:00",
          end: "2026-12-04T10:00:00",
        },
        {
          name: "b",
          start: "2026-12-04T12:00:00",
          end: "2026-12-04T13:00:00",
        },
      ],
      7 * 60,
      23 * 60
    );
    assert.ok(segs.some((s) => s.kind === "gap" && s.startMin === 7 * 60));
    assert.ok(segs.some((s) => s.kind === "recorded" && s.startMin === 8 * 60));
    assert.ok(segs.some((s) => s.kind === "gap" && s.startMin === 10 * 60));
  });
});
