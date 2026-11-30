import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import {
  analyticsLocation, analyticsReferrer, productionAnalyticsEnabled,
} from "../lib/analyticsPrivacy.ts";
import * as analyticsPrivacy from "../lib/analyticsPrivacy.ts";
import { classifyMagicLink } from "../lib/analyticsAuth.ts";
import * as magicLink from "../lib/magicLink.ts";

const origin = "https://until-tomorrow.com";

test("private routes and unknown locations omit IDs, tokens and content", () => {
  for (const [input, expected] of [
    ["/capsule/private-token?email=person%40example.com", "/capsule/[id]"],
    ["/capsule/private-token/unlock#access_token=secret", "/capsule/[id]/unlock"],
    ["/capsule/private-token/status", "/capsule/[id]/status"],
    ["/capsule/private-token/memory/private-id", "/capsule/[id]/memory/[memoryId]"],
    ["/memory/private-id?utm_content=private-id&title=private", "/memory/[id]"],
    ["/auth/callback?code=secret", "/other"],
    ["/unexpected-private-route", "/other"],
  ]) {
    assert.equal(analyticsLocation(new URL(origin + input)), origin + expected);
  }
});

test("allowlisted campaign tags survive with no unrelated or duplicated values", () => {
  const query = "?utm_source=resend&utm_medium=email&utm_campaign=nye_2026&utm_content=hero";
  assert.equal(analyticsLocation(new URL(origin + "/" + query + "&email=a%40b.com")), origin + "/" + query);
  assert.equal(analyticsLocation(new URL(origin + "/?utm_source=tiktok&utm_source=private")), origin + "/");
  assert.equal(analyticsLocation(new URL(origin + "/create/memory")), origin + "/create/memory");
});

test("referrers retain acquisition domains without private URLs or credentials", () => {
  assert.equal(analyticsReferrer(origin + "/memory/private?token=secret", origin), origin + "/memory/[id]");
  assert.equal(analyticsReferrer("https://name:password@chatgpt.com/c/private#private", origin), "https://chatgpt.com/");
  assert.equal(analyticsReferrer("https://www.google.com/search?q=private", origin), "https://www.google.com/");
  assert.equal(analyticsReferrer("file:///private", origin), "");
  assert.equal(analyticsReferrer("", origin), "");
});

test("only a configured production site enables the tag", () => {
  const enabled = (node = "production", vercel = "production", privacy = "true", id = "G-EXAMPLE", host = "until-tomorrow.com") =>
    productionAnalyticsEnabled(node, vercel, privacy, id, host);
  assert.equal(enabled(), true);
  assert.equal(enabled("development"), false);
  assert.equal(enabled("test"), false);
  assert.equal(enabled("production", "preview"), false);
  assert.equal(enabled("production", "production", "false"), false);
  assert.equal(enabled("production", "production", "true", ""), false);
  assert.equal(enabled("production", "production", "true", "G-EXAMPLE", "localhost"), false);
});

test("only a matching, classified browser auth return counts", () => {
  const session = {
    access_token: "example-token",
    user: { confirmation_sent_at: "2026-01-01T11:00:00Z", email_confirmed_at: "2026-01-01T12:00:00Z", last_sign_in_at: "2026-01-01T12:00:00Z" },
  };
  assert.equal(classifyMagicLink("signup", "example-token", session), "signup_completed");
  assert.equal(classifyMagicLink("magiclink", "example-token", session), null);
  session.user.last_sign_in_at = "2026-01-02T12:00:00Z";
  assert.equal(classifyMagicLink("magiclink", "example-token", session), "login_completed");
  assert.equal(classifyMagicLink("recovery", "example-token", session), null);
  assert.equal(classifyMagicLink("magiclink", "other-token", session), null);
  assert.equal(classifyMagicLink(null, null, session), null);
  assert.equal(classifyMagicLink("signup", "example-token", null), null);
  delete session.user.confirmation_sent_at;
  assert.equal(classifyMagicLink("magiclink", "example-token", session), null);
});

