import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, AUTH_FILE, MOCK_PORT } from './support/env';

// The suite drives the offline demo (npm run demo:production): the console and the mock of Sent on fixed ports, with a clean temporary database for
// every run and no sample traffic. Nothing is sent and no secret is used.
//
// The full suite runs on Chrome (Chromium). Firefox and WebKit run a smoke subset only (E2E_GROUP=engines).
//
// Projects: chromium runs everything that does not change the account. phone is Chromium at 390 by 844 with touch. exclusive holds the tests that
// switch the RCS agent of the mock or make its next RCS attempt fail, which every other test would see, so it runs after the others.

// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
// E2E_GROUP=browsers runs the browser projects, E2E_GROUP=exclusive the tests that change what every other test sees. Both together is the default.
// E2E_GROUP=engines runs only the smoke subset on Firefox, WebKit and WebKit with an iPhone 13 profile (npx playwright install firefox webkit).
// E2E_GROUP=engine runs the whole suite, the specs of the chromium and phone projects and the exclusive ones, on the browser that E2E_ENGINE names:
// firefox, webkit or webkit-iphone. On a Mac, Firefox starts only with CFFIXED_USER_HOME set to an empty temporary folder.
const GROUP = process.env.E2E_GROUP ?? 'all';
const ENGINE = process.env.E2E_ENGINE ?? 'firefox';
const ENGINES = { firefox: devices['Desktop Firefox'], webkit: devices['Desktop Safari'], 'webkit-iphone': devices['iPhone 13'] } as const;
const engine = ENGINES[ENGINE as keyof typeof ENGINES] ?? ENGINES.firefox;
const ci = Boolean(process.env.CI);
const session = { storageState: AUTH_FILE };

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: true,
  forbidOnly: ci,
  // The engine smoke job does not retry: a test that fails there fails the job, so a flake cannot hide.
  retries: ci && GROUP !== 'engines' && GROUP !== 'engine' ? 1 : 0,
  workers: ci ? 3 : undefined,
  reporter: ci ? [['github'], ['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]] : [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000 * factor,
    navigationTimeout: 30_000 * factor,
  },
  webServer: {
    command: process.env.E2E_SKIP_BUILD ? 'npx tsx scripts/demo.ts --production --no-seed' : 'npm run demo:production -- --no-seed',
    cwd: '..',
    env: { DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT) },
    wait: { stdout: /The demo is running\./ },
    timeout: 5 * 60_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    ...(GROUP === 'engine'
      ? [
          { name: `${ENGINE}-full`, use: { ...engine, ...session }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.smoke\.spec\.ts/, ...(ENGINE === 'webkit-iphone' ? [] : [/\.phone\.spec\.ts/])], dependencies: ['setup'] },
          { name: `${ENGINE}-exclusive`, use: { ...engine, ...session }, testMatch: /\.exclusive\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: [`${ENGINE}-full`] },
        ]
      : []),
    ...(GROUP === 'exclusive' || GROUP === 'engines' || GROUP === 'engine'
      ? []
      : [
          { name: 'chromium', use: { ...devices['Desktop Chrome'], ...session }, testIgnore: [/auth\.setup\.ts/, /\.exclusive\.spec\.ts/, /\.phone\.spec\.ts/, /\.smoke\.spec\.ts/], dependencies: ['setup'] },
          { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, ...session }, testMatch: /\.phone\.spec\.ts/, dependencies: ['setup'] },
        ]),
    ...(GROUP === 'browsers' || GROUP === 'engines' || GROUP === 'engine'
      ? []
      : [{ name: 'exclusive', use: { ...devices['Desktop Chrome'], ...session }, testMatch: /\.exclusive\.spec\.ts/, fullyParallel: false, workers: 1, dependencies: GROUP === 'all' ? ['chromium', 'phone'] : ['setup'] }]),
    ...(GROUP === 'engines'
      ? [
          // WebKit with an iPhone 13 profile approximates Safari on iOS. It is not a real iPhone.
          { name: 'firefox', use: { ...devices['Desktop Firefox'], ...session }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit', use: { ...devices['Desktop Safari'], ...session }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
          { name: 'webkit-iphone', use: { ...devices['iPhone 13'], ...session }, testMatch: /\.smoke\.spec\.ts/, dependencies: ['setup'] },
        ]
      : []),
  ],
});
