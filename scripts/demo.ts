import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { DEMO_PASSPHRASE, type SeedSummary, seedDemo } from './demo-seed';
import { MOCK_API_KEY, NO_RCS_NUMBER, RCS_NUMBER, startMock } from './mock-sent';

export { DEMO_PASSPHRASE };

// npm run demo: the whole app on this machine with no .env and no Sent account. It starts the offline mock of Sent in this process and the app with a
// temporary database, adds a little traffic through the app's own API, prints where everything is and removes it all when it is stopped. The app gets an
// explicit environment, so a .env file or a real key in the calling shell never reaches it.

const HOST = '127.0.0.1';
const DEFAULT_APP_PORT = 3000;
const DEFAULT_MOCK_PORT = 4010;
const HEALTH_TIMEOUT_MS = 180_000;
const PASS_THROUGH = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TERM', 'SystemRoot', 'ComSpec', 'PATHEXT'];

export const USAGE = `Usage:
  npm run demo [-- --production] [-- --no-seed] [-- --verbose]

Runs the console with no .env file and no Sent account. It starts the offline mock of Sent (the same one as npm run mock:sent) and the app with a
temporary database, creates the tasting reminder card as a template, sends it to a number with an RCS handset and to a number without one, and answers
the first as the recipient. Press Ctrl+C to stop both and delete the temporary files.

  --production   Run "next start" on an existing build (npm run build) instead of "next dev".
  --no-seed      Start empty.
  --verbose      Show the output of the app while it runs.

The ports are 3000 for the app and 4010 for the mock. Set DEMO_APP_PORT or DEMO_MOCK_PORT to choose a port, and DEMO_SENDS_PER_MINUTE to change the send limit (600).
No message is sent and nothing reaches Sent. A key set in your shell or in .env is never used.`;

const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, HOST, () => server.close(() => resolve(true)));
  });

async function choose(name: 'DEMO_APP_PORT' | 'DEMO_MOCK_PORT', fallback: number, taken: number[]): Promise<number> {
  const raw = process.env[name]?.trim();
  if (raw) {
    const port = Number(raw);
    if (!/^\d+$/.test(raw) || port < 1 || port > 65535) throw new Error(`${name} must be a whole number from 1 to 65535, got "${raw}".`);
    if (taken.includes(port) || !(await isFree(port))) throw new Error(`${name} is ${port}, and that port is taken. Free it or choose another.`);
    return port;
  }
  for (let port = fallback; port < fallback + 50; port += 1) if (!taken.includes(port) && (await isFree(port))) return port;
  throw new Error(`No free port found from ${fallback}. Free a port and run again.`);
}

export function bannerText(input: { appPort: number; mockPort: number; production: boolean; seed?: SeedSummary }): string {
  const url = `http://${HOST}:${input.appPort}`;
  return [
    '',
    'The demo is running.',
    '',
    `  Console      ${url}/sign-in  (passphrase ${DEMO_PASSPHRASE}, a sample value for this demo)`,
    `  Presentation ${url}/?view=present`,
    `  Mock Sent    http://${HOST}:${input.mockPort}  (offline stand in, no message is sent)`,
    ...(input.seed
      ? [
          '',
          `  Sent ${input.seed.template} two ways, with automatic routing:`,
          `    ${input.seed.rcs.to}  ${input.seed.rcs.status} on ${input.seed.rcs.channel.toUpperCase()}`,
          `    ${input.seed.fallback.to}  ${input.seed.fallback.status} on ${input.seed.fallback.channel.toUpperCase()}  (no RCS handset, so the SMS text)`,
          `  The first number then answered "${input.seed.reply}" and the reply is in the inbox.`,
        ]
      : []),
    '',
    'Try the other mode of the account: open the developer view and switch the RCS agent to Not set up, or run',
    `  curl -X POST http://${HOST}:${input.mockPort}/__mock/mode -d '{"rcs":"unavailable"}'`,
    `Numbers: ${RCS_NUMBER} has an RCS handset, ${NO_RCS_NUMBER} has not.`,
    input.production ? 'The app runs from the production build.' : 'The app runs in development mode, so a page compiles the first time it is opened.',
    'Press Ctrl+C to stop the demo and delete its temporary files.',
    '',
  ].join('\n');
}

async function waitUntilHealthy(url: string, dead: Promise<unknown>): Promise<'healthy' | 'dead' | 'timeout'> {
  let over = false;
  void dead.then(() => {
    over = true;
  });
  const deadline = Date.now() + HEALTH_TIMEOUT_MS;
  while (!over) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return 'healthy';
    } catch {
      // Not up yet.
    }
    if (Date.now() > deadline) return 'timeout';
    await delay(500);
  }
  return 'dead';
}

