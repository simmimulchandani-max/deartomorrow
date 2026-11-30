type AuthUser = {
  email_confirmed_at?: string;
  confirmation_sent_at?: string;
  last_sign_in_at?: string;
};

export function classifyMagicLink(
  type: string | null,
  callbackToken: string | null,
  session: { access_token: string; user: AuthUser } | null,
) {
  if (!callbackToken || !session || session.access_token !== callbackToken) return null;
  const confirmed = Date.parse(session.user.email_confirmed_at ?? "");
  const signedIn = Date.parse(session.user.last_sign_in_at ?? "");
  if (!Number.isFinite(confirmed) || !Number.isFinite(signedIn)) return null;
  if (type === "signup") return "signup_completed";
  // Autoconfirm also sends a magic link for a brand-new account. Require
  // evidence of prior email confirmation to classify an existing account.
  const confirmationSent = Date.parse(session.user.confirmation_sent_at ?? "");
  if (type === "magiclink" && confirmationSent <= confirmed && confirmed < signedIn) {
    return "login_completed";
  }
  return null;
}
