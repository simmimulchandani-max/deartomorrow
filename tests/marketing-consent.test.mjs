import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as constants from "../lib/marketingConsent.ts";

function load(relative, mocks, globals = {}) {
  const source = readFileSync(new URL(relative, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  runInNewContext(outputText, {
    exports, Buffer, process, AbortSignal, Date, ...globals,
    require: (name) => {
      if (!(name in mocks)) throw new Error("Unexpected dependency " + name);
      return mocks[name];
    },
  });
  return exports;
}

const crypto = await import("node:crypto");
const proof = load("../lib/marketingConsentProof.ts", {
  "server-only": {}, "node:crypto": crypto, "./marketingConsent": constants,
});
const key = "test-signup-proof-key-with-at-least-32-characters";
const now = Date.parse("2026-11-30T12:00:00Z");
const account = {
  id: "fixture-user",
  email: "test@example.test",
  created_at: new Date(now - 20_000).toISOString(),
  email_confirmed_at: new Date(now + 10_000).toISOString(),
};

test("signup proof is bound to the confirmed address and fresh signup, and expires", () => {
  const cookie = proof.signSignupConsent("Test@Example.test", key, now);
  assert.equal(proof.verifiedSignupConsent(cookie, account, key, now + 20_000).version, constants.MARKETING_CONSENT_VERSION);
  assert.equal(proof.verifiedSignupConsent(cookie, { ...account, email: "other@example.test" }, key, now + 20_000), null);
  assert.equal(proof.verifiedSignupConsent(cookie, { ...account, email_confirmed_at: undefined }, key, now + 20_000), null);
  assert.equal(proof.verifiedSignupConsent(cookie, { ...account, is_anonymous: true }, key, now + 20_000), null);
  assert.equal(proof.verifiedSignupConsent(cookie, { ...account, created_at: "2026-01-01T00:00:00Z" }, key, now + 20_000), null);
  assert.equal(proof.verifiedSignupConsent(cookie, account, key, now + 3_600_001), null);
  assert.equal(proof.verifiedSignupConsent(cookie + ".bad", account, key, now + 20_000), null);
  assert.equal(proof.verifiedSignupConsent(cookie, account, "different-secret", now + 20_000), null);
});

test("API records only verified consent, accepts withdrawal, and keeps missing intent inert", async () => {
  const writes = [];
  let signedIn = null;
  let pending = null;
  let optedIn = false;
  const route = load("../app/api/marketing-consent/route.ts", {
    "next/server": {
      NextResponse: { json(body, { status }) {
        return { body, status, cookies: { set() {} } };
      } },
    },
    "next/headers": { cookies: async () => ({ get: () => pending && { value: pending } }) },
    "@/lib/serverAuth": { getUserFromRequest: async () => signedIn },
    "@/lib/marketingConsent": constants,
    "@/lib/serverMarketingConsent": {
      readMarketingPreference: async () => ({ status: optedIn ? "opted_in" : "withdrawn" }),
      writeMarketingPreference: async (write) => { writes.push(write); optedIn = write.optedIn; },
    },
    "@/lib/marketingConsentProof": {
      ...proof, verifiedSignupConsent: (cookie, user, secret) => proof.verifiedSignupConsent(cookie, user, secret, now + 20_000),
    },
  }, { process: { env: { MARKETING_CONSENT_SIGNING_KEY: key } } });

  const post = (body, headers = {}) => route.POST(new Request("https://app.test/api/marketing-consent", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  }));
  const intent = { action: "signup-intent", email: account.email, version: constants.MARKETING_CONSENT_VERSION };
  assert.equal((await post(intent)).status, 200);
  assert.equal((await post(intent, { "Sec-Fetch-Site": "cross-site" })).status, 400);
  assert.equal((await post({ action: "complete-signup" })).status, 401);

  signedIn = { ...account, email_confirmed_at: undefined };
  assert.equal((await post({ action: "complete-signup" })).status, 403);
  signedIn = account;
  assert.equal((await post({ action: "complete-signup" })).body.recorded, false);
  assert.equal(writes.length, 0);

  pending = proof.signSignupConsent(account.email, key, now);
  assert.equal((await post({ action: "complete-signup", userId: "another-user" })).body.recorded, true);
  assert.equal(writes[0].userId, account.id);
  assert.equal(writes[0].source, "signup");
  assert.equal(writes[0].optedIn, true);

  signedIn = { ...account, new_email: "pending@example.test" };
  assert.equal((await post({ action: "set", optedIn: true, version: constants.MARKETING_CONSENT_VERSION })).status, 403);
  assert.equal((await post({ action: "set", optedIn: false, version: constants.MARKETING_CONSENT_VERSION })).body.status, "withdrawn");
  assert.equal(writes[1].source, "account");
  assert.equal(writes[1].optedIn, false);
});

test("signup persistence cannot overwrite a preference or audit a skipped write", async () => {
  const upserts = [];
  const storage = load("../lib/serverMarketingConsent.ts", {
    "server-only": {}, "./marketingConsentProof": proof,
    "./supabaseAdmin": { getSupabaseAdminClient: () => ({
      from: () => ({ upsert: async (fields, options) => { upserts.push({ fields, options }); return {}; } }),
    }) },
  });
  const values = { userId: account.id, email: account.email, version: constants.MARKETING_CONSENT_VERSION, expressedAt: account.created_at };
  await storage.writeMarketingPreference({ ...values, optedIn: true, source: "signup" });
  await storage.writeMarketingPreference({ ...values, optedIn: false, source: "account" });
  assert.equal(upserts[0].options.ignoreDuplicates, true);
  assert.equal(upserts[1].options.ignoreDuplicates, false);
  assert.equal(upserts[0].fields.email_hash, proof.marketingEmailHash(account.email));
  const migration = readFileSync(new URL("../supabase/migrations/20261130_marketing_email_consent.sql", import.meta.url), "utf8");
  assert.match(migration, /after insert or update on public\.marketing_email_preferences/i);
  assert.equal([...migration.matchAll(/\bcreate function\b[^$]+\$\$[\s\S]*?\$\$;/gi)].length, 2);
  assert.match(migration, /enable row level security/g);
  assert.doesNotMatch(migration, /grant .* to (anon|authenticated)/i);
});

test("Resend preflight fails closed for app withdrawal, provider unsubscribe and suppression", async () => {
  let first = "opted_in";
  let latest = "opted_in";
  let reads = 0;
  let unsubscribed = false;
  let subscription = "opt_in";
  let suppressionStatus = 404;
  let providerReads = 0;
  let verifiedUser = account;
  const check = load("../lib/resendMarketing.ts", {
    "server-only": {},
    "./supabaseAdmin": { getSupabaseAdminClient: () => ({
      auth: { admin: { getUserById: async () => ({ data: { user: verifiedUser } }) } },
    }) },
    "./serverMarketingConsent": { readMarketingPreference: async () => ({ status: reads++ === 0 ? first : latest }) },
    "resend": { Resend: class {
      contacts = {
        get: async () => { providerReads++; return { data: { id: "fixture", email: account.email, unsubscribed } }; },
        topics: { list: async () => ({ data: { data: [{ id: "marketing", subscription }] } }) },
      };
    } },
  }, {
    process: { env: { RESEND_MARKETING_API_KEY: "fixture-key", RESEND_MARKETING_TOPIC_ID: "marketing" } },
    fetch: async () => ({ status: suppressionStatus, json: async () => ({ name: "not_found" }) }),
  }).canSendMarketingToUser;
  const eligible = async () => { reads = 0; return check(account.id); };

  assert.equal(await eligible(), true);
  first = "withdrawn";
  const calls = providerReads;
  assert.equal(await eligible(), false);
  assert.equal(providerReads, calls);
  first = "opted_in";
  latest = "withdrawn";
  assert.equal(await eligible(), false);
  latest = "opted_in";
  unsubscribed = true;
  assert.equal(await eligible(), false);
  unsubscribed = false;
  subscription = "opt_out";
  assert.equal(await eligible(), false);
  subscription = "opt_in";
  suppressionStatus = 200;
  assert.equal(await eligible(), false);
  suppressionStatus = 429;
  assert.equal(await eligible(), false);
  suppressionStatus = 404;
  verifiedUser = { ...account, new_email: "other@example.test" };
  assert.equal(await eligible(), false);
});
