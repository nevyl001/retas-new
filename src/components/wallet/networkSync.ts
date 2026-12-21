import { supabase } from "../../lib/supabaseClient";

type Scope = "player" | "master" | "club";
type Listener = () => void;
const streams = new Map<
  string,
  {
    listeners: Set<Listener>;
    stop: Listener;
  }
>();

// Never stream visits. Signals invalidate an authorized HTTP view.
function subscribe(key: string, club: string | undefined, notify: Listener) {
  let stream = streams.get(key);
  if (!stream) {
    const listeners = new Set<Listener>();
    const channel = supabase.channel("wallet-sync-" + key);
    const emit = () => listeners.forEach((listener) => listener());
    const revisions = new Map<string, string>();
    channel
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "wallet_network_signal",
          ...(club ? { filter: "club=eq." + club } : {}),
        },
        (payload) => {
          const row = payload?.new as
            { club?: string; revision?: string } | undefined;
          if (row?.club && row.revision) {
            if (club && row.club !== club) return;
            if (revisions.get(row.club) === row.revision) return;
            revisions.set(row.club, row.revision);
          }
          emit();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") emit(); // reconcile the connection gap
      });
    stream = {
      listeners,
      stop: () => {
        void supabase.removeChannel(channel);
      },
    };
    streams.set(key, stream);
  }
  const active = stream;
  active.listeners.add(notify);
  return () => {
    active.listeners.delete(notify);
    if (!active.listeners.size) {
      streams.delete(key);
      active.stop();
    }
  };
}

export function watchActivity(
  scope: Scope,
  account: string | undefined,
  refresh: Listener,
) {
  let dispose: Listener | undefined;
  function reconcile() {
    dispose?.();
    dispose = undefined;
    if (document.hidden || !navigator.onLine) return;
    refresh();
    // Safety reconciliation also covers silently dropped websocket messages.
    const timer = window.setInterval(refresh, 60000);
    let live = true;
    let detach: Listener | undefined;
    dispose = () => {
      live = false;
      detach?.();
      window.clearInterval(timer);
    };
    if (scope === "player") return; // Cookie-only sessions have no Supabase JWT.
    void supabase.auth
      .getSession()
      .then(({ data }) => {
        const user = data.session?.user?.id;
        if (!live || !user) return;
        const club = scope === "club" ? user : account;
        detach = subscribe(user + "-" + (club || "all"), club, refresh);
      })
      .catch(() => {
        if (live)
          console.warn(
            "Riviera Network sin conexión en tiempo real. Se actualizará cada minuto.",
          );
      });
  }
  document.addEventListener("visibilitychange", reconcile);
  window.addEventListener("online", reconcile);
  window.addEventListener("offline", reconcile);
  window.addEventListener("riviera-visit", refresh);
  reconcile();
  return () => {
    dispose?.();
    document.removeEventListener("visibilitychange", reconcile);
    window.removeEventListener("online", reconcile);
    window.removeEventListener("offline", reconcile);
    window.removeEventListener("riviera-visit", refresh);
  };
}
