import { setTimeout as delay } from 'node:timers/promises';
import { reminderCard } from '../src/examples.ts';
import { NO_RCS_NUMBER, RCS_NUMBER } from './mock-sent';

// The passphrase of the console in the offline demo. It is a sample value for this demo, not a secret.
export const DEMO_PASSPHRASE = 'harbor-demo-passphrase';

export interface SeedSummary {
  template: string;
  rcs: { to: string; channel: string; status: string };
  fallback: { to: string; channel: string; status: string };
  reply: string;
}

interface Row {
  to: string;
  route: string;
  channel: string;
  status: string;
}

// Adds a little traffic through the app's own API, the way a person would: signs in, creates the template, waits for its approval, sends the card to a
// number that has an RCS handset and to one that has not, and answers the first with a tap on a chip.
export async function seedDemo(appUrl: string, mockUrl: string): Promise<SeedSummary> {
  let cookie = '';
  const call = async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const response = await fetch(`${appUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...(cookie && { cookie }), origin: appUrl },
      ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
    });
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0] as string;
    if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path} answered ${response.status}: ${await response.text()}`);
    return (await response.json()) as T;
  };

  await call('/api/session/login', { method: 'POST', body: { passphrase: DEMO_PASSPHRASE } });
  const template = await call<{ id: string }>('/api/templates', { method: 'POST', body: { definition: reminderCard } });
  const until = async <T>(read: () => Promise<T | null>, what: string): Promise<T> => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = await read();
      if (found) return found;
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  await until(async () => (await call<{ templates: { id: string; ready: boolean }[] }>('/api/state')).templates.find((t) => t.id === template.id && t.ready) ?? null, 'the template to be approved');

  for (const to of [RCS_NUMBER, NO_RCS_NUMBER]) await call('/api/sends', { method: 'POST', body: { requestId: crypto.randomUUID(), templateId: template.id, to, mode: 'auto' } });
  const rows = await until(async () => {
    const state = (await call<{ timeline: Row[] }>('/api/state')).timeline;
    return state.length >= 2 && state.every((row) => row.status === 'DELIVERED') ? state : null;
  }, 'both messages to be delivered');
  const rowOf = (to: string) => rows.find((row) => row.to === to) as Row;

  await fetch(`${mockUrl}/__mock/inbound`, { method: 'POST', body: JSON.stringify({ from: RCS_NUMBER, text: 'Confirm', channel: 'rcs' }) });
  await until(async () => ((await call<{ replies: unknown[] }>('/api/state')).replies.length > 0 ? true : null), 'the reply');

  return {
    template: reminderCard.name,
    rcs: { to: RCS_NUMBER, channel: rowOf(RCS_NUMBER).channel, status: rowOf(RCS_NUMBER).status },
    fallback: { to: NO_RCS_NUMBER, channel: rowOf(NO_RCS_NUMBER).channel, status: rowOf(NO_RCS_NUMBER).status },
    reply: 'Confirm',
  };
}
