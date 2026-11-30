export type CreationType = "memory" | "capsule";
export type CreationDestination = "/create/memory" | "/create/capsule";
export type MagicLinkError = "expired" | "invalid";

export const MAGIC_LINK_COOLDOWN_MS = 60_000;

export function creationDestination(type: CreationType): CreationDestination {
  return type === "capsule" ? "/create/capsule" : "/create/memory";
}

export function allowedCreationDestination(value: string | null): CreationDestination | null {
  return value === "/create/memory" || value === "/create/capsule" ? value : null;
}

export function magicLinkError(code: string | null): MagicLinkError {
  return code === "otp_expired" || code === "expired" ? "expired" : "invalid";
}

export function isEmailRateLimit(error: unknown) {
  if (!error || typeof error !== "object") return false;
  return ("status" in error && error.status === 429) ||
    ("code" in error && (error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit"));
}

export function readMagicLinkReturn(search: string, hash: string) {
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  const fromCallback = query.get("auth_return") === "1";
  const callbackError = fromCallback ? query.get("auth_error") : null;
  const errorCode = callbackError ?? fragment.get("error_code");
  const failed = Boolean(errorCode || fragment.has("error") || fragment.has("error_description"));
  const type = fragment.get("type");
  const token = fragment.get("access_token");

  if (!fromCallback && !failed && type !== "signup" && type !== "magiclink" && type !== "email") return null;

  return {
    destination: fromCallback ? allowedCreationDestination(query.get("next")) : null,
    error: failed ? magicLinkError(errorCode) : null,
    token,
    type,
  };
}
