// The only file that imports the Sent SDK. The rest of the library talks to the `Sent` interface, so a test can hand it a fake and the offline mock
// can stand in for the API by changing SENT_BASE_URL.
//
// The calls it makes:
//   GET  /v3/channels         the RCS agent and the SMS markets of the account
//   GET  /v3/contacts?phone=  the channels Sent lists for one number
//   POST /v3/templates        the template a card or a carousel composes into, with an Idempotency-Key
//   GET  /v3/templates/{id}   the review status of that template, per channel
//   POST /v3/messages         the send, with an Idempotency-Key, and channel left out for automatic SMS fallback
//   GET  /v3/messages/{id}    the status, the channel and the price of one message
//   GET  /v3/me               the account id the webhook events carry
//
// With a sender profile configured every request carries its id as x-profile-id.

import SentDm from '@sentdm/sentdm';
import { type Capability, parseChannels, parseContact, type Recipient, UNKNOWN_RECIPIENT } from './capability.ts';
import type { SendRequest, TemplatePayload } from './compose.ts';
import { SentApiError } from './errors.ts';

export interface SendResponse {
  status: string;
  templateId: string | null;
  recipients: { messageId: string; to: string; channel: string | null; body: string | null }[];
  requestId: string | null;
}

export interface TemplateView {
  id: string;
  status: string;
  // The channels the template is approved on, from the review of each channel. The `channels` list of the response is not this: it names every channel
  // the content could serve, whatever its review says.
  channels: string[];
  // The channels Sent did not approve and said so for, with what it said. Present when the response reports the review of each channel.
  declined?: Record<string, { status: string; reason: string | null }>;
}

export interface MessageView {
  id: string;
  status: string;
  channel: string;
  body: string | null;
  price: number | null;
  activeContactPrice: number | null;
  reasonCode: string | null;
  reason: string | null;
}

export interface Sent {
  me(): Promise<{ id: string; name: string | null }>;
  channels(): Promise<Capability>;
  contact(phone: string): Promise<Recipient>;
  createTemplate(payload: TemplatePayload, input: { idempotencyKey: string; sandbox: boolean }): Promise<TemplateView>;
  getTemplate(id: string): Promise<TemplateView>;
  send(request: SendRequest, idempotencyKey: string): Promise<SendResponse>;
  getMessage(id: string): Promise<MessageView>;
}

const asString = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

// Sent says whether a channel can send in `versions[].channels[]`: `{ channel, status, live, reason }` for each channel of each revision
// (https://docs.sent.dm/start/concepts/template-versions). The top level `channels` list cannot say it: on the account this was tried against, a template that
// SMS approved, WhatsApp rejected and RCS never reviewed listed all four. A channel can send when one of its legs is APPROVED and live, and it is declined when
// no leg is and its newest leg was rejected, paused, disabled or revoked. A response with no review of the channels is read from its `channels` list.
const DECLINED_LEGS = ['REJECTED', 'PAUSED', 'DISABLED', 'REVOKED'];
function reviewOfLegs(template: unknown): { channels: string[]; declined: Record<string, { status: string; reason: string | null }> } | null {
  const versions = (template as { versions?: unknown } | null | undefined)?.versions;
  if (!Array.isArray(versions)) return null;
  const approved: string[] = [];
  const newest = new Map<string, { status: string; reason: string | null }>();
  let seen = false;
  for (const version of versions) {
    const legs = (version as { channels?: unknown } | null)?.channels;
    if (!Array.isArray(legs)) continue;
    for (const leg of legs as { channel?: unknown; status?: unknown; live?: unknown; reason?: unknown }[]) {
      const channel = asString(leg?.channel)?.toLowerCase();
      const status = asString(leg?.status)?.toUpperCase();
      if (!channel || !status) continue;
      seen = true;
      if (status === 'APPROVED' && leg.live !== false && !approved.includes(channel)) approved.push(channel);
      if (!newest.has(channel)) newest.set(channel, { status, reason: asString(leg.reason) });
    }
  }
  if (!seen) return null;
  const declined: Record<string, { status: string; reason: string | null }> = {};
  for (const [channel, leg] of newest) if (!approved.includes(channel) && DECLINED_LEGS.includes(leg.status)) declined[channel] = leg;
  return { channels: approved, declined };
}

