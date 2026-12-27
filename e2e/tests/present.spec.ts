import { expect, test } from '../support/test';
import { openConsole } from '../support/ui';

// The presentation view (?view=present) is the one the README screenshots and the GIF show. The developer view is the default and keeps the test
// controls.
test.describe('the presentation view', () => {
  test.beforeEach(async ({ page }) => {
    await openConsole(page, 'present');
  });

  test('the header names the business, and nothing above the fold calls the page a demo, a mock or a simulation', async ({ page }) => {
    await expect(page.locator('.brand .name')).toHaveText('Harbor Coffee Roasters');
    const seen = await page.locator('header, main').allInnerTexts();
    expect(seen.join(' ')).not.toMatch(/mock|simulated|demo|developer|sandbox/i);
    await expect(page).toHaveTitle(/^Compose and send/);
  });

  test('the developer tools are not shown', async ({ page }) => {
    await expect(page.getByTestId('devtools')).toHaveCount(0);
    await expect(page.getByText('Developer tools')).toHaveCount(0);
  });

  test('the one quiet line about the local stand in sits below the first screen, at desktop and phone size', async ({ page }) => {
    const line = page.getByText('Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.');
    await expect(line).toBeVisible();
    for (const [width, height] of [[1280, 800], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      expect((await line.boundingBox())?.y ?? 0).toBeGreaterThanOrEqual(height);
    }
    await expect(page.getByRole('link', { name: 'Developer view' })).toHaveAttribute('href', '/');
  });

  test('the developer view keeps the test controls in an open block and links to the presentation view', async ({ page }) => {
    await openConsole(page, 'dev');
    await expect(page.getByTestId('devtools')).toHaveAttribute('open', '');
    await expect(page.getByRole('button', { name: 'Fail the next RCS attempt' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Presentation view' })).toHaveAttribute('href', '/?view=present');
  });
});
