import type { Session } from "@supabase/supabase-js";
import { dedupeInflight } from "../async/dedupeInflight";
import { supabase } from "../supabaseClient";

let cachedSession: Session | null | undefined;
let listenerBound = false;

function ensureAuthListener(): void {
  if (listenerBound) return;
  listenerBound = true;
  const auth = supabase.auth;
  if (!auth || typeof auth.onAuthStateChange !== "function") return;
  // Llamar como método: extraer onAuthStateChange pierde `this` y GoTrueClient
  // revienta con "Cannot read properties of undefined (reading '_debug')".
  auth.onAuthStateChange((_event, session) => {
    cachedSession = session;
  });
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
