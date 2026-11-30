import "server-only";

import { getSupabaseAdminClient } from "./supabaseAdmin";
import { marketingEmailHash } from "./marketingConsentProof";

export async function readMarketingPreference(userId: string, email?: string) {
  const { data, error } = await getSupabaseAdminClient()
    .from("marketing_email_preferences")
    .select("opted_in, email_hash")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return { status: "unset" } as const;
  if (!data.opted_in) return { status: "withdrawn" } as const;
  return { status: email && data.email_hash === marketingEmailHash(email) ? "opted_in" : "unset" } as const;
}

export async function writeMarketingPreference({
  userId, email, optedIn, source, version, expressedAt,
}: {
  userId: string;
  email: string;
  optedIn: boolean;
  source: "signup" | "account";
  version: string;
  expressedAt: string;
}) {
  const { error } = await getSupabaseAdminClient().from("marketing_email_preferences").upsert({
    user_id: userId,
    email_hash: marketingEmailHash(email),
    opted_in: optedIn,
    source,
    wording_version: version,
    expressed_at: expressedAt,
  }, { onConflict: "user_id", ignoreDuplicates: source === "signup" });

  if (error) throw error;
}
