import "server-only";

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { MARKETING_CONSENT_VERSION } from "./marketingConsent";

export const SIGNUP_CONSENT_TTL_SECONDS = 3600;
const TTL_MS = SIGNUP_CONSENT_TTL_SECONDS * 1000;
const CLOCK_TOLERANCE_MS = 30_000;

export function marketingEmailHash(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

function signature(value: string, secret: string) {
  return createHmac("sha256", secret).update(value).digest();
}

export function signSignupConsent(email: string, secret: string, now = Date.now()) {
  const emailProof = signature("email:" + marketingEmailHash(email), secret).toString("base64url");
  const value = JSON.stringify({ emailProof, time: now, version: MARKETING_CONSENT_VERSION });
  const payload = Buffer.from(value).toString("base64url");
  return payload + "." + signature("intent:" + payload, secret).toString("base64url");
}

export function verifiedSignupConsent(
  cookie: string,
  user: { email?: string; created_at: string; email_confirmed_at?: string; is_anonymous?: boolean },
  secret: string,
  now = Date.now(),
) {
  if (!user.email || user.is_anonymous || cookie.length > 512) return null;
  const [payload, proof, extra] = cookie.split(".");
  if (!payload || !proof || extra !== undefined) return null;
  const expected = signature("intent:" + payload, secret);
  const actual = Buffer.from(proof, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const { emailProof, time, version } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (
      emailProof !== signature("email:" + marketingEmailHash(user.email), secret).toString("base64url") ||
      version !== MARKETING_CONSENT_VERSION ||
      !Number.isSafeInteger(time) || time > now || now - time > TTL_MS
    ) return null;

    const created = Date.parse(user.created_at);
    const confirmed = Date.parse(user.email_confirmed_at ?? "");
    // Only a fresh registration confirmed around or after this explicit choice qualifies.
    if (!(created >= time - TTL_MS && created <= confirmed &&
      confirmed >= time - CLOCK_TOLERANCE_MS && confirmed <= now + CLOCK_TOLERANCE_MS)) return null;

    return { version, expressedAt: new Date(time).toISOString() };
  } catch {
    return null;
  }
}
