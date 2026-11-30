"use client";

import Script from "next/script";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { analyticsEnabled, gaId, trackPageView } from "@/lib/analytics";

const subscribe = () => () => {};
const serverSnapshot = () => false;

export default function Analytics() {
  const enabled = useSyncExternalStore(subscribe, analyticsEnabled, serverSnapshot);
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (enabled) trackPageView();
  }, [enabled, pathname, searchParams]);

  if (!enabled) return null;

  return (
    <Script
      src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`}
      strategy="afterInteractive"
      referrerPolicy="no-referrer"
    />
  );
}
