import assert from "node:assert/strict";
import { test } from "node:test";
import { idleQueueCap, nextQueueDelay } from "./jobsBackoff";

test("idle worker backs off and pending demand resets its clock", () => {
  let delay = 15_000;
  for (const expected of [30_000, 60_000, 120_000, 120_000]) {
    delay = nextQueueDelay(delay, false, 15_000, idleQueueCap());
    assert.equal(delay, expected);
  }
  assert.equal(nextQueueDelay(delay, true, 15_000, idleQueueCap()), 15_000);
  assert.equal(idleQueueCap("20000"), 60_000);
  assert.equal(idleQueueCap("90000"), 90_000);
  assert.equal(idleQueueCap("200000"), 120_000);
  assert.equal(idleQueueCap("bad"), 120_000);
});

test("hub cadence respects its configured floor and a minute idle cap", () => {
  assert.equal(nextQueueDelay(40_000, false, 5_000, 60_000), 60_000);
  assert.equal(nextQueueDelay(60_000, true, 5_000, 60_000), 5_000);
  assert.equal(nextQueueDelay(90_000, false, 90_000, 60_000), 90_000);
});
