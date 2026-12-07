import assert from "assert";
import { describe, it, beforeEach } from "node:test";
import {
  noteJobProcessing,
  __resetJobLoopGuardForTests,
} from "./jobLoopGuard";

describe("jobLoopGuard", () => {
  beforeEach(() => {
    __resetJobLoopGuardForTests();
    delete process.env.RIVIERACAM_JOB_LOOP_GUARD;
    delete process.env.RIVIERACAM_JOB_LOOP_GUARD_MAX;
    delete process.env.RIVIERACAM_JOB_LOOP_GUARD_WINDOW_MS;
  });

  it("permite hasta 3 procesamientos y bloquea el 4º con un solo shouldLog", () => {
    const t0 = 1_000_000;
    assert.equal(noteJobProcessing("j1", t0).blocked, false);
    assert.equal(noteJobProcessing("j1", t0 + 1000).blocked, false);
    assert.equal(noteJobProcessing("j1", t0 + 2000).blocked, false);
    const fourth = noteJobProcessing("j1", t0 + 3000);
    assert.equal(fourth.blocked, true);
    if (fourth.blocked) assert.equal(fourth.shouldLog, true);
    const fifth = noteJobProcessing("j1", t0 + 4000);
    assert.equal(fifth.blocked, true);
    if (fifth.blocked) assert.equal(fifth.shouldLog, false);
  });

  it("se puede desactivar con RIVIERACAM_JOB_LOOP_GUARD=false", () => {
    process.env.RIVIERACAM_JOB_LOOP_GUARD = "false";
    const t0 = 2_000_000;
    for (let i = 0; i < 10; i += 1) {
      assert.equal(noteJobProcessing("j2", t0 + i).blocked, false);
    }
  });
});
