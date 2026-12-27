# AGENTS.md

This repository is an open source example: a TypeScript library that composes RCS cards, carousels, buttons and suggested replies into Sent templates and sends, with an automatic SMS fallback, and a Next.js console around it (Node 22.13 or newer). The first screen of the README is the best summary.

## Run it

- `npm install`
- `npm run demo` runs everything offline: the console, the library and a mock of Sent in one command, with a temporary database. It needs no account, no key and no `.env`, and it sends nothing. Ctrl+C stops it. `npm run demo -- --no-seed` starts empty.
- `npm test` runs the unit and integration tests. `npx tsx --test tests/<file>.test.ts` runs one file. Set `TEST_DATABASE_URL` to run the store tests on Postgres as well.
- `npm run e2e` runs Playwright on Chrome against the offline demo. `E2E_GROUP=engines npm run e2e` runs the Firefox and WebKit smoke subset.
- `npm run typecheck`, `npm run lint`, `npm run lint:prose`, `npm run build`, `npm run build:lib`, `npm run check` (typecheck, lint, prose lint, tests and `npm audit`).

## Rules a change must keep

- `src/` is the library. It has no Next.js code and no SQL. Files in `src/` import each other with the `.ts` extension, because the library build rewrites them for Node. `server/` and `app/` hold the console.
- `src/sent.ts` is the only file that imports `@sentdm/sentdm`. The library talks to the `Sent` interface, so tests can hand it a fake and the mock of Sent can stand in by changing the base address.
- A card or a carousel is composed once, in `src/compose.ts`. The previews, the validator, the template request and the SMS text all read that composition, so they cannot disagree.
- Sent delivers RCS as text plus suggestion chips. The first four buttons become chips, a header is put in front of the text and a footer after it, and SMS carries the shared body only. Do not invent a rich card or carousel field: no page of the Sent docs has one.
- A send with `channel` left out is automatic and falls back to SMS. The library never builds `["rcs", "sms"]`, which is a broadcast of two messages.
- A send stores its idempotency key and its serialized request before the first attempt, and every retry reuses both. Only a 429 with an integer Retry-After is retried by the library. An uncertain outcome is kept as `uncertain` and retried by a person.
- The webhook verifies the signature over the raw bytes first, with the replay window, and every failure gets the same 401. An event id is claimed once, in the same transaction as the writes the event causes. An event of another account is acknowledged and ignored.
- A reroute of a message from RCS to SMS arrives under the same message id. `observe` in `src/ingest.ts` is the one place a status moves.
- Field names, limits, statuses and error codes come from the Sent docs or from a read only response, never from memory. The limits are in `src/limits.ts` with the page each comes from.
- The offline mock is `scripts/mock-sent.ts`. It checks template definitions with its own reading of the docs, so it is a second opinion on the library. Say what is simulated: do not describe the demo, the unit tests or the browser tests as a test against real Sent.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A page in `docs/` may be titled with a question on its first line.
- Use fictional people and `+1 212 555 01xx` numbers in code, tests, docs and screenshots. Never commit a real phone number, an id from a live run, or a secret. Tests build secrets at run time, because a contiguous `whsec_` literal trips secret scanners. Check with `git grep -n -E 'whsec_[A-Za-z0-9+/=]{8,}'`, which must print nothing.
- The deploy files go together: `render.yaml`, `vercel.json`, `.vercelignore`, `Dockerfile`, `.env.example`, the two buttons of the README and `docs/going-live.md`. `tests/deploy.test.ts` pins them.

## Where things are

`README.md` has the layout. `docs/architecture.md` says which file decides what. `scripts/mock-sent.ts` is the offline stand in for Sent. `docs/testing-record.md` is the dated record of what ran.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
