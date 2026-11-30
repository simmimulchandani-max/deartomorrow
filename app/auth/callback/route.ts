import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  allowedCreationDestination,
  magicLinkError,
  type MagicLinkError,
} from "@/lib/magicLink";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const destination = allowedCreationDestination(searchParams.get("next"));

  function continueOnHome(error?: MagicLinkError) {
    const query = new URLSearchParams({ auth_return: "1" });
    if (destination) query.set("next", destination);
    if (error) query.set("auth_error", error);

    // The browser inherits the implicit session fragment across this redirect.
    return redirectTo("/?" + query);
  }

  if (searchParams.has("error") || searchParams.has("error_code") || searchParams.has("error_description")) {
    return continueOnHome(magicLinkError(searchParams.get("error_code")));
  }

  if (!code) return continueOnHome();

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } },
  );

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return continueOnHome(magicLinkError(error.code ?? null));

  return redirectTo(destination ?? "/timeline");
}

function redirectTo(path: string) {
  // A relative Location keeps the browser on the same origin and storage scope.
  return new NextResponse(null, {
    status: 307,
    headers: { Location: path, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
