# Marketing email consent

Consent wording version: `2026-11-30.v1`

> I'd like to receive occasional memory inspiration, seasonal reminders, and product updates from Until Tomorrow. Unsubscribe anytime.

## Production migration record

The project owner reported applying [20261130_marketing_email_consent.sql](../supabase/migrations/20261130_marketing_email_consent.sql) manually in the production Supabase SQL Editor on November 30, 2026. Post-migration checks showed both tables empty, RLS enabled, no direct access for `anon` or `authenticated`, the reviewed service-role grants, both account-deletion cascades, and both audit triggers enabled. The owner approved the account-deletion cascade.

The CLI migration ledger was left untouched. Keep this file as the schema record, and exclude it from any live replay until the ledger and schema are reconciled together. Audit the existing duplicate versions `20260506` and `20260621` separately. Use the production schema as evidence before repairing history or establishing a baseline.

## Consent-only rollout and verification

1. Production requires a dedicated server-only `MARKETING_CONSENT_SIGNING_KEY` with at least 32 characters of cryptographic randomness. The owner confirmed the key is configured. Key rotation invalidates pending signup intents for up to one hour. Unavailable consent storage does not block sign-in or registration.
2. Test an unchecked signup, a checked signup verified in the same browser, a link opened in another browser, and an account opt-in and withdrawal. Signup proof is an expiring, signed, HTTP-only cookie bound to the submitted email. A recipient who opens a link in another browser can opt in from the account menu. An account preference takes precedence over pending signup consent.
3. Verify the approved copy on the existing Privacy Policy page. Keep prior versions of consent wording available to interpret historical records.

The app records user ID, status, source, wording version, time the preference was expressed, and database recording time. It stores a normalized email digest to prevent opt-in transferring to a different address. These records are personal data. Preserve audit access restrictions. Deleting the account cascades to both consent tables.

## Resend preparation

- Keep the marketing sender, key, and Topic separate from Auth SMTP and the transactional application key. Verify the marketing sender domain and its SPF, DKIM, and DMARC configuration. Set `RESEND_MARKETING_API_KEY` and `RESEND_MARKETING_TOPIC_ID` only when enabling a reviewed integration. Give the key only the provider permissions needed to read Contacts, Topics, and Suppressions, using a dedicated marketing account or team if narrower permissions are unavailable.
- Create a dedicated marketing Topic with default **Opt-out**. Configure a visible unsubscribe link in every future message, provide the required sender identity and mailing address, and honor both global Contact and Topic unsubscribes. Use marketing preferences for marketing withdrawals. An account-wide Resend suppression can also affect transactional mail. [Resend Topics](https://resend.com/blog/unsubscribe-topics) · [Resend suppressions](https://resend.com/changelog/suppression-list-support) · [Resend acceptable use](https://resend.com/legal/acceptable-use)
- [The server preflight](../lib/resendMarketing.ts) requires an exact verified address and current app opt-in, a subscribed Contact, a Topic opt-in, and no provider suppression. Missing records, errors, and unavailable settings exclude the recipient. It neither creates Contacts nor sends email. There is no campaign sender, scheduled broadcast, or contact-sync job in this change.
- Before any campaign, wire up and test a dispatch path that checks current consent and suppression immediately before each delivery and reconciles provider opt-outs. Exclude users who withdraw even if they were in an earlier segment. Do not send from an exported list, an already scheduled broadcast, or an automation that bypasses the live check. Preserve provider unsubscribes when importing or reconciling consent. A preflight cannot recall a message already accepted by the provider. If using Resend Broadcasts later, a reviewed, enforced synchronization and dispatch process is required before sending against a segment.

## Approved Privacy Policy wording

### Optional marketing emails

If you opt in, Until Tomorrow may email you occasional memory inspiration, seasonal reminders, and product updates. You can use Until Tomorrow without subscribing. We use your account email to deliver these messages and keep a record of your choice, including when and where it was made and which consent wording you saw.

You can withdraw your consent at any time in your account menu or through the unsubscribe link in a marketing email. We use an email delivery provider, Resend, to deliver marketing messages and manage delivery and unsubscribe preferences. We use suppression information to avoid sending marketing messages to addresses that have unsubscribed or cannot receive email. Your marketing preference is separate from service messages such as sign-in links, capsule unlock notifications, and gift notifications.