export async function runDemo(argv: string[]): Promise<number> {
  const known = ['--production', '--no-seed', '--verbose', '--help', '-h'];
  const unknown = argv.filter((arg) => !known.includes(arg));
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(' ')}\n\n${USAGE}`);
    return 1;
  }
  const production = argv.includes('--production');
  const rootDir = join(dirname(new URL(import.meta.url).pathname), '..');
  if (production && !existsSync(join(rootDir, '.next', 'BUILD_ID'))) {
    console.error('There is no production build. Run "npm run build" first, or use "npm run demo:production", which builds and then starts the demo.');
    return 1;
  }

  const tempDir = await mkdtemp(join(tmpdir(), 'rcs-cards-demo-'));
  let mock: Awaited<ReturnType<typeof startMock>> | undefined;
  let child: ReturnType<typeof spawn> | undefined;
  const tail: string[] = [];
  let stopping = false;
  const signalled = new Promise<void>((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.on(signal, () => {
        if (!stopping) console.log('\nStopping the demo.');
        resolve();
      });
    }
  });
  const cleanup = async () => {
    stopping = true;
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await Promise.race([new Promise((resolve) => child?.once('exit', resolve)), delay(5000).then(() => child?.kill('SIGKILL'))]);
    }
    if (mock) await mock.close();
    await rm(tempDir, { recursive: true, force: true });
  };

  try {
    const appPort = await choose('DEMO_APP_PORT', DEFAULT_APP_PORT, []);
    const mockPort = await choose('DEMO_MOCK_PORT', DEFAULT_MOCK_PORT, [appPort]);
    const webhookSecret = `whsec_${randomBytes(24).toString('base64')}`;
    const appUrl = `http://${HOST}:${appPort}`;

    console.log(`Starting the offline mock of Sent on port ${mockPort}.`);
    mock = await startMock({ port: mockPort, webhookUrl: `${appUrl}/webhooks/sent`, webhookSecret });

    console.log(`Starting the app on port ${appPort} (${production ? 'next start' : 'next dev'}). The first start can take a little while.`);
    const env: Record<string, string> = {
      ...Object.fromEntries(PASS_THROUGH.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name] as string]]))),
      NEXT_TELEMETRY_DISABLED: '1',
      SENT_DM_API_KEY: MOCK_API_KEY,
      SENT_BASE_URL: `http://${HOST}:${mockPort}`,
      SENT_SANDBOX: 'false',
      SENT_PROFILE_ID: '',
      SENT_DM_WEBHOOK_SECRET: webhookSecret,
      CONSOLE_PASSWORD: DEMO_PASSPHRASE,
      SESSION_SECRET: randomBytes(48).toString('base64'),
      BRAND_NAME: 'Harbor Coffee Roasters',
      DEMO_CONTROLS: 'true',
      // The browser suite sends from one address all the time, so the demo allows more sends a minute than a real console would.
      SENDS_PER_MINUTE: process.env.DEMO_SENDS_PER_MINUTE ?? '600',
      PUBLIC_BASE_URL: appUrl,
      PORT: String(appPort),
      TRUST_PROXY: '',
      DATABASE_PATH: join(tempDir, 'demo.db'),
      DATABASE_URL: '',
      POSTGRES_URL: '',
      DATABASE_POOL_MAX: '',
      VERCEL_PROJECT_PRODUCTION_URL: '',
      RENDER_EXTERNAL_URL: '',
    };
    const next = join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
    child = spawn(process.execPath, [next, production ? 'start' : 'dev', '-p', String(appPort), '-H', HOST], { cwd: rootDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const stream of [child.stdout, child.stderr]) {
      stream?.setEncoding('utf8');
      stream?.on('data', (chunk: string) => {
        for (const line of chunk.split('\n')) {
          if (!line.trim()) continue;
          tail.push(line);
          if (tail.length > 25) tail.shift();
          if (argv.includes('--verbose') && !stopping) console.log(`[app] ${line}`);
        }
      });
    }
    const exited = new Promise<number | null>((resolve) => {
      child?.once('exit', (code) => resolve(code));
      child?.once('error', () => resolve(null));
    });

    const state = await waitUntilHealthy(`${appUrl}/healthz`, Promise.race([exited, signalled]));
    if (state !== 'healthy') {
      if (stopping || state === 'dead') {
        if (!stopping && tail.length > 0) console.error(`The app stopped before the demo was ready. Last output:\n${tail.map((line) => `  ${line}`).join('\n')}`);
      } else console.error('The demo did not become ready in time.');
      await cleanup();
      return state === 'dead' && stopping ? 0 : 1;
    }

    let seed: SeedSummary | undefined;
    if (!argv.includes('--no-seed')) {
      console.log('Creating the template and sending the card to two numbers.');
      try {
        seed = await seedDemo(appUrl, mock.url);
      } catch (error) {
        console.error(`The sample traffic could not be created: ${error instanceof Error ? error.message : String(error)}`);
        if (tail.length > 0) console.error(`Last output of the app:\n${tail.map((line) => `  ${line}`).join('\n')}`);
        await cleanup();
        return 1;
      }
    }
    console.log(bannerText({ appPort, mockPort, production, ...(seed && { seed }) }));
    const result = await Promise.race([exited.then((code) => ({ ended: true as const, code })), signalled.then(() => ({ ended: false as const, code: 0 }))]);
    if (result.ended) {
      console.error(`The app stopped unexpectedly (exit code ${result.code}).`);
      await cleanup();
      return 1;
    }
    await cleanup();
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    await cleanup();
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await runDemo(process.argv.slice(2)));
}
