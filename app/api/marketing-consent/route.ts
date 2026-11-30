import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getUserFromRequest } from "@/lib/serverAuth";
import { MARKETING_CONSENT_PATH, MARKETING_CONSENT_VERSION } from "@/lib/marketingConsent";
import { readMarketingPreference, writeMarketingPreference } from "@/lib/serverMarketingConsent";
import { SIGNUP_CONSENT_TTL_SECONDS, signSignupConsent, verifiedSignupConsent } from "@/lib/marketingConsentProof";

const COOKIE = "until_tomorrow_marketing_intent";
const cookieOptions = {
  path: MARKETING_CONSENT_PATH,
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
} as const;

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const unavailable = () => json({ error: "Email preferences are unavailable. Please try again." }, 503);

export async function GET(request: Request) {
  try {
    const user = await getUserFromRequest(request);
    if (!user || user.is_anonymous) return json({ error: "Please sign in." }, 401);
    return json(await readMarketingPreference(user.id, user.email_confirmed_at && !user.new_email ? user.email : undefined));
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json") ||
      request.headers.get("sec-fetch-site") === "cross-site") {
    return json({ error: "Invalid request." }, 400);
  }

  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "clear-intent") {
      const response = json({});
      response.cookies.set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
      return response;
    }

    if (body?.action === "signup-intent") {
      const secret = process.env.MARKETING_CONSENT_SIGNING_KEY;
      const email = typeof body.email === "string" ? body.email.trim() : "";
      if (!secret || secret.length < 32) return unavailable();
      if (body.version !== MARKETING_CONSENT_VERSION) return json({ error: "Reload to see the current wording." }, 409);
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
        return json({ error: "Invalid email address." }, 400);
      }
      const response = json({});
      response.cookies.set(COOKIE, signSignupConsent(email, secret), {
        ...cookieOptions, maxAge: SIGNUP_CONSENT_TTL_SECONDS,
      });
      return response;
    }

    if (body?.action !== "complete-signup" && (body?.action !== "set" || typeof body.optedIn !== "boolean")) {
      return json({ error: "Invalid preference." }, 400);
    }

    const user = await getUserFromRequest(request);
    if (!user || user.is_anonymous) return json({ error: "Please sign in." }, 401);
    if ((body.action === "complete-signup" || body.optedIn) &&
        (!user.email || !user.email_confirmed_at || user.new_email)) {
      return json({ error: "Verify your current email address first." }, 403);
    }

    if (body.action === "complete-signup") {
      const cookie = (await cookies()).get(COOKIE)?.value;
      const secret = process.env.MARKETING_CONSENT_SIGNING_KEY;
      const intent = cookie && secret && verifiedSignupConsent(cookie, user, secret);
      if (intent && user.email) {
        await writeMarketingPreference({ userId: user.id, email: user.email, optedIn: true, source: "signup", ...intent });
      }
      const response = json({ recorded: Boolean(intent) });
      if (cookie) response.cookies.set(COOKIE, "", { ...cookieOptions, maxAge: 0 });
      return response;
    }

    if (body.version !== MARKETING_CONSENT_VERSION) return json({ error: "Reload to see the current wording." }, 409);
    await writeMarketingPreference({
      userId: user.id, email: user.email ?? "", optedIn: body.optedIn, source: "account",
      version: MARKETING_CONSENT_VERSION, expressedAt: new Date().toISOString(),
    });
    return json(await readMarketingPreference(user.id, user.email));
  } catch {
    return unavailable();
  }
}
