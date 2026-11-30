import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { analyticsEnabled, trackEvent } from "./analytics";
import { classifyMagicLink } from "./analyticsAuth";
import {
  magicLinkError,
  readMagicLinkReturn,
  type CreationDestination,
  type MagicLinkError,
} from "./magicLink";

type MagicLinkResult = {
  destination: CreationDestination | null;
  error: MagicLinkError | null;
  signup?: boolean;
};

let supabaseClient: SupabaseClient | null = null;
let magicLinkResult: Promise<MagicLinkResult> | null = null;

export function getSupabaseClient(): SupabaseClient {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      "Missing Supabase environment variables. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to the project root .env.local file, then restart the Next.js dev server."
    );
  }

  if (!supabaseClient) {
    // Capture the return before Supabase consumes and clears the fragment.
    const callback = typeof window !== "undefined"
      ? readMagicLinkReturn(window.location.search, window.location.hash)
      : null;
    supabaseClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    if (callback) magicLinkResult = resolveMagicLink(supabaseClient, callback);
  }

  return supabaseClient;
}

export function getMagicLinkResult() {
  return magicLinkResult;
}

export function clearMagicLinkResult() {
  magicLinkResult = null;
}

async function resolveMagicLink(
  client: SupabaseClient,
  { token, type, destination, error }: NonNullable<ReturnType<typeof readMagicLinkReturn>>,
): Promise<MagicLinkResult> {
  if (error || !token || (type !== "signup" && type !== "magiclink" && type !== "email")) {
    return { destination, error: error ?? "invalid" };
  }

  try {
    const initialized = await client.auth.initialize();
    if (initialized.error) {
      return { destination, error: magicLinkError(initialized.error.code ?? null) };
    }

    const { data: { session }, error } = await client.auth.getSession();
    if (error || !session || session.access_token !== token) {
      return { destination, error: "invalid" };
    }

    trackMagicLinkCompletion(type, token, session);
    return { destination, error: null, signup: type === "signup" || type === "email" };
  } catch {
    return { destination, error: "invalid" };
  }
}

function trackMagicLinkCompletion(type: string, token: string, session: Session) {
  if (!analyticsEnabled()) return;
  const event = classifyMagicLink(type, token, session);
  const signInTime = session.user.last_sign_in_at;
  if (!event || !signInTime) return;

  // Keep only the sign-in time as a same-tab replay guard.
  const key = "analytics.last_magic_link";
  try {
    if (window.sessionStorage.getItem(key) === signInTime) return;
    window.sessionStorage.setItem(key, signInTime);
  } catch {
    // Supabase clears the fragment even when sessionStorage is unavailable.
  }
  trackEvent(event, { auth_method: "magic_link" });
}