test("GA commands send sanitized navigation once and preserve repeat actions", () => {
  const source = readFileSync(new URL("../lib/analytics.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const window = {
    location: new URL(origin + "/?utm_source=instagram&utm_medium=social&utm_campaign=nye_2026#private"),
  };
  const exports = {};
  runInNewContext(outputText, {
    exports, URL, window,
    document: { referrer: "https://www.instagram.com/private-referrer?private" },
    process: { env: { NODE_ENV: "production", NEXT_PUBLIC_GA_ID: "G-TEST", NEXT_PUBLIC_GA_PRIVACY_CONFIGURED: "true" } },
    require: () => analyticsPrivacy,
  });

  exports.trackPageView();
  exports.trackPageView();
  window.location = new URL(origin + "/capsule/private-token?key=private");
  exports.trackEvent("capsule_viewed", { entry_point: "shared_capsule" });
  exports.trackPageView();
  exports.trackEvent("capsule_share_clicked");
  exports.trackEvent("capsule_share_clicked");
  window.location = new URL(origin + "/capsule/another-private-token");
  exports.trackPageView();

  const commands = Array.from(window.dataLayer, (args) => Array.from(args));
  assert.equal(commands.filter(([command]) => command === "config").length, 1);
  assert.equal(commands.find(([command]) => command === "config")[2].send_page_view, false);
  const events = commands.filter(([command]) => command === "event");
  assert.deepEqual(events.map(([, name]) => name), [
    "page_view", "page_view", "capsule_viewed", "capsule_share_clicked", "capsule_share_clicked", "page_view",
  ]);
  assert.equal(events[0][2].page_location, origin + "/?utm_source=instagram&utm_medium=social&utm_campaign=nye_2026");
  assert.equal(events[0][2].page_referrer, "https://www.instagram.com/");
  assert.equal(events[2][2].page_location, origin + "/capsule/[id]");
  assert.doesNotMatch(JSON.stringify(commands), /private/);
});

test("only a successful magic-link initialization emits one completion across a same-tab reload", async () => {
  const source = readFileSync(new URL("../lib/supabaseClient.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const sessions = new Map();
  const events = [];
  const user = {
    confirmation_sent_at: "2026-01-01T11:00:00Z",
    email_confirmed_at: "2026-01-01T12:00:00Z",
    last_sign_in_at: "2026-01-02T12:00:00Z",
  };

  async function load(hash, { failed = false } = {}) {
    const exports = {};
    runInNewContext(outputText, {
      exports, URLSearchParams,
      process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://test.invalid", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test" } },
      window: {
        location: { hash, search: "" },
        sessionStorage: { getItem: sessions.get.bind(sessions), setItem: sessions.set.bind(sessions) },
      },
      require(name) {
        if (name === "./magicLink") return magicLink;
        if (name === "./analyticsAuth") return { classifyMagicLink };
        if (name === "./analytics") return { analyticsEnabled: () => true, trackEvent: (event) => events.push(event) };
        return {
          createClient: () => ({
            auth: {
              initialize: async () => ({ error: failed ? new Error("Invalid return") : null }),
              getSession: async () => ({ data: { session: { access_token: "example-token", user } }, error: null }),
            },
          }),
        };
      },
    });
    exports.getSupabaseClient();
    exports.getSupabaseClient();
    await new Promise(setImmediate);
  }

  const login = "#type=magiclink&access_token=example-token";
  await load("");
  await load(login, { failed: true });
  assert.deepEqual(events, []);
  await load(login);
  await load(login);
  assert.deepEqual(events, ["login_completed"]);
  user.last_sign_in_at = "2026-01-03T12:00:00Z";
  await load(login);
  assert.deepEqual(events, ["login_completed", "login_completed"]);
});

test("magic-link return accepts only existing creation paths and maps errors to safe categories", () => {
  for (const path of ["/create/memory", "/create/capsule"]) {
    const query = new URLSearchParams({ auth_return: "1", next: path });
    const result = magicLink.readMagicLinkReturn(query.toString(), "#type=signup&access_token=test");
    assert.equal(result.destination, path);
    assert.equal(result.error, null);
  }
  for (const next of ["https://other.test", "//other.test", "/create/memory?private=1", "/timeline"]) {
    const query = new URLSearchParams({ auth_return: "1", next });
    assert.equal(magicLink.readMagicLinkReturn(query.toString(), "").destination, null);
  }
  assert.equal(magicLink.readMagicLinkReturn("?next=/create/memory", ""), null);
  assert.equal(magicLink.readMagicLinkReturn("?auth_return=1", "#error_code=otp_expired").error, "expired");
  assert.equal(magicLink.readMagicLinkReturn("?auth_return=1&auth_error=invalid", "#error_description=private").error, "invalid");
  assert.equal(magicLink.isEmailRateLimit({ status: 429 }), true);
  assert.equal(magicLink.isEmailRateLimit({ code: "over_email_send_rate_limit" }), true);
  assert.equal(magicLink.isEmailRateLimit({ code: "validation_failed" }), false);
});
