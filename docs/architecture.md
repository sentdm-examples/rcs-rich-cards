# Architecture

The repo is a typed library in `src/`, a Next.js console in `app/`, `components/` and `lib/client/`, a server layer in `server/` and an offline mock of Sent in `scripts/mock-sent.ts`. The library has no dependency on the console. The console depends on the library and on `server/`, and `server/` is the only place that knows about HTTP sessions, databases and environment variables.

![Flow of a card from the definition to Sent and back through the webhook](flow.svg)

## One definition, two channels

A `Card` or a `Carousel` is composed once into a Sent template and a send. The template holds the readable SMS text in `body.multiChannel`, the RCS text in `body.rcs`, the header, the footer and the first four actions as buttons, which Sent shows as suggestion chips. The send leaves `channel` out so that Sent falls back to SMS by itself. Sent delivers RCS as text plus suggestion chips, so the library never builds a rich card payload.

## Which file decides what

| Question | File |
| --- | --- |
| What is a card, a carousel, an action, an issue? | [`src/model.ts`](../src/model.ts) |
| What are the limits, and where in the Sent docs does each come from? | [`src/limits.ts`](../src/limits.ts) |
| How are variables counted, SMS segments measured and encodings told apart? | [`src/text.ts`](../src/text.ts) |
| How does a definition become template text, chips and a request body? | [`src/compose.ts`](../src/compose.ts) |
| Which definitions does Sent refuse, and which only cost more? | [`src/validate.ts`](../src/validate.ts) |
| What does the person see on RCS and on SMS? | [`src/render.ts`](../src/render.ts) |
| Which action does an inbound text answer? | [`src/replies.ts`](../src/replies.ts) |
| What can this account and this number do on RCS? | [`src/capability.ts`](../src/capability.ts) |
| Is an untrusted JSON body a definition? | [`src/parse.ts`](../src/parse.ts) |
| Which Sent endpoints are called, and how do SDK errors map to ours? | [`src/sent.ts`](../src/sent.ts) and [`src/errors.ts`](../src/errors.ts) |
| Publishing a template, the idempotency key, retries, uncertain outcomes | [`src/send.ts`](../src/send.ts) |
| What is stored, and when may a status move? | [`src/store.ts`](../src/store.ts) |
| What does a webhook body mean? | [`src/events.ts`](../src/events.ts) |
| What does an event change in the store? | [`src/ingest.ts`](../src/ingest.ts) |
| Is a webhook genuine, and has it been seen? | [`src/signature.ts`](../src/signature.ts) and [`src/webhook.ts`](../src/webhook.ts) |
| Body size limits, client address, origin check | [`src/http.ts`](../src/http.ts) |
| What the public package exports | [`src/index.ts`](../src/index.ts) |
| The three sample definitions of Harbor Coffee Roasters | [`src/examples.ts`](../src/examples.ts) |

Nothing outside `src/sent.ts` imports the Sent SDK, so a test hands the library a fake `Sent` and the mock stands in for the API by changing `SENT_BASE_URL`.

## The console

- `app/` holds the pages and the routes. `app/page.tsx` is the console behind the sign in, `app/sign-in/` the sign in page, `app/api/[...path]/route.ts` the JSON API, `app/webhooks/sent/route.ts` the webhook and `app/healthz/route.ts` the health check, which answers 503 when the start failed.
- `components/` is the console UI: the composer, the preview of both channels, the issues list, the send panel, the capability panel, the reply inbox and the timeline of a message.
- `lib/client/` holds the view types shared by the API and the UI, and the browser side helpers for calling the API.
- `proxy.ts` sets the Content Security Policy with a nonce for each request. `instrumentation.ts` starts the runtime when the server boots, so a configuration error shows in the log at startup.

## The server layer

| File | Role |
| --- | --- |
| [`server/config.ts`](../server/config.ts) | Reads and checks every environment variable. |
| [`server/bootstrap.ts`](../server/bootstrap.ts) | Builds the store, the Sent client, the sender, the sessions, the API and the webhook from the config. |
| [`server/runtime.ts`](../server/runtime.ts) | Keeps one runtime for the process. |
| [`server/api.ts`](../server/api.ts) | The routes of the console API, with sessions, origin check, rate limits and error mapping. |
| [`server/views.ts`](../server/views.ts) | Turns store records into the view types the UI shows. |
| [`server/sessions.ts`](../server/sessions.ts), [`server/passwords.ts`](../server/passwords.ts) | The signed session cookie and the passphrase check. |
| [`server/rate-limiter.ts`](../server/rate-limiter.ts) | A fixed window counter per key. |
| [`server/sql-store.ts`](../server/sql-store.ts) | One `Store` implementation for both databases. |
| [`server/sqlite-store.ts`](../server/sqlite-store.ts), [`server/postgres-store.ts`](../server/postgres-store.ts), [`server/open-store.ts`](../server/open-store.ts) | The connections, and the choice: `DATABASE_URL` selects Postgres, otherwise a SQLite file. |
| [`server/next-handler.ts`](../server/next-handler.ts), [`server/next-auth.ts`](../server/next-auth.ts) | Connect the route files to the runtime, and tell a server component whether the visitor is signed in. |

## How a send travels

1. The composer posts a definition to `POST /api/templates`. `parseDefinition` reads it, `validate` checks it and `sender.publish` calls `POST /v3/templates`.
2. A review per channel ends in `templates.approved` events, or a refresh reads `GET /v3/templates/{id}`.
3. `POST /api/sends` calls `sender.send`, which stores the key and the serialized request and then calls `POST /v3/messages`.
4. Sent posts status events to `/webhooks/sent`. `createWebhook` verifies them, claims the event id and `applyEvent` updates the message in one transaction.
5. A chip tap or a typed word arrives as `message.received`, is matched to the action and appears in the reply inbox.

## Tests and scripts

`tests/` holds the node tests, which run the library, the API and the webhook against the mock. `e2e/` holds the Playwright suite. `scripts/` holds the mock, the demo, the webhook setup and the prose lint. The pages in this folder are listed in the [index](README.md).

Related: [security](security.md), [limitations](limitations.md), [going live](going-live.md), [send an RCS card](how-do-i-send-an-rcs-card.md)
