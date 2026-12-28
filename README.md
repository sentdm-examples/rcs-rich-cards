<p align="center"><picture><source media="(max-width: 600px)" srcset="docs/banner-mobile.svg"><img src="docs/banner.svg" alt="RCS chips with SMS fallback: card and carousel content with suggested replies on the Sent API" width="100%"></picture></p>

<h1 align="center">RCS Rich Cards with SMS Fallback</h1>

<p align="center"><b>An open source TypeScript library and Next.js console on <a href="https://sent.dm">Sent</a> that send a card or carousel as RCS text with suggestion chips, and the same content as an SMS when RCS cannot deliver.</b></p>

<p align="center"><a href="#run-the-console"><img src="docs/assets/pill-demo.svg" alt="Run the demo" width="138" height="40"></a>&nbsp;<a href="#add-it-to-your-app"><img src="docs/assets/pill-add.svg" alt="Add it to your app" width="166" height="40"></a>&nbsp;<a href="docs/README.md"><img src="docs/assets/pill-docs.svg" alt="Docs" width="76" height="40"></a>&nbsp;<a href="#deploy"><img src="docs/assets/pill-deploy.svg" alt="Deploy" width="90" height="40"></a></p>

<p align="center"><a href="https://github.com/sentdm-examples/rcs-rich-cards/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/sentdm-examples/rcs-rich-cards/ci.yml?style=flat-square&labelColor=130f0c&color=266df0&label=CI"></a> <img alt="Node.js 22.13 or later" src="https://img.shields.io/badge/Node-22.13%2B-266df0?style=flat-square&labelColor=130f0c"> <img alt="TypeScript strict mode" src="https://img.shields.io/badge/TypeScript-strict-266df0?style=flat-square&labelColor=130f0c"> <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-266df0?style=flat-square&labelColor=130f0c"> <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-266df0?style=flat-square&labelColor=130f0c"></p>

## What you get

- **Compose** one card or carousel, and preview its RCS text with chips and its SMS text.
- **Send** once with an idempotency key, and let Sent fall back to SMS by itself.
- **Track** each message by channel, status and price, and match every chip tap to its card.

**Who it is for.** You want to send RCS messages with suggestion chips and suggested replies, written as a card or a carousel, and be sure that a recipient without RCS still gets a readable text. You write the content once, see the RCS text with its chips and the SMS text before you send, and keep a record of which channel each message used. It runs offline against a mock of Sent, so you can see a message delivered on RCS and the same content fall back to SMS without an account.

<details><summary>What this covers, in the words people search with</summary>

Looking for: RCS rich card and carousel content for the Sent API, a card or carousel definition that becomes RCS text with suggestion chips, automatic SMS fallback when RCS is not available, how to send an RCS message through an API, RCS suggested replies and suggestion chips, an RCS template with buttons, checking whether a number can receive RCS, checking whether an account has an RCS agent, handling RCS reply taps in a webhook, an idempotent send that survives retries, verifying a Standard Webhooks signature in TypeScript, previewing an RCS message and its SMS fallback, counting SMS segments of a fallback text, and testing RCS without a real phone.

</details>

## Key Sent integration files

Six places hold the code that talks to Sent, and `src/sent.ts` is the only file that calls the Sent SDK.

- [`src/sent.ts`](src/sent.ts) calls `GET /v3/channels` (the RCS agent), `GET /v3/contacts?phone=` (the channels of a number), `POST /v3/templates` and `GET /v3/templates/{id}` (the template and its review per channel), `POST /v3/messages` with an `Idempotency-Key` and `channel` left out, `GET /v3/messages/{id}` and `GET /v3/me`.
- [`src/compose.ts`](src/compose.ts) turns one definition into the template request (shared body for SMS, `rcs` body, header, footer, the first four actions as buttons) and builds the send request.
- [`src/validate.ts`](src/validate.ts) and [`src/limits.ts`](src/limits.ts) hold the template limits with the docs page each comes from.
- [`src/send.ts`](src/send.ts) stores the key and the serialized request before the first attempt, retries only a 429 with `Retry-After`, and keeps an uncertain outcome for a person to retry with the same key.
- [`src/webhook.ts`](src/webhook.ts), [`src/signature.ts`](src/signature.ts), [`src/events.ts`](src/events.ts) and [`src/ingest.ts`](src/ingest.ts) verify the signature over the raw bytes with a five minute window, claim each event id once, and apply `message.*`, `message.received`, `message.charged`, `contact.opt_out` and `templates.*` events.
- [`src/capability.ts`](src/capability.ts) and [`src/replies.ts`](src/replies.ts) read the RCS agent and the channels of a number, and match a chip tap or a reply word to the action it answers.

