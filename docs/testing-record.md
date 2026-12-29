# Testing record

What ran, on which date, with which result. Nothing here was run against a real Sent account: every run below used the offline mock of Sent in `scripts/mock-sent.ts`. Live runs through Sent are added to this page when they are made.

## Offline runs

Run on 2026-12-27 on a development machine with Node 22.

| Run | Command | Result |
| --- | --- | --- |
| Type check | `npm run typecheck` | No errors in the app, the library build, the scripts, the tests and the browser suite. |
| Lint | `npm run lint` and `npm run lint:prose` | Biome and the prose check report no problem. |
| Unit and integration tests | `npm test` | 697 tests, all passing, on SQLite. The store suite also ran once on a local Postgres server with the same result. |
| Browser suite on Chrome | `npm run e2e` | 142 tests passing in the `chromium`, `phone` and `exclusive` projects, with the axe scan of every page and state at 1280 and 390 pixels. |
| Browser smoke on WebKit | `E2E_GROUP=engines` | The 5 smoke tests passed on WebKit and on WebKit with an iPhone 13 profile. Firefox did not start on this machine, so the Firefox smoke run is the one CI makes. |
| Library from the packed repository | `npm pack`, then install in an empty project and run `scripts/readme-snippet.ts` against the mock in sandbox mode | Printed the chips and the SMS text, and the send was accepted. |
| Demo | `npm run demo` | The card was delivered on RCS to the number with an RCS handset, delivered as SMS to the number without one, and the reply was in the inbox. |
| Screenshots and GIF | `npm run screenshots` and `npm run demo:gif` | Five PNG files of 1280 by 800 pixels, each under 200 KB, and a GIF of 28 seconds, 800 pixels wide, under 2 MB. |
| Browser suite, five times in a row | `npx playwright test -c e2e --retries=0`, five times, on one build | 56 passed each time (the sign in step and the 55 tests), with no retry and no failure. |
| Browser suite, repeated | `--repeat-each=3` on the phone, agent, keyboard, console and security specs | 64 passed, with no retry and no failure. |
| Render blueprint | `render.yaml` checked against Render's published JSON schema (`https://render.com/schema/render.yaml.json`) with Ajv | 0 errors. A control file with a misspelled runtime is refused by the same check. |

## The flake that was fixed

Two full runs had failed the phone test "a card is composed, created and sent from a phone": the message showed SMS fallback where RCS was expected. The cause was the name of a spec file. The tests that switch the RCS agent of the mock to not set up, or make the next RCS attempt fail, were in `exclusive.spec.ts`, and the Chrome project skips only files that end in `.exclusive.spec.ts`. They ran in the Chrome project in parallel with the other tests, so a send from another test could meet an agent that was switched off. The file is now `agent.exclusive.spec.ts`, so only the `exclusive` project runs it, after the others, with one worker. Repeating those tests also showed the console's own limit of 20 sends a minute stopping a send. The offline demo now sets `SENDS_PER_MINUTE` to 600, and the console keeps its default of 20.

## What the offline runs cover

- The template request body of each example is accepted by the mock, which checks the template rules with its own reading of the Sent docs.
- Automatic routing falls back to SMS for a number without an RCS handset and when the account has no RCS agent. A send pinned to RCS fails with `DELIVERY_007` or `DELIVERY_003` and never falls back.
- A message that RCS fails and Sent reroutes to SMS keeps its id, and the timeline shows both attempts.
- A send is stored with its idempotency key and its serialized request before the first attempt. A replay with the same key and body returns the same message ids, and the same key with another body is refused with `CONFLICT_005`.
- Webhooks are verified over the raw bytes, a stale timestamp is refused, a duplicate event id is applied once, and an event of another account is ignored.
- A chip tap, a typed reply word, free text and STOP reach the inbox, and a send to an opted out number is refused without a call to Sent.

## Real Sent

`GET /v3/channels`, `GET /v3/contacts?phone=`, `GET /v3/templates`, `GET /v3/templates/{id}`, `GET /v3/messages/{id}` and `GET /v3/me` were read with a read only call to check the field names against the docs. The account of that check had `rcs: null` in `GET /v3/channels`, so the console shows the RCS agent as not set up for it.

The template reads showed that the `channels` list of a template names every channel its content could serve, whatever the review says: a template approved on SMS, rejected on WhatsApp and never reviewed on RCS listed all four. The review of each channel is in `versions[].channels`, and the console reads the approved channels from there. One `POST /v3/templates` with `sandbox: true` was sent with the payload of a card: Sent answered 201 with `X-Sandbox: true`, and the template list of the account had the same length afterwards. No message, template, contact, profile, brand, campaign or webhook was created or changed.