// The SDK's error classes, mapped to one error with what the callers need to decide: whether to wait, whether to stop, whether the outcome is unknown.
export function toSentError(error: unknown): SentApiError {
  if (error instanceof SentApiError) return error;
  if (error instanceof SentDm.APIConnectionError) return new SentApiError(0, 'Could not reach Sent. Check the network connection.', { uncertain: true });
  if (error instanceof SentDm.APIError) {
    const body = (error.error ?? {}) as { error?: { code?: string; message?: string; details?: Record<string, string[]> }; meta?: { request_id?: string } };
    const details = Object.entries(body.error?.details ?? {}).flatMap(([field, list]) => (Array.isArray(list) ? list.map((item) => `${field}: ${item}`) : []));
    const reason = [body.error?.message, ...details].filter((part): part is string => typeof part === 'string' && part.trim() !== '').join('. ');
    const status = error.status ?? 0;
    const retryAfter = Number(error.headers?.get('retry-after') ?? '');
    return new SentApiError(status, reason || `Sent returned an error (${status}).`, {
      code: body.error?.code,
      requestId: body.meta?.request_id,
      retryAfterSeconds: Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 300 ? retryAfter : undefined,
      uncertain: status === 409 || status >= 500,
    });
  }
  return new SentApiError(0, error instanceof Error ? error.message : String(error), { uncertain: true });
}

export interface SentOptions {
  // Sender profile of the organization, sent as x-profile-id.
  profileId?: string;
}

export function createSent(client: SentDm, options: SentOptions = {}): Sent {
  const profile = options.profileId ? { 'x-profile-id': options.profileId } : {};

  async function call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw toSentError(error);
    }
  }

  const viewOfTemplate = (template: { id?: string | null; status?: string | null; channels?: string[] | null } | null | undefined, fallbackId: string): TemplateView => {
    const status = (template?.status ?? 'DRAFT').toUpperCase();
    const reviewed = reviewOfLegs(template);
    return { id: template?.id ?? fallbackId, status, ...(reviewed ?? { channels: (template?.channels ?? []).map((channel) => channel.toLowerCase()) }) };
  };

  return {
    me: () =>
      call(async () => {
        const response = await client.me.retrieve(profile);
        return { id: (response.data?.id ?? '').toLowerCase(), name: response.data?.name ?? null };
      }),

    channels: () =>
      call(async () => {
        const response = await client.channels.list(profile);
        return parseChannels(response.data);
      }),

    // A number Sent has no contact for answers 404 RESOURCE_001. That is not an error here: Sent learns the number's channels when it first meets it.
    contact: (phone) =>
      call(async () => {
        try {
          const page = await client.contacts.list({ phone, ...profile });
          const found = page.data.contacts?.[0];
          return found ? parseContact(found) : UNKNOWN_RECIPIENT;
        } catch (error) {
          if (error instanceof SentDm.NotFoundError) return UNKNOWN_RECIPIENT;
          throw error;
        }
      }),

    createTemplate: (payload, input) =>
      call(async () => {
        // The SDK types ask for every field of every button type. The docs list the fields per type (a URL button holds text, urlType and url), so the
        // payload keeps to those and is passed as the SDK's own type here.
        const body = { ...payload, sandbox: input.sandbox, 'Idempotency-Key': input.idempotencyKey, ...profile } as unknown as Parameters<typeof client.templates.create>[0];
        const response = await client.templates.create(body);
        return viewOfTemplate(response.data, '');
      }),

    getTemplate: (id) =>
      call(async () => {
        const response = await client.templates.retrieve(id, profile);
        return viewOfTemplate(response.data, id);
      }),

    send: (request, idempotencyKey) =>
      call(async () => {
        const response = await client.messages.send({ ...request, 'Idempotency-Key': idempotencyKey, ...profile });
        const data = response.data;
        return {
          status: data?.status ?? 'QUEUED',
          templateId: data?.template_id ?? null,
          recipients: (data?.recipients ?? []).flatMap((recipient) => (recipient.message_id ? [{ messageId: recipient.message_id, to: recipient.to ?? '', channel: recipient.channel ?? null, body: recipient.body ?? null }] : [])),
          requestId: asString(response.meta?.request_id),
        };
      }),

    getMessage: (id) =>
      call(async () => {
        const response = await client.messages.retrieveStatus(id, profile);
        const data = response.data;
        return {
          id: data?.id ?? id,
          status: (data?.status ?? '').toUpperCase(),
          channel: (data?.channel ?? 'auto').toLowerCase(),
          body: data?.message_body?.content ?? null,
          price: typeof data?.price === 'number' ? data.price : null,
          activeContactPrice: typeof data?.active_contact_price === 'number' ? data.active_contact_price : null,
          reasonCode: data?.reason_code ?? null,
          reason: data?.reason ?? null,
        };
      }),
  };
}