More detail is in [architecture](docs/architecture.md), [security](docs/security.md), [going live](docs/going-live.md) and the [FAQ](docs/faq.md).

## Add it to your app

Install the library from this repository, then define one card and send it.

```bash
npm install rcs-rich-cards@github:sentdm-examples/rcs-rich-cards
```

The build runs on install. To use a clone instead, run `npm ci` in the clone and then `npm install ../rcs-rich-cards @sentdm/sentdm` in your project, with the path of the clone. The library has no Next.js code and no database: `createMemoryStore` is enough for a script, and the `Store` interface is small if you want your own.

```ts
import SentDm from '@sentdm/sentdm';
import {
  createMemoryStore,
  createSender,
  createSent,
  defineCard,
  hasErrors,
  renderRcs,
  renderSms,
  validate,
} from 'rcs-rich-cards';

// One definition: the RCS card and the SMS text that goes out when RCS cannot deliver.
const card = defineCard({
  name: 'Tasting reminder',
  title: 'Tasting tomorrow at 10:00',
  description:
    'Hi {{firstName}}, this is a reminder of your coffee tasting at the Harbor Street ' +
    'roastery tomorrow at 10:00. Please confirm that you can come.',
  footer: 'Harbor Coffee Roasters',
  actions: [
    { type: 'reply', label: 'Confirm', keyword: 'CONFIRM' },
    { type: 'reply', label: 'Reschedule', keyword: 'RESCHEDULE' },
    { type: 'url', label: 'Get directions', url: 'https://example.com/directions' },
  ],
  variables: { firstName: 'Maya' },
});

const issues = validate(card);
if (hasErrors(issues)) {
  throw new Error(issues.map((issue) => `${issue.path}: ${issue.message}`).join('\n'));
}
console.log(renderRcs(card).chips.map((chip) => chip.label));
console.log(renderSms(card).text);

// Publish it as a Sent template, then send it. Leaving the channel out lets Sent fall
// back to SMS by itself.
const client = new SentDm({ apiKey: process.env.SENT_DM_API_KEY, maxRetries: 0 });
const sender = createSender({
  sent: createSent(client),
  store: createMemoryStore(),
  sandbox: process.env.SENT_SANDBOX === 'true',
});
const template = await sender.publish(card);
const send = await sender.send({
  requestId: crypto.randomUUID(),
  templateId: template.id,
  to: '+12125550142',
  mode: 'auto',
  values: { firstName: 'Maya' },
});
console.log(send.state, send.attempts);
```

Work in a project whose `package.json` has `"type": "module"`, add `npm install --save-dev tsx`, and save the snippet as `send.ts`. Run it in sandbox mode first, where Sent validates the requests and delivers nothing. To run it with no account, start `npm run mock:sent` in a clone of this repository and point the snippet at it:

```bash
SENT_DM_API_KEY=your-key SENT_SANDBOX=true npx tsx send.ts
SENT_BASE_URL=http://127.0.0.1:4010 SENT_DM_API_KEY=mock-api-key-for-the-offline-demo \
  SENT_SANDBOX=true npx tsx send.ts
```

Real sends need the template approved: wait for the `templates.approved` webhook or call `sender.refreshTemplate`. [How do I send an RCS card?](docs/how-do-i-send-an-rcs-card.md) walks through it.

## Run the console

Four steps start the console and a mock of Sent, with no account.

1. `git clone https://github.com/sentdm-examples/rcs-rich-cards.git && cd rcs-rich-cards`
2. `npm ci`
3. `npm run demo`
4. Open the address it prints and sign in with the passphrase it prints.

Requires Node.js 22.13 or later. `npm run demo` needs no account, no key and no `.env`, and it sends nothing: the mock of Sent plays Sent and the phone. The library, the Sent SDK it calls, the signed webhooks and the console are the real code. For a real account, copy `.env.example` to `.env`, set the key and the passphrase, create the webhook with `npm run setup:webhook -- https://your-address --write-env`, and follow [going live](docs/going-live.md).

