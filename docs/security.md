# Security

This page lists what the code checks, with the file that checks it. To report a problem, follow the policy in `SECURITY.md` at the root of the repo.

## Webhooks

[`src/webhook.ts`](../src/webhook.ts) and [`src/signature.ts`](../src/signature.ts) receive what Sent posts.

- The body is read as bytes, with a limit of 100,000 bytes enforced while streaming, and the signature is checked over those bytes before anything is parsed. The signed content is `id.timestamp.rawbody`, the key is the base64 decoded part of the `whsec_` secret, and the comparison is constant time.
- A timestamp more than 300 seconds from the clock fails, so a captured request cannot be replayed later.
- Every failure gets the same `401 Invalid signature`: a missing header, a malformed timestamp, an old timestamp, a wrong secret. A caller learns nothing about which check failed.
- More than one secret can be configured, so a secret can be rotated without dropping deliveries. With none configured the endpoint answers `503` and applies nothing.
- The event id (`webhook-id`) is claimed once, in the same transaction as the writes the event causes. A redelivery is answered `200` and applies nothing, and a failed write releases the claim so Sent's retry is applied. Only a failure to store answers `500`.
- A version 1 webhook (`x-webhook-id`, `x-webhook-timestamp`, `x-webhook-signature`) names its event in `x-webhook-event-id`, which the signature does not cover, so a copy of a captured request could carry another one and be applied twice if that header were the key. The header is not used: a version 1 event is claimed under a hash of its signed body, so a redelivery is a duplicate whatever its headers say, and a forged header cannot make a new event.
- The account id of an event is compared with the account behind the API key (read once from `GET /v3/me`, or `SENT_PROFILE_ID`). An event of another account is answered `200`, kept in a short list of 200 entries and not applied.
- A body that is not JSON, or not an event this app uses, is answered `200` and ignored, because an error status makes Sent retry.

See [how to verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md) for a runnable example of each outcome.

## Input

- [`src/parse.ts`](../src/parse.ts) reads a definition from untrusted JSON. It checks the type and the length of every field, caps the number of actions, cards and variables, and builds a new object, so a field the caller adds does not travel on.
- [`src/validate.ts`](../src/validate.ts) checks the content against the Sent limits before a template leaves the process.
- `POST /api/sends` accepts at most 20 variable values of 500 characters, and `sender.send` refuses a value with a line break, a tab or more than four spaces in a row, the values Sent refuses with `VALIDATION_008`.
- Phone numbers go through `normalizePhone` and become E.164 or are refused. Route parameters must match `[0-9A-Za-z-]{1,64}`.
- A request body is limited to 100,000 bytes and must be a JSON object.

## The console API

[`server/api.ts`](../server/api.ts) answers every route.

- A request that changes state must come from this site: when the browser sends an `Origin`, its host must be the host of the app, or the request gets `403 bad_origin`.
- State changing routes accept only `application/json` and answer `415` otherwise. A form post from another site cannot send that content type without a preflight.
- Every route except config, login, logout and the session check needs a valid session, and the answer without one is `401`.
- Rate limits count per client address: 10 login attempts in 10 minutes (a good login resets the count), 20 sends a minute, 300 reads a minute and 60 other writes a minute. A limited request answers `429` with `Retry-After`.
- The client address is read from `X-Forwarded-For` only when `TRUST_PROXY` names how many proxies append to it, and entries further left, which the client controls, are never used. `TRUST_PROXY` is a whole number of 1 or more, and on Vercel it is 1 unless it is set. With no count every visitor shares one address, so eleven wrong passphrases from anyone lock the sign in for ten minutes.
- Errors from Sent are mapped to a short message and a code. The detail of an unexpected error stays in the server log and the caller gets a generic `500`.

## Sessions and the passphrase

[`server/sessions.ts`](../server/sessions.ts) and [`server/passwords.ts`](../server/passwords.ts).

- The passphrase is hashed once at startup with scrypt and a random salt. A login hashes the attempt the same way and compares in constant time.
- The session cookie is `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` over https, valid for 12 hours, and holds an expiry and an HMAC-SHA256 signature made with `SESSION_SECRET` and a domain label. It names nobody and carries nothing else.
- The secret and the passphrase must be at least 32 and 10 characters, and the example values of `.env.example` are refused at startup.

## Pages

- [`proxy.ts`](../proxy.ts) sets a Content Security Policy with a new nonce for each request: scripts run only with the nonce (`strict-dynamic`), nothing loads from another site, objects and framing are refused, and forms post only to this site.
- [`next.config.ts`](../next.config.ts) adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, a strict referrer policy and a permissions policy that turns off the camera, the microphone and location, and removes the `X-Powered-By` header.
- A contact's text, such as a reply or a chip tap, is rendered as text by React and never as markup. No component sets inner HTML.

## Secrets and logs

- The Sent key, the webhook secret, the session secret and the passphrase are read from the environment only. The key is never sent to the browser: `GET /api/config` returns the brand, whether sandbox is on, whether a stand in is used, the webhook address and whether a secret is set.
- The logs hold startup notices and the message of unexpected errors. They hold no key, no secret, no signature and no webhook body.
- No literal webhook secret appears in the tree. The tests and the examples build theirs at run time.
- The signing secret that `npm run setup:webhook` prints is shown once. Save it with `--write-env` or in the host settings.

## Data

The stores keep templates, sends with their request bytes, messages, replies, opt outs and the ids of webhook events, which are pruned after 30 days. A phone number is personal data: use a database you control and set `DATABASE_URL` for a shared deployment.

Related: [architecture](architecture.md), [going live](going-live.md), [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md), [FAQ](faq.md)
