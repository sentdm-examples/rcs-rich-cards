# Contributing

## Setup

Use Node 22.13 or later.

```bash
npm install
npm run check        # typecheck, lint, prose lint, tests, dependency audit
npm run demo         # the console and the offline mock of Sent
npm run e2e          # Playwright on Chrome against the offline demo
```

## Guidelines

- Only `src/sent.ts` imports the Sent SDK. Everything else uses the `Sent` interface.
- A card and a carousel are composed in one place, `src/compose.ts`. Change the composition there and the preview, the validator and the template follow.
- The webhook is verified over the raw bytes first, and an event id is claimed once in the transaction that applies it. Keep both.
- Use fictional people and `+1 212 555 01xx` numbers in code, tests and docs. Never commit a real number, key or secret. Tests build secrets at run time, because a literal that looks like a Sent secret trips secret scanners.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A page in `docs/` may be titled with a question on its first line.
- Every limit and field comes from the Sent docs. Name the page in a comment when you add one.
- Keep what ran apart from what did not, in the README, the docs and the pull request. The offline tests run against a mock of Sent.
- Add a test with every change. A new setting goes in `.env.example` and in the docs.

## Pull requests

One change per pull request, with the reason for it. Update the docs when behavior changes.

## Reporting a security problem

Use the repository's Security tab and "Report a vulnerability". See [SECURITY.md](SECURITY.md).
