/**
 * Debounce de eventos Realtime con pausa si la pestaña está oculta.
 * Marca dirty mientras `document.hidden` y dispara una sola recarga al volver.
 */
export type VisibleDebouncedHandler = {
  schedule: () => void;
  dispose: () => void;
};

export function createVisibleDebouncedHandler(
  getOnUpdate: () => void,
  debounceMs = 750
): VisibleDebouncedHandler {
  let timer: number | null = null;
  let dirty = false;

  const flush = () => {
    timer = null;
    if (typeof document !== "undefined" && document.hidden) {
      dirty = true;
      return;
    }
    dirty = false;
    getOnUpdate();
  };

  const schedule = () => {
    if (typeof window === "undefined") {
      getOnUpdate();
      return;
    }
    if (timer != null) window.clearTimeout(timer);
    timer = window.setTimeout(flush, Math.max(0, debounceMs));
  };

  const onVisibility = () => {
    if (typeof document === "undefined") return;
    if (!document.hidden && dirty) {
      dirty = false;
      getOnUpdate();
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }

  return {
    schedule,
    dispose: () => {
      if (timer != null && typeof window !== "undefined") {
        window.clearTimeout(timer);
        timer = null;
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    },
  };
}
