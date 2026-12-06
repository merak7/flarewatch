# Private dashboard and personal notifications

Open `/private` with a verified Google account on the allowlist. Members can view the
authenticated dashboard. Operators also keep the existing monitoring and maintenance controls.
`/private/settings` applies to the signed-in account and uses its verified address for Email.

Select **Monitor down**, **Monitor recovered**, or both, enable the desired channels, and save.
The worker queues alerts from incident transitions after the monitor's configured failure
threshold. It respects active maintenance and configured notification exclusions. Recovery uses
the existing incident closure rules. Personal alerts have their own queue, separate from
operator alerts and public subscriptions. They contain monitor names and status. Several
transitions from a single run can appear in one message.

## Configuration for a future release

Use the existing protected secret management workflow. Local development can use the two
Workers' local configuration with separate test credentials.

| Setting                          | Worker      | Purpose                                                              |
| -------------------------------- | ----------- | -------------------------------------------------------------------- |
| `FLAREWATCH_AUTH_SECRET`         | Status page | Random secret (at least 32 bytes) for the short-lived sign-in cookie |
| `FLAREWATCH_OIDC_SECRETS`        | Status page | JSON object with the Google OAuth client secret under `google`       |
| `FLAREWATCH_ADMIN_EMAILS`        | Both        | JSON array of exact Google addresses with the operator role          |
| `FLAREWATCH_ALLOWED_EMAILS`      | Both        | JSON array of exact Google addresses with the member role            |
| `FLAREWATCH_PERSONAL_EMAIL_FROM` | Monitoring  | Sender on a Cloudflare Email Service domain                          |
| `RESEND_API_KEY`                 | Monitoring  | Optional Resend key for deployments without the native binding       |
| `FLAREWATCH_TELEGRAM_BOT_TOKEN`  | Monitoring  | Existing token for `@AlliothUptime_bot`                              |

The monitoring Worker uses the `PERSONAL_EMAIL` binding for Cloudflare Email Sending.
Set `FLAREWATCH_PERSONAL_EMAIL_FROM` to an address on a domain onboarded to Email Service.
On Workers Free, verify each receiving address in Cloudflare's Destination Addresses. The
verified Google sign-in address must match that destination. Workers Paid supports sending
to other addresses, subject to the FlareWatch allowlist. A deployment without the binding
can still use a Resend key and a Resend-verified sender. A configured Cloudflare binding
never falls back on a failed send, because a second provider could duplicate the message.

Register the exact HTTPS status-page URL ending in `/auth/callback` as a Google redirect URI
for the client in `packages/config/src/access.ts`. Prefer identities whose email Google is
authoritative for, such as Gmail accounts and managed Google Workspace accounts. If a Workspace
address is reassigned, remove it from both allowlists and review its retained notification
settings before granting access to its new owner. Keep both Workers' allowlists in sync and
use `[]` to clear a role completely. An existing Email opt-in from the feature branch is
imported into SQLite the first time its owner opens settings.

To connect Telegram, open the bot in a private chat and tap **Start**. Enter your numeric
Telegram user ID in settings. Telegram Desktop's **Settings → Advanced → Export Telegram
data** can export account information as JSON, where the personal information section has
`user_id`. Paste the code received from the bot into the same signed-in account. Enable
Telegram notifications and save. **Send Email test** and **Send Telegram test** check the
configured destination independently of event subscriptions.

## Security review

- OAuth uses server-side discovery and token exchange over TLS with PKCE, state, nonce,
  issuer, audience and expiry validation. The private routes accept only a verified Google
  email with a current allowlist role. Password sessions continue to support existing admin
  entry points. Private pages and OAuth responses send `no-store` and `no-referrer`.
- The settings server function checks the session and requires an exact same-origin header
  for mutations. It derives the account from the session. The internal service binding
  carries typed commands to the monitoring worker, which checks its own allowlist before
  processing commands and again before queued delivery. Keep that worker off public routes.
- Telegram verifies the bot username before issuing a code. Only positive private chat IDs are
  accepted. An eight-digit code is delivered through Telegram, is stored as a keyed digest, and expires after ten minutes.
  The code is scoped to the signed-in account, accepts at most five confirmation attempts,
  and is consumed atomically. One current account may
  link a given chat. Connecting, testing and disconnecting never call a webhook management
  endpoint or poll for bot updates.
- The Durable Object bounds test and linking frequency, queue size, batch size and retries.
  Sensitive provider errors are reduced to fixed messages. Access tokens, chat IDs and linking
  codes are omitted from server logs, and the chat ID is kept out of settings responses.
- OAuth state and settings operations were exercised locally with a fake OIDC provider.
  Delivery behavior was exercised against mocked Resend and Telegram APIs. Test live delivery
  in a protected environment before a release. The Email test confirms provider acceptance.
  Telegram can deliver a duplicate if the provider accepted a request whose response was
  lost. Resend retries carry a stable idempotency key. A queued send already in flight can
  finish after a user disables notifications.
