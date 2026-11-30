import "server-only";

import { Resend } from "resend";
import { getSupabaseAdminClient } from "./supabaseAdmin";
import { readMarketingPreference } from "./serverMarketingConsent";

/**
 * Preflight for a future marketing dispatcher. Keep it server-side and call it
 * again at dispatch time. It does not enqueue, export, subscribe, or send.
 */
export async function canSendMarketingToUser(userId: string): Promise<boolean> {
  const key = process.env.RESEND_MARKETING_API_KEY;
  const topicId = process.env.RESEND_MARKETING_TOPIC_ID;
  if (!key || !topicId) return false;

  try {
    const admin = getSupabaseAdminClient();
    const { data: { user }, error } = await admin.auth.admin.getUserById(userId);
    if (error || !user?.email || !user.email_confirmed_at || user.new_email ||
        user.is_anonymous || user.banned_until && Date.parse(user.banned_until) > Date.now()) return false;

    const email = user.email.trim().toLowerCase();
    if ((await readMarketingPreference(userId, email)).status !== "opted_in") return false;

    const resend = new Resend(key);
    const { data: contact, error: contactError } = await resend.contacts.get({ email });
    if (contactError || !contact?.id || contact.unsubscribed !== false ||
        contact.email.trim().toLowerCase() !== email) return false;

    const { data: topics, error: topicsError } = await resend.contacts.topics.list({ id: contact.id });
    if (topicsError || !topics?.data.some((topic) => topic.id === topicId && topic.subscription === "opt_in")) {
      return false;
    }

    // The pinned SDK has no Suppressions client yet. Only a documented
    // not-found response means there is no suppression for this address.
    const suppression = await fetch("https://api.resend.com/suppressions/" + encodeURIComponent(email), {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (suppression.status !== 404 || (await suppression.json()).name !== "not_found") return false;

    const latest = await admin.auth.admin.getUserById(userId);
    if (latest.error || latest.data.user?.email?.trim().toLowerCase() !== email ||
        !latest.data.user.email_confirmed_at || latest.data.user.new_email) return false;
    return (await readMarketingPreference(userId, email)).status === "opted_in";
  } catch {
    return false;
  }
}