## Demo

A card is created as a template, sent to a number with RCS and to one without, as `npm run demo` shows.

<p align="center"><img src="docs/demo.gif" alt="A recording of the console: the tasting reminder card is created as a template, sent to a number with RCS and delivered as RCS, then sent when the account has no RCS agent and delivered as the SMS fallback, and a tap on a chip arrives in the reply inbox" width="800"></p>

## How it works

You compose a card or a carousel in the console. The library checks it against the limits of the Sent template reference and composes one template: the shared body is the SMS text, an `rcs` body is the RCS text, the title is the header, the footer is the footer, and the first four actions are buttons. Sent shows those buttons as suggestion chips on RCS and adds a STOP chip itself. A send with `channel` left out is routed per recipient: RCS when the account has an active agent and the handset takes it, otherwise SMS.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/flow-narrow.svg">
    <img src="docs/flow.svg" alt="A swimlane diagram with four lanes: the console composes a card, your app validates it and publishes a template, Sent approves the template per channel, your app sends with an idempotency key and no channel, Sent routes to RCS or SMS and the recipient phone shows the RCS text with chips or the SMS text, Sent posts signed webhooks to your app, and the console shows the timeline and the reply inbox" width="100%">
  </picture>
</p>

1. `validate` returns errors Sent would refuse (a label over 25 characters, a header over 60, three link buttons among the first four actions) and warnings about cost (a fallback text of several SMS segments).
2. `compose` writes the RCS text and the SMS text from the same definition. A carousel becomes one text of numbered cards, and the action of each of the first four cards becomes a chip.
3. A send stores its `Idempotency-Key` and its serialized request before the first attempt. A double click, a retry and a crash all reuse both, so Sent answers once.
4. `GET /v3/channels` tells the console whether the account has an RCS agent. `rcs: null` means every card goes out as its SMS text, and the panel says so.
5. The webhook verifies the signature over the raw bytes and the five minute window, claims the event id once in the transaction that applies it, and moves each status forward. A message that RCS failed and Sent rerouted to SMS keeps its id, and the timeline shows both attempts.
6. A tap on a chip arrives as `message.received` with the chip text, and a typed reply word arrives the same way. Both land in the inbox with the action they match.
7. Leave `channel` out for the SMS fallback. A send pinned to `rcs` never falls back, and `["rcs", "sms"]` sends two messages. Template approval is per channel.
8. A tap on the STOP chip, or a typed STOP, opts the contact out on every channel, and the console refuses to send to that number.

## Screenshots

Five views of the console, from the composer to the reply inbox. They come from `npm run demo`, so they show the local stand in for Sent and fictional numbers, not a real Sent account.

<p align="center">
  <img src="docs/cards/compose-card.png" alt="One definition, two previews: the RCS text with chips and the SMS text with links and reply words." width="49%">
  <img src="docs/cards/carousel.png" alt="A carousel is one text of numbered cards, with a chip for the action of each of the first four." width="49%">
</p>

<p align="center">
  <img src="docs/cards/timeline-rcs.png" alt="The card was delivered on RCS. Each status arrives as a signed webhook, with channel and price." width="49%">
  <img src="docs/cards/reply-inbox.png" alt="A tap on the Confirm chip is matched to the action of the card it answers." width="49%">
</p>

<p align="center">
  <img src="docs/cards/agent-not-set-up.png" alt="The account has no RCS agent, so the panel says so and the card goes out as its SMS text." width="49%">
</p>

## Configuration

Set these in `.env`, in the host, or in the Render and Vercel dashboards.

