/**
 * @jest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { useAmericanoPublicMeta } from "./useAmericanoPublicMeta";
import { getTournamentByIdPublic } from "../lib/database";
import { supabase } from "../lib/supabaseClient";
import { AMERICANO_PUBLIC_POLL_INTERVAL_MS } from "../lib/americano/publicPoll";

jest.mock("../lib/database", () => ({ getTournamentByIdPublic: jest.fn() }));
jest.mock("../lib/supabaseClient", () => ({
  supabase: { channel: jest.fn(), removeChannel: jest.fn() },
}));

const fetchMeta = getTournamentByIdPublic as jest.Mock;
const base = {
  id: "t1",
  name: "Americano",
  user_id: "org",
  is_started: true,
  programado_en: "2026-12-30T17:00:00Z",
  programado_hasta: "2026-12-30T20:00:00Z",
  lugar: "Club",
  mostrar_lugar: true,
};
const moved = { ...base, programado_en: "2026-12-30T18:00:00Z" };

let emit: () => void;
let filter: Record<string, string>;

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

beforeEach(() => {
  jest.useFakeTimers();
  const channel = {
    on: (_: string, f: Record<string, string>, cb: () => void) => {
      filter = f;
      emit = cb;
      return channel;
    },
    subscribe: () => channel,
  };
  (supabase.channel as jest.Mock).mockReturnValue(channel);
  fetchMeta.mockResolvedValue(base);
});

afterEach(() => jest.useRealTimers());

it("aplica el nuevo horario al recibir el cambio en vivo", async () => {
  const { result, unmount } = renderHook(() => useAmericanoPublicMeta("t1"));
  await flush();
  expect(result.current.programadoEn).toBe(base.programado_en);
  expect(filter).toMatchObject({ table: "tournaments", filter: "id=eq.t1" });

  fetchMeta.mockResolvedValue(moved);
  act(() => {
    emit();
    jest.advanceTimersByTime(600);
  });
  await flush();
  expect(result.current.programadoEn).toBe(moved.programado_en);

  unmount();
  expect(supabase.removeChannel).toHaveBeenCalled();
});

it("recupera el cambio por poll y al volver a la pestaña", async () => {
  const { result } = renderHook(() => useAmericanoPublicMeta("t1"));
  await flush();
  expect(fetchMeta).toHaveBeenCalledTimes(1);

  fetchMeta.mockResolvedValue(moved);
  act(() => {
    jest.advanceTimersByTime(AMERICANO_PUBLIC_POLL_INTERVAL_MS);
  });
  await flush();
  expect(result.current.programadoEn).toBe(moved.programado_en);

  fetchMeta.mockResolvedValue({ ...moved, programado_en: null, mostrar_lugar: false });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await flush();
  expect(result.current.programadoEn).toBeNull();
  expect(result.current.lugar).toBeNull();
});

it("conserva los datos si una recarga falla", async () => {
  const { result } = renderHook(() => useAmericanoPublicMeta("t1"));
  await flush();
  fetchMeta.mockRejectedValueOnce(new Error("offline"));
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await flush();
  fetchMeta.mockResolvedValueOnce(null);
  act(() => {
    emit();
    jest.advanceTimersByTime(600);
  });
  await flush();
  expect(result.current.programadoEn).toBe(base.programado_en);
  expect(result.current.organizadorId).toBe("org");
});

it("ignora respuestas viejas o de otra reta", async () => {
  let resolveOld: (v: unknown) => void = () => undefined;
  fetchMeta.mockImplementationOnce(() => new Promise((r) => (resolveOld = r)));
  const { result, rerender } = renderHook(({ id }) => useAmericanoPublicMeta(id), {
    initialProps: { id: "t1" },
  });
  fetchMeta.mockResolvedValueOnce({ ...base, id: "t2", name: "Otra" });
  rerender({ id: "t2" });
  await flush();
  resolveOld(base);
  await flush();
  expect(result.current.name).toBe("Otra");
});
