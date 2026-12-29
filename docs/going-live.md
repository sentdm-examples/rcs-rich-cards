# Going live

Steps to run this console against a real Sent account. The order matters in one place: the webhook secret exists only after the webhook is created, and the webhook needs a public address, so you deploy first, create the webhook second and redeploy with the secret.

## 1. Get the key and start in sandbox

1. Create an organization API key at https://app.sent.dm/dashboard/api-keys and keep it as `SENT_DM_API_KEY`.
2. Set `SENT_SANDBOX=true`. Sent then validates every template and send request and delivers nothing, so the whole console can be tried first.
3. Choose `CONSOLE_PASSWORD` (at least 10 characters) and `SESSION_SECRET` (at least 32 characters, for example the output of `openssl rand -base64 48`).

## 2. Deploy

Set `PUBLIC_BASE_URL` to the https address of the app unless the host provides it (Vercel and Render do, and a value you set wins, which is how a custom domain is used).

The packages of the console (Next.js, React, `pg`) are development dependencies of this package, so that installing the library in another project does not pull them in. The build needs them, so a host has to install the development dependencies before `npm run build`, which Vercel, Render and the Dockerfile do. A host that sets `NODE_ENV=production` before `npm ci` has to install them too, for example with `npm ci --include=dev`.

### Vercel

Vercel keeps no files between requests, so a Postgres database is required. Add one in the Storage tab of the project, which sets `POSTGRES_URL` (or set `DATABASE_URL`), then add the variables of the table below. `vercel.json` selects the Next.js framework. The app refuses to start on Vercel without a database and says so in the log.

### Render

`render.yaml` is a Docker blueprint that builds the `Dockerfile` and starts with `SENT_SANDBOX` set to true. Create the service from the blueprint, fill in the variables the dashboard asks for, and set `DATABASE_URL` for a shared store. Render provides `RENDER_EXTERNAL_URL`, which the app uses as its public address.

### Docker

```bash
docker build -t rcs-rich-cards .
docker run -p 3000:3000 --env-file .env -v rcs-data:/app/data rcs-rich-cards
```

Without `DATABASE_URL` the container keeps a SQLite file under `/app/data`, so mount that folder. The container runs as the `node` user (uid 1000): a named volume gets that owner by itself, and a folder of the host that you mount has to belong to uid 1000. `docker stop` ends the app at once with exit code 0, after the requests that run have finished. Behind a proxy set `TRUST_PROXY` to the number of proxies that append to `X-Forwarded-For`. `GET /healthz` answers 200 when the configuration was read and the database opened, and 503 when the start failed, with the reason in the log.

## 3. Create the webhook, then set its secret

With the app reachable over https, run this where `SENT_DM_API_KEY` is set (it reads `.env`):

```bash
npm run setup:webhook -- https://your-address --write-env
```

It creates one webhook that posts to `https://your-address/webhooks/sent` with `event_types: ["message","contact","templates"]` and an `event_filters` entry for `message` that names every message event, `charged` among them, and prints the signing secret once. Sent does not show it again, and a second webhook for the same address is not created. `--write-env` saves the secret to `.env` as `SENT_DM_WEBHOOK_SECRET`. `--inheritable` also delivers the events of every sender profile of the organization to this webhook.

Then put `SENT_DM_WEBHOOK_SECRET` in the host settings and redeploy. Until it is set, `POST /webhooks/sent` answers `503`, and the console says that no secret is set.

`message.charged` carries the price and is opt in, which is why the command names it. For a webhook made in the dashboard, select Message Charged under Messages at https://app.sent.dm/dashboard/webhooks, or name `charged` in `event_filters`. Without it the console reads the price of each message from `GET /v3/messages/{id}` instead. See [the cost page](how-do-i-find-out-what-an-rcs-message-costs.md).

## 4. Register the RCS agent

RCS needs an agent that the carriers approve. Open the **RCS** tab of the Channels page in the dashboard and choose **Register Agent**, or use `POST /v3/channels/rcs`. The steps, the statuses and the agent's fees are in [Channel setup](https://docs.sent.dm/start/quickstart/channel-setup#enable-rcs) and [Managing channels](https://docs.sent.dm/start/guides/managing-channels#rcs). The console shows the state from `GET /v3/channels`, and a send goes out on RCS once it is `ACTIVE`. Until then automatic routing sends the SMS text. See [the account page](how-do-i-see-whether-my-account-has-an-rcs-agent.md).

## 5. Send for real

1. Compose a card and publish it. In sandbox the template is simulated. Set `SENT_SANDBOX=false` and redeploy to publish it to Sent for review.
2. Wait for `templates.approved`. Sent reviews each channel on its own, so a template can be approved on SMS while WhatsApp rejects it and RCS has not been reviewed. The console lists only the channels Sent approved, shows a rejected channel with Sent's reason, and sends once one channel is approved. **Check status** reads the review again when a webhook is late.
3. Send to your own number first, on automatic routing, and watch the timeline. Follow the [manual test plan](manual-test-plan.md) with an RCS capable handset and one without.

## Environment variables

| Variable | Required | Meaning |
| --- | --- | --- |
| `SENT_DM_API_KEY` | yes | Organization API key. |
| `CONSOLE_PASSWORD` | yes | Passphrase of the console, at least 10 characters. |
| `SESSION_SECRET` | yes | Signs the session cookie, at least 32 characters. |
| `SENT_DM_WEBHOOK_SECRET` | after step 3 | Signing secret of the webhook. A comma separated list accepts several secrets while one is rotated. A value that is not a signing secret from Sent, such as a placeholder, is ignored with a warning, and webhooks answer `503` until a real one is set. |
| `PUBLIC_BASE_URL` | no | The https address of the app, shown as the webhook address. Falls back to `VERCEL_PROJECT_PRODUCTION_URL` or `RENDER_EXTERNAL_URL`. |
| `SENT_SANDBOX` | no | `true` validates requests and delivers nothing, `false` sends for real. Any other word stops the app at startup, so a typing mistake never means live sends. |
| `SENT_PROFILE_ID` | no | A sender profile (UUID) of the organization. Every request carries it as `x-profile-id` and only its events are applied. |
| `SENT_BASE_URL` | no | Another API address, such as the offline mock. Empty means the real API. |
| `BRAND_NAME` | no | Name shown in the console, 60 characters at most. Default Harbor Coffee Roasters. |
| `SENDS_PER_MINUTE` | no | Sends one address may make in a minute, 1 to 1000. Default 20. |
| `DATABASE_URL` or `POSTGRES_URL` | no | Postgres connection string. Required on Vercel. |
| `DATABASE_POOL_MAX` | no | Connections in the pool, 1 to 50. Default 5, and 3 on Vercel. |
| `DATABASE_PATH` | no | SQLite file when no Postgres URL is set. Default `./data/rcs-cards.db`. |
| `TRUST_PROXY` | no | Number of proxies that append to `X-Forwarded-For`, 1 or more. Default none, and 1 on Vercel. |
| `PORT` | no | Port of the server. Default 3000. |

The app checks all of them at startup and lists every problem at once. `.env.example` has the same variables.

Related: [security](security.md), [account RCS agent](how-do-i-see-whether-my-account-has-an-rcs-agent.md), [verify webhooks](how-do-i-verify-rcs-webhooks-and-skip-duplicates.md), [manual test plan](manual-test-plan.md)