| Setting | What it is |
| --- | --- |
| `SENT_DM_API_KEY` | The Sent API key. Server only. |
| `SENT_SANDBOX` | `true` makes Sent validate each request and deliver nothing. |
| `SENT_DM_WEBHOOK_SECRET` | The signing secret of the webhook. Several, separated by commas, while one is rotated. |
| `SENT_PROFILE_ID` | Optional. Read and send as this sender profile (`x-profile-id`). |
| `SENT_BASE_URL` | Optional. Another API address, such as the offline mock. |
| `CONSOLE_PASSWORD` | The passphrase of the console, at least 10 characters. |
| `SESSION_SECRET` | Signs the session cookie, at least 32 characters. |
| `BRAND_NAME` | The name in the header and on the preview. |
| `PUBLIC_BASE_URL` | The public address Sent posts webhooks to. Render and Vercel set it. |
| `DATABASE_URL` | Postgres connection string. Without it a SQLite file at `DATABASE_PATH` is used. |
| `TRUST_PROXY` | Number of reverse proxies in front of the app, for the address the limits count. |
| `DEMO_CONTROLS` | `true` shows the developer tools that drive the offline mock. Needs `SENT_BASE_URL`. |
| `SENDS_PER_MINUTE` | Sends one address may make in a minute, 1 to 1000. The default is 20. |

[`.env.example`](.env.example) lists every setting with its comment.

## What is in the box

The package, the console, the mock and the deploy files come in one repository.

- `rcs-rich-cards`: the library, with `defineCard`, `defineCarousel`, `validate`, `compose`, `toTemplatePayload`, `renderRcs`, `renderSms`, `createSender`, `createWebhook`, `parseChannels`, `expectedRoute`, `matchReply`, `smsLength` and the three example definitions.
- A Next.js console with a card and carousel composer, live previews of the RCS message and the SMS fallback, a send form with a recipient field and a number check, a channels panel that reads `GET /v3/channels`, a message timeline with status chips, and a suggested reply inbox.
- An offline mock of Sent with an RCS capable mode and an RCS unavailable mode, a number without an RCS handset, a reroute from RCS to SMS, idempotent replays, a second reading of the template rules, and signed webhooks.
- SQLite and Postgres stores behind one interface, `npm run setup:webhook`, a Dockerfile, a Render blueprint and a Vercel configuration.
- Ten question pages, a manual test plan and a testing record under [docs](docs/README.md).

## Deploy

Both buttons copy this repository to the host, with `SENT_SANDBOX` set to `true` so that a first deploy delivers nothing: Sent checks each request and reports it as simulated. Set it to `false` when you are ready.

<p align="center">
  <a href="https://render.com/deploy?repo=https://github.com/sentdm-examples/rcs-rich-cards"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render" height="32"></a>&nbsp;
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Frcs-rich-cards&env=SENT_DM_API_KEY%2CCONSOLE_PASSWORD%2CSESSION_SECRET%2CSENT_SANDBOX&envDescription=The%20Sent%20API%20key%2C%20a%20console%20passphrase%2C%20a%20session%20secret%2C%20and%20true%20to%20start%20in%20sandbox%20mode%2C%20where%20Sent%20checks%20each%20request%20and%20delivers%20nothing.&envLink=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2Frcs-rich-cards%2Fblob%2Fmain%2Fdocs%2Fgoing-live.md%23vercel&project-name=rcs-rich-cards&repository-name=rcs-rich-cards&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%7D%5D"><img src="https://vercel.com/button" alt="Deploy with Vercel" height="32"></a>
</p>

- Render builds the [`Dockerfile`](Dockerfile) as one always on web service and a managed Postgres database, checks `/healthz`, and asks for the Sent key and the console passphrase. [`render.yaml`](render.yaml) holds the choices and the reasons.
- Vercel runs the Next.js app as functions. Functions share no memory, so the button adds a Neon Postgres database through the Vercel integration, and the console keeps its templates, send records and event ids there. Without a database the app stops at startup and says why. [`vercel.json`](vercel.json) holds the region.
- Docker runs anywhere: `docker build -t rcs-rich-cards .`, then `docker run -p 3000:3000 --env-file .env rcs-rich-cards`. The image listens on port 3000.

### The webhook comes second

Sent shows a webhook's signing secret once, when the webhook is created, and the webhook needs the public address, which a host gives you only after the first deploy. So every host takes two steps:

1. Deploy. The page loads, and `POST /webhooks/sent` answers `503` until the secret is set.
2. From a machine that has the key, register the webhook for the address and save the secret: `npm run setup:webhook -- https://your-address --write-env`. Put `SENT_DM_WEBHOOK_SECRET` from the output into the host and redeploy.

## Project layout

Every folder, and the files that decide what the app does.

