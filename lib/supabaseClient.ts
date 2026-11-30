import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { analyticsEnabled, trackEvent } from "./analytics";
import { classifyMagicLink } from "./analyticsAuth";

let supabaseClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Missing Supabase environment variables. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to the project root .env.local file, then restart the Next.js dev server."
    );
  }

  if (!supabaseClient) {
    // Shared browser client for Supabase auth and data access.
    const callback = analyticsEnabled() ? new URLSearchParams(window.location.hash.slice(1)) : null;
    supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    const callbackType = callback?.get("type") ?? null;
    const callbackToken = callback?.get("access_token") ?? null;
    if (callbackToken && (callbackType === "signup" || callbackType === "magiclink")) {
      void trackMagicLinkReturn(supabaseClient, callbackType, callbackToken);
    }
  }

  return supabaseClient;
}

async function trackMagicLinkReturn(client: SupabaseClient, type: string, token: string) {
  try {
    const initialized = await client.auth.initialize();
    if (initialized.error) return;

    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session) return;

    const event = classifyMagicLink(type, token, session);
    const signInTime = session.user.last_sign_in_at;
    if (!event || !signInTime) return;

    // An already-consumed URL may be revisited. Keep only its sign-in time.
    const key = "analytics.last_magic_link";
    try {
      if (window.sessionStorage.getItem(key) === signInTime) return;
      window.sessionStorage.setItem(key, signInTime);
    } catch {
      // Supabase clears the fragment even when sessionStorage is unavailable.
    }
    trackEvent(event, { auth_method: "magic_link" });
  } catch {
    // Analytics must never affect product behavior.
  }
}
