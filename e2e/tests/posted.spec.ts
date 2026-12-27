import type { Page } from '@playwright/test';
import { NO_RCS_NUMBER, within } from '../support/env';
import { mockRequests, mockState } from '../support/mock';
import { expect, test } from '../support/test';
import { createApprovedTemplate, entryFor, type Example, fillRecipient, loadExample, openConsole } from '../support/ui';

// What the preview shows is what the console posts to Sent and what Sent delivers: the header, the footer and the chips of the preview are the ones of the
// posted template, the SMS preview is the text delivered as SMS and the RCS preview is the text delivered as RCS. The request body block is the posted body.
const field = (page: Page, label: string) => page.getByLabel(label, { exact: true });

interface Shape {
  key: string;
  example: Example;
  values?: Record<string, string>;
  custom?: (page: Page) => Promise<void>;
}
const shapes: Shape[] = [
  { key: 'shipped', example: 'Order shipped card', values: { firstName: 'Ana', orderNumber: '#9', arrivalDate: 'Friday' } },
  { key: 'reminder', example: 'Tasting reminder card' },
  { key: 'roasts', example: 'Weekly roasts carousel' },
  {
    key: 'card with five actions and a picture',
    example: 'Order shipped card',
    values: { firstName: 'Zoë', orderNumber: '#77', arrivalDate: 'Monday' },
    custom: async (page) => {
      await page.getByText('Card picture (optional)').click();
      await field(page, 'Card picture address').fill('https://example.com/img/a.png');
      await field(page, 'Card picture description').fill('A parcel');
      for (const [i, label, word] of [[4, 'Cancel order', 'CANCELORDER'], [5, 'Ask us', 'ASK']] as const) {
        await page.getByRole('button', { name: 'Add an action' }).click();
        await field(page, `Action ${i} label`).fill(label);
        await field(page, `Action ${i} reply word for SMS`).fill(word);
      }
    },
  },
  {
    key: 'carousel with a link, a call and five cards',
    example: 'Weekly roasts carousel',
    values: { firstName: 'Lee' },
    custom: async (page) => {
      await page.getByLabel('Card 2 action type').selectOption('url');
      await field(page, 'Card 2 action link').fill('https://example.com/colombia');
      await page.getByLabel('Card 3 action type').selectOption('call');
      await field(page, 'Card 3 action number').fill('+12125550177');
      for (const [n, title, description, label] of [[4, 'Kenya AA', 'Bright and juicy with blackcurrant notes.', 'Order Kenya'], [5, 'Brazil Santos', 'Nutty and mellow.', 'Order Brazil']] as const) {
        await page.getByRole('button', { name: 'Add a card' }).click();
        await field(page, `Card ${n} title`).fill(title);
        await field(page, `Card ${n} description`).fill(description);
        await page.getByRole('button', { name: `Add an action to card ${n}` }).click();
        await field(page, `Card ${n} action label`).fill(label);
      }
      await field(page, 'Footer').fill('Harbor Coffee, every Thursday');
    },
  },
];

const routes = [
  { who: 'a number with RCS, automatic', number: null, mode: 'auto', channel: 'rcs', label: 'RCS' },
  { who: 'a number without RCS, automatic', number: NO_RCS_NUMBER, mode: 'auto', channel: 'sms', label: 'SMS fallback' },
  { who: 'a number with RCS, SMS only', number: null, mode: 'sms', channel: 'sms', label: 'SMS' },
] as const;

for (const shape of shapes) {
  for (const route of routes) {
    test(`${shape.key}, to ${route.who}: the preview is what is posted and delivered`, async ({ page, phone }) => {
      const to = route.number ?? phone;
      const name = `Posted ${shape.key} ${route.mode} ${to} ${Math.random().toString(36).slice(2, 7)}`;
      await openConsole(page);
      await loadExample(page, shape.example);
      await shape.custom?.(page);
      await page.getByLabel('Template name').fill(name);
      for (const [key, value] of Object.entries(shape.values ?? {})) await field(page, `Value for ${key}`).fill(value);
      await expect(page.getByTestId('issues-summary')).toHaveText(/^0 errors/);
      const preview = {
        header: await page.getByTestId('rcs-header').textContent(),
        text: await page.getByTestId('rcs-text').textContent(),
        footer: await page.getByTestId('rcs-footer').textContent().catch(() => null),
        chips: await page.getByTestId('chip').evaluateAll((items) => items.map((item) => (item.firstChild?.textContent ?? '').trim())),
        sms: await page.getByTestId('sms-text').textContent(),
      };
      await page.getByText('Template request body').click();
      const shown = JSON.parse((await page.getByTestId('payload').textContent()) ?? '{}');
      await createApprovedTemplate(page);
      await fillRecipient(page, to, route.mode);
      await page.getByTestId('send').click();
      const row = entryFor(page, to).filter({ hasText: name });
      await expect(row.getByTestId('status')).toHaveText('DELIVERED', within(30_000));
      await expect(row.getByTestId('route')).toHaveText(route.label);

      const requests = await mockRequests();
      const template = requests.find((request) => request.method === 'POST' && request.path === '/v3/templates' && (request.body as { name?: string })?.name === name);
      expect(template, 'the template was posted').toBeTruthy();
      const posted = template?.body as { name: string; category: string; definition: { header?: { template: string }; footer?: { template: string }; buttons?: { props: { text: string } }[] } };
      expect(posted.definition).toEqual(shown.definition);
      expect(posted.name).toBe(shown.name);
      expect(posted.definition.header?.template ?? '').toBe(preview.header ?? '');
      expect(posted.definition.footer?.template ?? null).toBe(preview.footer);
      const chips = (posted.definition.buttons ?? []).map((button) => button.props.text.slice(0, 25));
      expect(chips).toEqual(preview.chips);
      expect(chips.length).toBeLessThanOrEqual(4);

      const state = await mockState();
      const stored = (state as unknown as { templates: { id: string; name: string }[] }).templates.find((entry) => entry.name === name);
      const send = requests.filter((request) => request.method === 'POST' && request.path === '/v3/messages' && JSON.stringify((request.body as { to: string[] }).to) === JSON.stringify([to])).pop();
      const body = send?.body as { template: { id: string; parameters: Record<string, string> }; channel?: string[]; sandbox?: boolean };
      expect(body.template.id).toBe(stored?.id);
      if (route.mode === 'auto') expect(body.channel).toBeUndefined();
      if (route.mode === 'sms') expect(body.channel).toEqual(['sms']);
      expect(body.sandbox).toBeUndefined();
      expect(send?.headers['idempotency-key']).toMatch(/^[\w-]{8,255}$/);
      for (const [key, value] of Object.entries(shape.values ?? { firstName: 'Maya' })) expect(body.template.parameters[key]).toBe(value);

      const message = state.messages.filter((entry) => entry.phone === to && (entry as unknown as { template_name: string }).template_name === name).pop();
      expect(message?.channel).toBe(route.channel);
      expect(message?.body).toBe(route.channel === 'rcs' ? preview.text : preview.sms);
      expect(message?.body ?? '').not.toContain('{{');
      await row.getByText('Text delivered').click();
      expect(await row.getByTestId('delivered-text').textContent()).toBe(message?.body);
    });
  }
}
