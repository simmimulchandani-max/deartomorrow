"use client";

import {
  analyticsLocation, analyticsPath, analyticsReferrer, productionAnalyticsEnabled,
} from "./analyticsPrivacy";

type EventParameters = {
  creation_type?: "memory" | "capsule";
  cta_location?: "homepage_hero" | "homepage_hero_authenticated" | "homepage_group_capsule" | "homepage_bottom";
  entry_point?: "homepage_hero" | "shared_capsule" | "creation_confirmation" | "capsule_status" | "capsule_unlock" | "shared_memory" | "capsule_memory";
  auth_method?: "magic_link";
  error_category?: "auth_required" | "validation" | "upload" | "save";
  has_media?: boolean;
  has_password?: boolean;
};

type AnalyticsWindow = Window & { dataLayer?: unknown[] };
export const gaId = process.env.NEXT_PUBLIC_GA_ID;

export function analyticsEnabled() {
  return typeof window !== "undefined" && productionAnalyticsEnabled(
    process.env.NODE_ENV, process.env.NEXT_PUBLIC_VERCEL_ENV,
    process.env.NEXT_PUBLIC_GA_PRIVACY_CONFIGURED, gaId, window.location.hostname,
  );
}

let lastPageKey = "";
let lastPageContext: Record<string, string> | undefined;

const queue: (...args: unknown[]) => void = function () {
  const analyticsWindow = window as AnalyticsWindow;
  analyticsWindow.dataLayer ??= [];
  // The Google tag expects the arguments object used by its standard snippet.
  // eslint-disable-next-line prefer-rest-params -- Google tag commands use the Arguments object.
  analyticsWindow.dataLayer.push(arguments);
};

function pageContext() {
  const url = new URL(window.location.href);
  const location = analyticsLocation(url);
  // Keep the actual path only in memory to distinguish two private records.
  const key = url.pathname + "|" + location;
  if (key === lastPageKey && lastPageContext) return lastPageContext;

  const context = {
    page_location: location,
    page_title: "Until Tomorrow | " + analyticsPath(url.pathname),
    page_referrer: analyticsReferrer(lastPageContext?.page_location ?? document.referrer, url.origin),
  };
  queue("set", context);
  if (!lastPageContext) {
    queue("js", new Date());
    queue("config", gaId, {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
  }
  queue("event", "page_view", context);
  lastPageKey = key;
  lastPageContext = context;
  return context;
}

export function trackPageView() {
  try {
    if (analyticsEnabled()) pageContext();
  } catch {
    // Analytics must never affect product behavior.
  }
}

export function trackEvent(eventName: string, parameters?: EventParameters) {
  try {
    if (analyticsEnabled()) queue("event", eventName, { ...pageContext(), ...parameters });
  } catch {
    // Analytics must never affect product behavior.
  }
}