```text
rcs-rich-cards/
├── .github/workflows/                CI, CodeQL and dependency review
├── app/, components/, server/        Pages and routes, the console, settings and stores
├── docs/                             Guides, images and the testing record
│   ├── how-*.md, what-*.md           One question per page
│   ├── banner.svg, flow.svg          README images, with the mobile and narrow files
│   └── assets/, cards/, src/         Pills, cards, banner source, screenshots/
├── e2e/, tests/                      Playwright suite, unit and integration tests
├── lib/client/, public/fonts/        Browser helpers, the Inter font
├── scripts/                          Mock of Sent, demo, setup, prose lint, design kit
├── src/                              The library
│   ├── model.ts, limits.ts           Definitions, limits with their sources
│   ├── validate.ts, compose.ts       The checks, template and send requests
│   ├── render.ts, text.ts            Previews, SMS segments
│   ├── sent.ts, send.ts              The Sent calls, idempotent sends
│   ├── webhook.ts, signature.ts      Signed webhooks
│   ├── events.ts, ingest.ts          Event shapes, status moves
│   └── replies.ts, capability.ts     Reply matching, RCS agent and number checks
├── AGENTS.md, CONTRIBUTING.md        For people and tools that change the code
└── Dockerfile, render.yaml, vercel.json, package.json
```

## Testing

`npm test`, `npm run check` (typecheck, lint, prose lint, tests, dependency audit) and `npm run e2e` run the suites, and CI runs them all.

- `npm test`: 697 unit and integration tests pass. They run the real library, the Sent SDK and signed webhooks against the mock of Sent: template limits and the second reading of them in the mock, SMS segment counts, previews, the send path with idempotency keys and Retry-After, reroutes from RCS to SMS, reply matching, signature vectors and replays, duplicate events, the stores on SQLite and Postgres, the API checks, and guards that fail on a secret, a key or a real number in the tree.
- Playwright on Chrome: 142 tests pass in CI, at desktop width and at 390 by 844 with touch, with an axe scan of every page and state at both widths (no rule switched off), keyboard checks, and checks that a recipient's text stays text.
- Firefox runs the whole suite in CI, with no retries. Firefox, WebKit and WebKit with an iPhone 13 profile also run a 5 test smoke subset.
- A fresh clone job runs the steps of this README: the snippet above from the packed library, and `npm run demo`.
- CI: `build`, `fresh clone`, `e2e (chrome)`, `e2e (firefox)`, `e2e (firefox and webkit smoke)`, `docker (amd64)`, `CodeQL` and `Dependency review`.

Every run, count and duration is in [docs/testing-record.md](docs/testing-record.md). [AGENTS.md](AGENTS.md) says how to add a test, and the [manual test plan](docs/manual-test-plan.md) has the steps for a person with a phone.

## Security

[SECURITY.md](SECURITY.md) says how to report a problem, and [docs/security.md](docs/security.md) has the details.

- A webhook is read only after its signature matches over the raw bytes with a configured secret and its timestamp is within five minutes. Every failure gets the same 401.
- An event id is claimed once, in the transaction that applies it, so a retry is a no-op and a failed write releases the claim.
- An event of another account is acknowledged and ignored.
- Every route that changes something needs the session cookie, an Origin from this site and a JSON body, validates its input and is rate limited. Pages carry a Content Security Policy with a nonce.
- A recipient's text is shown as plain text. The key and the secrets stay in the environment and never reach a log or a page.

## FAQ

Short answers to the questions people ask first. [docs/faq.md](docs/faq.md) has more.

**What is RCS Rich Cards for Sent?** An open source TypeScript library and console that compose a card or carousel definition into a Sent template and a send. RCS recipients get the text with suggestion chips, and the SMS rendering of the same content is the fallback. The console previews both.

**Who is it for?** Developers who want to send RCS messages with buttons and suggested replies and keep a readable fallback for every recipient, and teams that want a reference for idempotent sends and signed webhooks on Sent.

**Do I need a Sent account to try it?** No. `npm run demo` runs the console and a mock of Sent in one command, with no key and no `.env`. For real messages you need an account, an API key and a webhook.

**Does my account need an RCS agent?** To send on RCS, yes: `GET /v3/channels` reports it in `data.rcs`, which is `null` until one is requested, and it must be `ACTIVE`. Without one, every card goes out as SMS, and the console says so.

