"use client";

import { useEffect, useState } from "react";
import { MARKETING_CONSENT_PATH, MARKETING_CONSENT_VERSION, MARKETING_CONSENT_WORDING } from "@/lib/marketingConsent";
import { getSupabaseClient } from "@/lib/supabaseClient";

type Preference = "unset" | "opted_in" | "withdrawn";

async function preferenceRequest(userId: string, optedIn?: boolean) {
  const { data: { session } } = await getSupabaseClient().auth.getSession();
  if (session?.user.id !== userId) throw new Error("Invalid session.");

  const response = await fetch(MARKETING_CONSENT_PATH, {
    method: optedIn === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: optedIn === undefined ? undefined : JSON.stringify({
      action: "set", optedIn, version: MARKETING_CONSENT_VERSION,
    }),
  });
  if (!response.ok) throw new Error("Could not update preference.");
  const { status } = await response.json();
  if (status !== "unset" && status !== "opted_in" && status !== "withdrawn") throw new Error("Invalid preference.");
  return status as Preference;
}

export default function MarketingEmailPreference({ userId }: { userId: string }) {
  const [status, setStatus] = useState<Preference | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    void preferenceRequest(userId).then(
      (next) => { if (active) setStatus(next); },
      () => { if (active) setMessage("Email preferences are unavailable. Reopen the menu to try again."); },
    );
    return () => { active = false; };
  }, [userId]);

  async function save(optedIn: boolean) {
    setBusy(true);
    setMessage("");
    try {
      setStatus(await preferenceRequest(userId, optedIn));
      setMessage(optedIn ? "Marketing preference saved." : "Marketing emails turned off.");
    } catch {
      setMessage("Could not save your email preference. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Marketing email preferences" className="mx-3 my-2 space-y-2 border-t border-[#eadfce] px-2 pt-3">
      <p className="text-sm font-semibold">Marketing emails</p>
      {status === null ? (
        message ? null : <p role="status" className="text-xs">Loading email preference…</p>
      ) : (
        <>
          <p className="text-xs leading-5 text-[#6f625d]">
            {status === "opted_in" ? "You opted in to occasional marketing emails." : MARKETING_CONSENT_WORDING}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(status !== "opted_in")}
            className="min-h-11 text-left text-sm font-semibold underline underline-offset-2 disabled:opacity-65"
          >
            {busy ? "Saving…" : status === "opted_in" ? "Unsubscribe from marketing" : "Opt in to marketing emails"}
          </button>
        </>
      )}
      {message ? <p role="status" className="text-xs leading-5">{message}</p> : null}
    </section>
  );
}
