import {
  COVERAGE_POLL_BASE_MS,
  COVERAGE_POLL_MAX_MS,
  LIVE_CLOUD_POLL_BASE_MS,
  LIVE_CLOUD_POLL_MAX_MS,
  nextCoveragePollDelayMs,
  nextLiveCloudPollDelayMs,
} from "./pollSchedule";

describe("pollSchedule", () => {
  it("coverage arranca en la base y crece hasta el tope", () => {
    expect(nextCoveragePollDelayMs(0)).toBe(COVERAGE_POLL_BASE_MS);
    expect(nextCoveragePollDelayMs(1)).toBe(3_750);
    expect(nextCoveragePollDelayMs(2)).toBe(5_625);
    expect(nextCoveragePollDelayMs(3)).toBe(COVERAGE_POLL_MAX_MS);
    expect(nextCoveragePollDelayMs(50)).toBe(COVERAGE_POLL_MAX_MS);
  });

  it("live cloud vuelve a la base tras un cambio y se espacia sin cambios", () => {
    expect(nextLiveCloudPollDelayMs(0)).toBe(LIVE_CLOUD_POLL_BASE_MS);
    expect(nextLiveCloudPollDelayMs(1)).toBe(22_500);
    expect(nextLiveCloudPollDelayMs(2)).toBe(33_750);
    expect(nextLiveCloudPollDelayMs(3)).toBe(50_625);
    expect(nextLiveCloudPollDelayMs(4)).toBe(LIVE_CLOUD_POLL_MAX_MS);
    expect(nextLiveCloudPollDelayMs(99)).toBe(LIVE_CLOUD_POLL_MAX_MS);
  });

  it("entradas inválidas caen a la base", () => {
    expect(nextCoveragePollDelayMs(-3)).toBe(COVERAGE_POLL_BASE_MS);
    expect(nextCoveragePollDelayMs(Number.NaN)).toBe(COVERAGE_POLL_BASE_MS);
    expect(nextLiveCloudPollDelayMs(-1)).toBe(LIVE_CLOUD_POLL_BASE_MS);
  });
});
