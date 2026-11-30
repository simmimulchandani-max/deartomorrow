const publicPaths = new Set([
  "/", "/about", "/contact", "/create", "/create/memory", "/create/capsule",
  "/feedback", "/form", "/privacy", "/terms", "/timeline",
]);

// Campaign values are public labels. Extend these lists when planning a campaign.
const campaignValues: Record<string, readonly string[]> = {
  utm_source: ["tiktok", "instagram", "resend"],
  utm_medium: ["social", "email"],
  utm_campaign: ["nye_2026"],
  utm_content: ["hero", "footer", "memory", "capsule"],
};

export function analyticsPath(pathname: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  if (publicPaths.has(path)) return path;
  if (/^\/memory\/[^/]+$/.test(path)) return "/memory/[id]";
  if (/^\/capsule\/[^/]+$/.test(path)) return "/capsule/[id]";
  if (/^\/capsule\/[^/]+\/status$/.test(path)) return "/capsule/[id]/status";
  if (/^\/capsule\/[^/]+\/unlock$/.test(path)) return "/capsule/[id]/unlock";
  if (/^\/capsule\/[^/]+\/memory\/[^/]+$/.test(path)) return "/capsule/[id]/memory/[memoryId]";
  return "/other";
}

export function analyticsLocation(url: URL) {
  const campaign = new URLSearchParams();
  for (const [key, allowed] of Object.entries(campaignValues)) {
    const values = url.searchParams.getAll(key);
    if (values.length === 1 && allowed.includes(values[0])) campaign.set(key, values[0]);
  }
  return url.origin + analyticsPath(url.pathname) + (campaign.size ? "?" + campaign : "");
}

export function analyticsReferrer(referrer: string, origin: string) {
  try {
    const url = new URL(referrer);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return url.origin === origin ? origin + analyticsPath(url.pathname) : url.origin + "/";
  } catch {
    return "";
  }
}

export function productionAnalyticsEnabled(
  nodeEnv: string | undefined,
  vercelEnv: string | undefined,
  privacyConfigured: string | undefined,
  measurementId: string | undefined,
  hostname: string,
) {
  return nodeEnv === "production" && (!vercelEnv || vercelEnv === "production") &&
    privacyConfigured === "true" && /^G-[A-Z0-9]+$/.test(measurementId ?? "") &&
    hostname === "until-tomorrow.com";
}
