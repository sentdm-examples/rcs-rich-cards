import { MOCK_URL } from './env';

// The control routes of the offline mock of Sent (see the top of scripts/mock-sent.ts). They are the phone and the account of the demo, so a test can
// switch the RCS agent or answer as the recipient.
const post = async (path: string, body: unknown = {}) => {
  const response = await fetch(`${MOCK_URL}/__mock/${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
};

export const setAgent = (rcs: 'capable' | 'unavailable') => post('mode', { rcs });
// Whether the mock posts message.charged, as Sent does only for a webhook that names `charged`.
export const setChargeEvents = (events: boolean) => post('charges', { events });
export const failNextRcs = () => post('reroute', { times: 1 });
export const reply = (from: string, text: string, channel: 'rcs' | 'sms' = 'rcs', extra: Record<string, unknown> = {}) => post('inbound', { from, text, channel, ...extra });
export const setNumber = (phone: string, rcs: boolean) => post('numbers', { phone, rcs });
export const clearFaults = () => post('faults', { clear: true });
export const fault = (body: Record<string, unknown>) => post('faults', body);
export const mockState = async () => (await (await fetch(`${MOCK_URL}/__mock/state`)).json()) as { rcs: string; messages: { id: string; phone: string; channel: string; status: string; body: string | null; price: number | null }[]; deliveries: { status: number; event: string }[] };
export const mockRequests = async () => (await (await fetch(`${MOCK_URL}/__mock/requests`)).json()) as { method: string; path: string; headers: Record<string, string>; body: unknown; status: number }[];
// The id the mock gave a template, found by its name, for the control route that posts a review decision.
export const templateIdOf = async (name: string) => (await (await fetch(`${MOCK_URL}/__mock/state`)).json()).templates.find((template: { name: string }) => template.name === name)?.id as string;
export const decide = (templateId: string, channel: string, status: string, reason?: string) => post('template', { templateId, channel, status, ...(reason && { reason }) });
