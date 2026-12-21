import { watchActivity } from "./networkSync";
import { supabase } from "../../lib/supabaseClient";

jest.mock("../../lib/supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "club-a" } } },
      }),
    },
    channel: jest.fn(() => ({
      on: jest.fn().mockReturnThis(),
      subscribe: jest.fn(),
    })),
    removeChannel: jest.fn(),
  },
}));

test("club aislado, señal compartida, respaldo visible y cierre al salir", async () => {
  jest.useFakeTimers();
  (supabase.channel as jest.Mock).mockImplementation(() => ({
    on: jest.fn().mockReturnThis(),
    subscribe: jest.fn(),
  }));
  const refresh = jest.fn();
  const close = watchActivity("club", undefined, refresh);
  const other = watchActivity("club", undefined, jest.fn());
  await Promise.resolve();
  expect(supabase.channel).toHaveBeenCalledTimes(1);
  const [event, filter, signal] = (supabase.channel as jest.Mock).mock
    .results[0].value.on.mock.calls[0];
  expect(event).toBe("postgres_changes");
  expect(filter).toMatchObject({
    table: "wallet_network_signal",
    filter: "club=eq.club-a",
  });
  signal();
  expect(refresh).toHaveBeenCalledTimes(2);
  signal({ new: { club: "club-a", revision: "1" } });
  signal({ new: { club: "club-a", revision: "1" } });
  signal({ new: { club: "club-b", revision: "2" } });
  expect(refresh).toHaveBeenCalledTimes(3);
  jest.advanceTimersByTime(59999);
  expect(refresh).toHaveBeenCalledTimes(3);
  jest.advanceTimersByTime(1);
  expect(refresh).toHaveBeenCalledTimes(4);
  other();
  expect(supabase.removeChannel).not.toHaveBeenCalled();
  const hidden = jest.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(120000);
  expect(refresh).toHaveBeenCalledTimes(4);
  close();
  hidden.mockRestore();
  jest.useRealTimers();
});
