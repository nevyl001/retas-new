import { createVisibleDebouncedHandler } from "./realtimeVisibleDebounce";

describe("createVisibleDebouncedHandler", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => false,
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("coalescea ráfagas en un solo callback", () => {
    const onUpdate = jest.fn();
    const handler = createVisibleDebouncedHandler(() => onUpdate(), 750);
    handler.schedule();
    handler.schedule();
    handler.schedule();
    expect(onUpdate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(750);
    expect(onUpdate).toHaveBeenCalledTimes(1);
    handler.dispose();
  });

  it("aplaza mientras la pestaña está oculta y flushea al volver", () => {
    let hidden = true;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
    const onUpdate = jest.fn();
    const handler = createVisibleDebouncedHandler(() => onUpdate(), 500);
    handler.schedule();
    jest.advanceTimersByTime(500);
    expect(onUpdate).not.toHaveBeenCalled();

    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    handler.dispose();
  });
});
