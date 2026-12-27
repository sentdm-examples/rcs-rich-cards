import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { BASE_URL, freshNumber } from './env';

// What a page may do without failing the test: nothing. A console error, an uncaught error, a failed request of the app and an answer of 500 or more
// all count. A test that causes one on purpose says so with `allow`.
export interface Problems {
  allow(pattern: RegExp): void;
  record(message: string): void;
  list(): string[];
}

export function watch(page: Page, record: (message: string) => void) {
  page.on('console', (message) => {
    // The browser also logs every 4xx answer of a fetch as an error. The response listener below decides which answers matter.
    if (message.type() === 'error' && !/^Failed to load resource/.test(message.text())) record(`console error: ${message.text()}`);
  });
  page.on('pageerror', (error) => record(`uncaught error: ${error.message}`));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== BASE_URL) return;
    const status = response.status();
    if (status >= 500) record(`HTTP ${status} ${url.pathname}`);
    else if (status === 404 && !url.pathname.startsWith('/api/')) record(`HTTP 404 ${url.pathname}`);
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    // A navigation or a poll that the page itself cancels is not a failure.
    if (url.origin === BASE_URL && !/ERR_ABORTED|cancelled|aborted/i.test(request.failure()?.errorText ?? '')) record(`request failed ${url.pathname}: ${request.failure()?.errorText}`);
  });
}

interface Fixtures {
  problems: Problems;
  // A fictional number that no other test of this run uses.
  phone: string;
  // A signed out browser, watched like the others.
  signedOut: () => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  problems: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from its first argument, and this one needs none
    async ({}, use) => {
      const allowed: RegExp[] = [];
      const found: string[] = [];
      const list = () => found.filter((entry) => !allowed.some((pattern) => pattern.test(entry)));
      await use({ allow: (pattern) => void allowed.push(pattern), record: (message) => void found.push(message), list });
      expect(list(), 'console errors, uncaught errors and server errors the pages produced').toEqual([]);
    },
    { auto: true },
  ],

  // The page of every test is signed in with the session of auth.setup.ts and watched for problems.
  page: async ({ page, problems }, use) => {
    watch(page, problems.record);
    await use(page);
  },

  // biome-ignore lint/correctness/noEmptyPattern: this fixture needs no other fixture
  phone: async ({}, use, testInfo) => {
    await use(freshNumber(testInfo.workerIndex));
  },

  signedOut: async ({ browser, problems, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] }, viewport, isMobile, hasTouch, deviceScaleFactor, userAgent, colorScheme });
      contexts.push(context);
      const page = await context.newPage();
      watch(page, problems.record);
      return page;
    });
    for (const context of contexts) await context.close();
  },
});

export { expect };
