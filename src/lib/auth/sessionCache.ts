import type { Session } from "@supabase/supabase-js";
import { dedupeInflight } from "../async/dedupeInflight";
import { supabase } from "../supabaseClient";

let cachedSession: Session | null | undefined;
let listenerBound = false;

function ensureAuthListener(): void {
  if (listenerBound) return;
  listenerBound = true;
  const bind = supabase.auth?.onAuthStateChange;
  if (typeof bind !== "function") return;
  // Tipado laxo: mocks de test y versiones de supabase-js varían el callback.
  (bind as (cb: (event: string, session: Session | null) => void) => unknown)(
    (_event, session) => {
      cachedSession = session;
    }
  );
}

/** Sesión en memoria + dedupe; se actualiza con onAuthStateChange. */
export async function getCachedSession(): Promise<Session | null> {
  ensureAuthListener();
  if (cachedSession !== undefined) return cachedSession;
  return dedupeInflight("auth:getSession", async () => {
    try {
      const result = await supabase.auth.getSession();
      cachedSession = result?.data?.session ?? null;
    } catch {
      cachedSession = null;
    }
    return cachedSession;
  });
}

export async function getCachedSessionUserId(): Promise<string | null> {
  const session = await getCachedSession();
  return session?.user?.id ?? null;
}

/** Solo tests — limpia caché y permite re-bind del listener. */
export function resetSessionCacheForTests(): void {
  cachedSession = undefined;
  listenerBound = false;
}