**How does the fallback to SMS work?** Leave `channel` out of the send. Sent routes per recipient and uses SMS when RCS cannot reach the number. The SMS text is the shared body of the template, which the library writes from the same definition.

**What does a card become on RCS?** Sent delivers RCS as text with suggestion chips, so the card is sent as that: the title in front, the description, the footer after it, up to four chips and a STOP chip that Sent adds. The preview in the console shows exactly that.

**What happens to a carousel?** It is composed into one message of numbered blocks of text, with a chip for the action of each of the first four cards. The same text, with every link and reply word written out, is the SMS fallback.

**How are suggested replies handled?** A tap arrives as a `message.received` webhook with the chip text, and a typed reply word arrives the same way. The console matches both to the action of the card it answers and lists them in the inbox.

**How do I send once when my code retries?** Give each logical send a `requestId`. The library stores one `Idempotency-Key` and the serialized request before the first attempt and reuses both, so a double click or a retry is one message.

**How is an RCS message billed?** Sent bills per message, and an SMS per segment. The console shows the segments of the fallback text before you send, and the price Sent reports in the `message.charged` webhook after. `SENT_SANDBOX=true` checks a send without delivering it. Current rates are on the Sent pricing page.

**How do I secure the webhook?** Verify the signature over the raw bytes with the secret, reject a timestamp more than five minutes old, and claim the event id once. [docs/security.md](docs/security.md) has the details.

**How do I test without real messages?** Point `SENT_BASE_URL` at `scripts/mock-sent.ts`. [How do I test RCS cards without a Sent account?](docs/how-do-i-test-rcs-cards-without-a-sent-account.md) walks through it.

## Questions the docs answer

Eleven pages, one question each.

- [How do I send an RCS card?](docs/how-do-i-send-an-rcs-card.md)
- [How do I fall back to SMS when RCS is not available?](docs/how-do-i-fall-back-to-sms-when-rcs-is-not-available.md)
- [How do I build a carousel?](docs/how-do-i-build-a-carousel.md)
- [How do I handle suggested replies?](docs/how-do-i-handle-suggested-replies.md)
- [How do I check whether a number can receive RCS?](docs/how-do-i-check-whether-a-number-can-receive-rcs.md)
- [How do I see whether my account has an RCS agent?](docs/how-do-i-see-whether-my-account-has-an-rcs-agent.md)
- [How do I find out what an RCS message costs?](docs/how-do-i-find-out-what-an-rcs-message-costs.md)
- [What are the limits of an RCS card and a carousel?](docs/what-are-the-limits-of-an-rcs-card-and-a-carousel.md)
- [How do I send a card once when my code retries?](docs/how-do-i-send-a-card-once-when-my-code-retries.md)
- [How do I verify RCS webhooks and skip duplicates?](docs/how-do-i-verify-rcs-webhooks-and-skip-duplicates.md)
- [How do I test RCS cards without a Sent account?](docs/how-do-i-test-rcs-cards-without-a-sent-account.md)

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the guidelines, and [AGENTS.md](AGENTS.md) says how to add a test. Run `npm run check` before you open a pull request. Report a security problem as [SECURITY.md](SECURITY.md) says, not in a public issue.

## Related examples

Three more examples use the same consent rules and signed webhooks.

- [shared-team-inbox](https://github.com/sentdm-examples/shared-team-inbox): a shared inbox for SMS, WhatsApp and RCS, with the same consent rules.
- [chat-sdk-adapter](https://github.com/sentdm-examples/chat-sdk-adapter): an adapter that puts a bot on SMS and WhatsApp with signed webhooks and idempotent sends.
- [webhook-receivers](https://github.com/sentdm-examples/webhook-receivers): webhook receiver starters with signature checks.

## License

MIT, held by Sent. See [LICENSE](LICENSE).

<p align="center"><a href="docs/README.md">Docs</a> &nbsp;·&nbsp; <a href="https://github.com/sentdm-examples/rcs-rich-cards/issues">Issues</a> &nbsp;·&nbsp; <a href="https://sent.dm">Sent</a><br><sub>Released under the <a href="LICENSE">MIT license</a>.</sub></p>
