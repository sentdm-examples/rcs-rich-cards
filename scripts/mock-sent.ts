import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { signPayload } from '../src/signature.ts';

// A local stand in for the Sent API, for development only. It is not Sent: nothing is delivered to a phone, the answers are sample data and the state
// lives in memory until the process stops. It serves what this app calls, with the v3 envelopes and the field names of the Sent docs and of read only
// calls to a live account, and it posts signed webhooks to MOCK_WEBHOOK_URL.
//
//   GET  /v3/me                       the organization the key belongs to
//   GET  /v3/channels                 the RCS agent (null when none) and one SMS market
//   GET  /v3/contacts?phone=          404 until a number has been sent to, then its channels
//   POST /v3/templates                checks the definition against the rules of the template reference, then approves it a moment later
//   GET  /v3/templates/:id
//   POST /v3/messages                 202 with a message id per recipient and channel, an Idempotency-Key replay, then the status events
//   GET  /v3/messages/:id
//
// The two modes of the RCS agent decide what a send does. `capable`: the account has an active RCS agent, and automatic routing tries RCS first and
// falls back to SMS for a number without an RCS handset. `unavailable`: GET /v3/channels reports `rcs: null` and every message goes out as SMS.
//
// Control routes for tests and for trying the app (not part of Sent):
//   POST /__mock/mode                 {rcs: 'capable' | 'unavailable'}
//   POST /__mock/numbers              {phone, rcs: boolean} lists RCS or not for a number
//   POST /__mock/inbound              a message from a contact, with its signed webhook {from, text, channel, duplicate, deliver}
//   POST /__mock/reroute              the next RCS attempt fails and Sent reroutes the message to SMS under the same message id
//   POST /__mock/status               {messageId, status, channel, reasonCode, reason} sets a status and posts its event
//   POST /__mock/faults               {api: 'messages', status, times, delayMs, retryAfterSeconds} fails or delays the next requests, {webhookStatus, times}
//   POST /__mock/template             {templateId, channel, status} posts a template event for one leg
//   POST /__mock/charges              {events: boolean} whether message.charged is posted. Sent posts it only to a webhook that names `charged`; the price is on GET /v3/messages/{id} either way
//   POST /__mock/clear                forget messages, templates and contacts
//   GET  /__mock/state, /__mock/requests, /__mock/health
//
// Where it differs from Sent on purpose: webhooks are posted once and never retried, a send to an unknown number creates the contact, and the prices
// are sample figures.

export const MOCK_API_KEY = 'mock-api-key-for-the-offline-demo';
export const MOCK_ACCOUNT_ID = '0d6b1f3e-5a2c-4e8b-9c47-3f1a2b6d8e10';
export const MOCK_ORG_NAME = 'Harbor Coffee Roasters';
export const MOCK_RCS_AGENT_ID = '5b8e2f61-7a4c-4d39-9e0b-6c1d3a7f2b84';
export const MOCK_SMS_NUMBER = '+12125550100';
// A number the mock lists RCS for, and a number it does not.
export const RCS_NUMBER = '+12125550142';
export const NO_RCS_NUMBER = '+12125550143';
const DEFAULT_PORT = 4010;
const DEFAULT_WEBHOOK_URL = 'http://127.0.0.1:3000/webhooks/sent';
const HOST = '127.0.0.1';
const E164 = /^\+[1-9]\d{6,14}$/;
const OPT_OUT_KEYWORDS = new Set(['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END']);
const OPT_IN_KEYWORDS = new Set(['START', 'UNSTOP', 'SUBSCRIBE']);
const STATUSES = new Set(['QUEUED', 'ROUTED', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SCHEDULED', 'CANCELLED', 'FILTERED', 'BLOCKED']);
const TEMPLATE_CHANNELS = ['sms', 'rcs', 'mms'];
// Sample figures in USD, so that the console has a price to show. Sent's own rates are not published.
const SAMPLE_PRICE: Record<string, number> = { rcs: 0.0125, sms: 0.0079 };

export type RcsMode = 'capable' | 'unavailable';

export interface MockOptions {
  port: number;
  webhookUrl: string;
  webhookSecret: string;
  apiKey: string;
  accountId: string;
  rcs: RcsMode;
  // How long the status events are spaced apart.
  deliveryDelayMs: number;
  // How long the review of a template takes on SMS. RCS and MMS are decided twice as late. A real review takes a minute or more, so a longer delay shows the
  // time in which a template exists and may not be sent.
  reviewDelayMs: number;
  // Whether message.charged is posted. Sent posts it only to a webhook that subscribes to it (it is opt in), and a message carries its price on GET either way.
  chargeEvents: boolean;
  now: () => number;
}

interface MockTemplate {
  id: string;
  customer_id: string;
  name: string;
  slug: string;
  category: string;
  language: string;
  status: string;
  // The channels Sent has approved the template on. GET answers with every channel the content could serve, as Sent does, and with the review of each in `versions`.
  channels: string[];
  // What Sent said about a channel that it did not approve, by channel.
  legs: Record<string, { status: string; reason: string | null }>;
  variables: string[];
  definition: TemplateDefinition;
  created_at: string;
  updated_at: string;
  is_published: boolean;
}

interface TemplateDefinition {
  header?: { type?: string; template: string; variables?: { id: number; name: string }[] };
  body: { multiChannel?: Text; rcs?: Text; sms?: Text; whatsapp?: Text };
  footer?: { type?: string; template: string };
  buttons?: { id?: number; type: string; props: Record<string, unknown> }[];
}
interface Text {
  type?: string;
  template: string;
  variables?: { id: number; name: string; type: string; props?: Record<string, unknown> }[];
}

interface MockContact {
  id: string;
  customer_id: string;
  phone_number: string;
  format_e164: string;
  format_international: string;
  format_national: string;
  format_rfc: string;
  country_code: string;
  region_code: string;
  available_channels: string;
  default_channel: string;
  opt_out: boolean;
  is_inherited: boolean;
  created_at: string;
  updated_at: string | null;
}

export interface MockMessage {
  id: string;
  customer_id: string;
  contact_id: string;
  phone: string;
  template_id: string | null;
  template_name: string | null;
  // sent while automatic routing has not chosen, otherwise sms or rcs.
  channel: string;
  pinned: string | null;
  direction: 'INBOUND' | 'OUTBOUND';
  status: string;
  body: string | null;
  price: number | null;
  reason_code: string | null;
  reason: string | null;
  created_at: string;
}

interface Delivery {
  eventId: string;
  event: string;
  status: number;
  attempt: number;
  faulted: boolean;
}

export interface MockState {
  rcs: RcsMode;
  messages: MockMessage[];
  contacts: MockContact[];
  templates: MockTemplate[];
  deliveries: Delivery[];
  requests: { method: string; path: string; headers: Record<string, string>; body: unknown; status: number }[];
}

export interface MockSent {
  server: Server;
  url: string;
  port: number;
  accountId: string;
  state: MockState;
  close(): Promise<void>;
}

const meta = () => ({ request_id: `req_${randomBytes(5).toString('hex')}`, timestamp: new Date().toISOString(), version: 'v3' });
const envelope = (data: unknown) => ({ success: true, data, error: null, meta: meta() });

interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
const ok = (data: unknown, status = 200, headers?: Record<string, string>): Reply => ({ status, body: envelope(data), ...(headers && { headers }) });
const failure = (status: number, code: string, message: string, details?: Record<string, string[]>, headers?: Record<string, string>): Reply => ({
  status,
  body: { success: false, status, error: { code, message, ...(details && { details }), doc_url: 'https://docs.sent.dm/reference/api/error-catalog' }, meta: meta() },
  ...(headers && { headers }),
});
const control = (body: unknown, status = 200): Reply => ({ status, body });

const rec = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const microIso = (ms: number) => `${new Date(ms).toISOString().slice(0, 23)}000+00:00`;
const secondsIso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

async function readRaw(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    return rec(JSON.parse(text));
  } catch {
    return {};
  }
}

const EMOJI = /\p{Extended_Pictographic}/u;

// The rules of https://docs.sent.dm/reference/api/template-definition, written out again here and not imported from the app, so that a test of the app
// against this mock checks the app's payload against an independent reading of the docs. Returns the problems, keyed as `details` is.
export function checkDefinition(definition: TemplateDefinition, name: string | null): Record<string, string[]> {
  const problems: Record<string, string[]> = {};
  const add = (field: string, message: string) => {
    const list = problems[field] ?? [];
    list.push(message);
    problems[field] = list;
  };
  if (name && /^\s*sent_/i.test(name)) add('name', 'The sent_ prefix is reserved.');
  if (name && name.trim().length > 255) add('name', 'Name must be 255 characters or fewer.');
  const body = definition?.body;
  if (!body) {
    add('definition.body', 'A body is required.');
    return problems;
  }
  const hasPair = Boolean(body.sms) && Boolean(body.whatsapp);
  if (body.multiChannel && (body.sms || body.whatsapp)) add('definition.body', 'Body must have either multiChannel OR both sms and whatsapp channels (not both strategies). An rcs or mms body may accompany either, but cannot stand on its own.');
  else if (!body.multiChannel && !hasPair) add('definition.body', 'Body must have either multiChannel OR both sms and whatsapp channels (not both strategies). An rcs or mms body may accompany either, but cannot stand on its own.');
  for (const [key, limit] of [['multiChannel', 1024], ['sms', 1024], ['whatsapp', 1024], ['rcs', 3072]] as const) {
    const text = body[key];
    if (!text) continue;
    const path = `definition.body.${key}`;
    if (typeof text.template !== 'string' || text.template.trim() === '') add(path, 'Body text is required.');
    else {
      if (text.template.length > limit) add(path, `Body must be ${limit} characters or fewer.`);
      const placeholders = [...text.template.matchAll(/\{\{(\d+):(\w+)\}\}/g)];
      const all = [...text.template.matchAll(/\{\{[^}]*\}\}/g)];
      if (all.length !== placeholders.length || placeholders.some((p) => !['variable', 'link', 'media'].includes(p[2] as string))) add(path, "template contains a placeholder with an unsupported type. Placeholders must use 'variable', 'link', or 'media' (e.g. {{0:variable}}).");
      const ids = new Set(placeholders.map((p) => Number(p[1])));
      const declared = (text.variables ?? []).map((variable) => variable.id);
      if (new Set(declared).size !== declared.length) add(path, 'variables must have unique IDs');
      for (const id of ids) if (!declared.includes(id)) add(path, `Variable ${id} is used and not declared.`);
      for (const variable of text.variables ?? []) if (!variable.props || typeof variable.props.sample !== 'string' || variable.props.sample === '') add(path, `Variable ${variable.name} needs a sample.`);
      if (ids.size > 0) {
        const first = text.template.indexOf('{{');
        const last = text.template.lastIndexOf('}}') + 2;
        if (!/\p{L}/u.test(text.template.slice(0, first)) || !/\p{L}/u.test(text.template.slice(last))) add(path, 'Body needs at least one letter before the first variable and after the last.');
        const words = text.template.replace(/\{\{[^}]*\}\}/g, ' ').split(/\s+/).filter(Boolean).length;
        if (words < ids.size * 2 + 1) add(path, `Body needs at least ${ids.size * 2 + 1} words.`);
        if (/\{\{[^}]*\}\}\s*\{\{/.test(text.template)) add(path, 'No two variables adjacent with only whitespace between them.');
      }
      if (/^\n|\n$/.test(text.template) || /\n{3,}/.test(text.template) || / {5,}/.test(text.template)) add(path, 'Body whitespace rules: no leading or trailing newline, no more than two line breaks, no more than four spaces.');
    }
  }
  const header = definition.header;
  if (header) {
    if (header.template.length > 60) add('definition.header.template', 'Header must be 60 characters or fewer.');
    if (/[\r\n]/.test(header.template) || EMOJI.test(header.template) || /[*_~]/.test(header.template)) add('definition.header.template', 'Header must not contain newlines, emojis or formatting markup.');
    if ((header.variables ?? []).length > 1) add('definition.header.variables', 'A header holds 1 variable at most.');
  }
  if (definition.footer) {
    const footer = definition.footer.template;
    if (footer.length > 60) add('definition.footer.template', 'Footer must be 60 characters or fewer.');
    if (/\{\{/.test(footer) || /[\r\n]/.test(footer) || EMOJI.test(footer) || /[*_~]/.test(footer)) add('definition.footer.template', 'Footer must not contain variables, newlines, emojis or formatting markup.');
  }
  const buttons = definition.buttons ?? [];
  if (buttons.length > 10) add('definition.buttons', 'A template holds 10 buttons at most.');
  const ids = buttons.map((button) => button.id ?? 0);
  if (new Set(ids).size !== ids.length) add('definition.buttons', 'Button IDs must be unique.');
  const count = (type: string) => buttons.filter((button) => button.type === type).length;
  if (count('URL') > 2) add('definition.buttons', 'A template holds 2 URL buttons at most.');
  if (count('PHONE_NUMBER') > 1) add('definition.buttons', 'A template holds 1 PHONE_NUMBER button at most.');
  buttons.forEach((button, index) => {
    const path = `definition.buttons[${index}]`;
    if (!['QUICK_REPLY', 'URL', 'VOICE_CALL', 'PHONE_NUMBER', 'COPY_CODE'].includes(button.type)) add(path, 'Unknown button type.');
    const text = typeof button.props?.text === 'string' ? button.props.text : '';
    if (text === '') add(`${path}.props.text`, 'A button needs a label.');
    if (text.length > 25) add(`${path}.props.text`, 'A button label is 25 characters or fewer.');
    if (/\{\{/.test(text) || /[\r\n]/.test(text) || EMOJI.test(text) || /[*_~]/.test(text)) add(`${path}.props.text`, "Buttons can't have any variables, newlines, emojis, or formatting characters.");
    if (button.type === 'URL' && (typeof button.props.url !== 'string' || !/^https?:\/\//.test(button.props.url) || button.props.url.length > 2000)) add(`${path}.props.url`, 'A URL button needs an absolute address of 2000 characters or fewer.');
    if (button.type === 'PHONE_NUMBER' && (typeof button.props.phoneNumber !== 'string' || typeof button.props.countryCode !== 'string')) add(`${path}.props`, 'A PHONE_NUMBER button needs countryCode and phoneNumber.');
  });
  return problems;
}

function uuidFrom(name: string): string {
  const hex = createHash('sha1').update(name).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function formatsOf(phone: string) {
  const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(phone);
  if (us) return { international: `+1 ${us[1]}-${us[2]}-${us[3]}`, national: `(${us[1]}) ${us[2]}-${us[3]}`, rfc: `tel:+1-${us[1]}-${us[2]}-${us[3]}`, country: '1', region: 'US' };
  return { international: phone, national: phone, rfc: `tel:${phone}`, country: phone.slice(1, 3), region: 'ZZ' };
}

export function createMock(options: Partial<MockOptions> & { webhookSecret: string }): MockSent {
  const apiKey = options.apiKey ?? MOCK_API_KEY;
  const accountId = options.accountId ?? MOCK_ACCOUNT_ID;
  const spacing = options.deliveryDelayMs ?? 150;
  const review = options.reviewDelayMs ?? spacing * 2;
  let chargeEvents = options.chargeEvents ?? true;
  const clock = options.now ?? Date.now;

  const state: MockState = { rcs: options.rcs ?? 'capable', messages: [], contacts: [], templates: [], deliveries: [], requests: [] };
  const noRcs = new Set<string>([NO_RCS_NUMBER]);
  const replays = new Map<string, { fingerprint: string; reply: Reply }>();
  const timers = new Set<NodeJS.Timeout>();
  const apiFaults: { family: string; status: number | null; times: number; delayMs: number; retryAfterSeconds: number | null }[] = [];
  const webhookFault = { status: 503, times: 0 };
  let rerouteNext = 0;
  let chain: Promise<void> = Promise.resolve();

  const contactChannels = (phone: string) => (noRcs.has(phone) ? 'sms' : 'sms,rcs');

  function upsertContact(phone: string): MockContact {
    const found = state.contacts.find((contact) => contact.phone_number === phone);
    if (found) return found;
    const f = formatsOf(phone);
    const stamp = microIso(clock());
    const contact: MockContact = {
      id: uuidFrom(`contact:${phone}`),
      customer_id: accountId,
      phone_number: phone,
      format_e164: phone,
      format_international: f.international,
      format_national: f.national,
      format_rfc: f.rfc,
      country_code: f.country,
      region_code: f.region,
      available_channels: contactChannels(phone),
      default_channel: 'sms',
      opt_out: false,
      is_inherited: false,
      created_at: stamp,
      updated_at: null,
    };
    state.contacts.push(contact);
    return contact;
  }

  // ---- Webhooks. Deliveries go out one at a time in the order they were made, and are not retried.
  async function deliver(eventId: string, event: string, body: Record<string, unknown>) {
    if (!options.webhookUrl) return;
    const attempt = state.deliveries.filter((entry) => entry.eventId === eventId).length + 1;
    if (webhookFault.times > 0) {
      webhookFault.times -= 1;
      state.deliveries.push({ eventId, event, status: webhookFault.status, attempt, faulted: true });
      return;
    }
    const raw = JSON.stringify(body);
    const timestamp = String(Math.floor(clock() / 1000));
    let status = 0;
    try {
      const response = await fetch(options.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'webhook-id': eventId, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(raw, eventId, timestamp, options.webhookSecret) },
        body: raw,
        signal: AbortSignal.timeout(5000),
      });
      status = response.status;
      await response.arrayBuffer();
    } catch {
      status = 0;
    }
    state.deliveries.push({ eventId, event, status, attempt, faulted: false });
  }

  function emit(field: string, event: string, payload: Record<string, unknown>, eventId: string = randomUUID(), times = 1, afterMs = 0): string {
    const body = { field, event, timestamp: secondsIso(clock()), payload };
    for (let i = 0; i < times; i += 1) {
      chain = chain.then(async () => {
        if (afterMs > 0) await delay(afterMs);
        await deliver(eventId, event, body);
      });
    }
    return eventId;
  }

  function emitStatus(message: MockMessage, channel: string, afterMs = 0): string {
    const real = channel === 'sms' || channel === 'rcs';
    const payload = {
      updated_at: secondsIso(clock()),
      account_id: accountId,
      message_id: message.id,
      template_id: message.template_id,
      ...(message.template_name && { template_name: message.template_name }),
      outbound_number: message.phone,
      ...(channel === 'rcs' && { agent_id: MOCK_RCS_AGENT_ID }),
      message_status: message.status,
      channel,
      body: real && ['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(message.status) ? message.body : null,
      ...(message.reason_code && { reason_code: message.reason_code }),
      ...(message.reason && { reason: message.reason }),
    };
    return emit('message', `message.${message.status.toLowerCase()}`, payload, randomUUID(), 1, afterMs);
  }

  // A text of GSM-7 characters fits one segment up to 160 units and 153 units per segment after that (an extension character is 2 units). One
  // character outside GSM-7 makes the text UCS-2: 70 characters in one segment and 67 per segment after that.
  function smsSegments(text: string): number {
    const gsm = /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà\f^{}\\[~\]|€]*$/;
    if (!gsm.test(text)) return text.length <= 70 ? 1 : Math.ceil(text.length / 67);
    const units = [...text].reduce((sum, char) => sum + ('\f^{}\\[~]|€'.includes(char) ? 2 : 1), 0);
    return units <= 160 ? 1 : Math.ceil(units / 153);
  }

  function emitCharge(message: MockMessage, channel: string, afterMs: number) {
    const segments = channel === 'sms' ? smsSegments(message.body ?? '') : 1;
    const price = Math.round((SAMPLE_PRICE[channel] ?? 0) * segments * 1e6) / 1e6;
    message.price = (message.price ?? 0) + price;
    if (!chargeEvents) return;
    emit(
      'message',
      'message.charged',
      { updated_at: secondsIso(clock()), account_id: accountId, message_id: message.id, template_id: message.template_id, outbound_number: message.phone, message_status: 'DELIVERED', channel, body: message.body, price, currency: 'USD', segments, charge_id: randomUUID() },
      randomUUID(),
      1,
      afterMs,
    );
  }

  // ---- Templates
  const textOf = (template: MockTemplate, channel: 'rcs' | 'sms'): Text | undefined => (channel === 'rcs' ? (template.definition.body.rcs ?? template.definition.body.multiChannel) : (template.definition.body.multiChannel ?? template.definition.body.sms));

  function render(text: Text | undefined, parameters: Record<string, string>): string {
    if (!text) return '';
    return text.template.replace(/\{\{(\d+):\w+\}\}/g, (_whole, id: string) => {
      const variable = (text.variables ?? []).find((entry) => entry.id === Number(id));
      return (variable && parameters[variable.name]) ?? '';
    });
  }

  function createTemplate(body: Record<string, unknown>): Reply {
    const definition = rec(body.definition) as unknown as TemplateDefinition;
    const name = str(body.name);
    const problems = checkDefinition(definition, name);
    if (Object.keys(problems).length > 0) return failure(400, 'VALIDATION_001', 'The template definition is not valid.', problems);
    const stamp = microIso(clock());
    const id = randomUUID();
    const variables = [...new Set(Object.values(definition.body).flatMap((text) => (text?.variables ?? []).map((variable) => variable.name)))];
    const template: MockTemplate = {
      id,
      customer_id: accountId,
      name: name ?? `template ${state.templates.length + 1}`,
      slug: `new_template_${state.templates.length + 1}`,
      category: str(body.category) ?? 'UTILITY',
      language: str(body.language) ?? 'en_US',
      status: body.submit_for_review === true ? 'PENDING' : 'DRAFT',
      channels: [],
      legs: {},
      variables,
      definition,
      created_at: stamp,
      updated_at: stamp,
      is_published: false,
    };
    if (body.sandbox === true) return ok(templateData({ ...template, id, status: 'DRAFT' }), 201, { 'x-sandbox': 'true' });
    state.templates.push(template);
    if (template.status === 'PENDING') {
      emit('templates', 'templates.pending', { account_id: accountId, template_id: id, template_name: template.name, status: 'PENDING', language: template.language, category: template.category });
      for (const channel of TEMPLATE_CHANNELS) approve(template, channel, channel === 'sms' || options.reviewDelayMs === undefined ? review : review * 2);
    }
    return ok(templateData(template), 201);
  }

  // The template as Sent answers: `channels` lists every channel the content could serve whatever its review says, and `versions[].channels` holds the review
  // of each channel (https://docs.sent.dm/start/concepts/template-versions). Only an APPROVED leg that is live can send.
  function templateData(template: MockTemplate) {
    const legs = TEMPLATE_CHANNELS.map((channel) => {
      const approved = template.channels.includes(channel);
      const other = template.legs[channel];
      return { channel, status: approved ? 'APPROVED' : (other?.status ?? (template.status === 'DRAFT' ? 'DRAFT' : 'PENDING')), live: approved, reason: approved ? null : (other?.reason ?? null), updated_at: template.updated_at };
    });
    return { ...template, legs: undefined, channels: [...TEMPLATE_CHANNELS], versions: [{ version: 1, status: template.status, submitted_at: template.status === 'DRAFT' ? null : template.created_at, channels: legs }] };
  }

  function approve(template: MockTemplate, channel: string, afterMs: number) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!template.channels.includes(channel)) template.channels.push(channel);
      delete template.legs[channel];
      template.status = 'APPROVED';
      template.is_published = true;
      template.updated_at = microIso(clock());
      emit('templates', 'templates.approved', { account_id: accountId, template_id: template.id, template_name: template.name, status: 'APPROVED', language: template.language, category: template.category, channel });
    }, afterMs);
    timers.add(timer);
  }

  // ---- Messages
  function agentActive(): boolean {
    return state.rcs === 'capable';
  }

  function send(body: Record<string, unknown>, sandbox: boolean): Reply {
    const to = Array.isArray(body.to) ? body.to.map((entry) => String(entry)) : [];
    if (to.length === 0 || to.some((phone) => !E164.test(phone))) return failure(400, 'VALIDATION_002', 'Invalid phone number format', { to: ['Each recipient must be an E.164 number.'] });
    const channelList = Array.isArray(body.channel) ? body.channel.map((entry) => String(entry)) : [];
    if (channelList.some((channel) => !['sent', 'sms', 'rcs', 'whatsapp', 'mms'].includes(channel))) return failure(400, 'VALIDATION_006', 'Invalid enum value', { channel: ['Allowed values: sent, sms, whatsapp, rcs, mms'] });
    const template = rec(body.template);
    const text = str(body.text);
    if (!text && !str(template.id) && !str(template.name) && !str(template.slug)) return failure(400, 'VALIDATION_001', 'Supply text or template.', { request: ['Supply either text or template.'] });
    const found = str(template.id) ? state.templates.find((entry) => entry.id === template.id) : undefined;
    if (!sandbox && str(template.id) && !found) return failure(404, 'RESOURCE_001', 'Template not found');
    if (found && !sandbox) {
      if (found.channels.length === 0) return failure(400, 'BUSINESS_005', 'Template not approved for sending');
      for (const channel of channelList) if (channel !== 'sent' && !found.channels.includes(channel)) return failure(400, 'BUSINESS_012', `This template is not active on the requested channel: ${channel}`);
      const parameters = rec(template.parameters);
      for (const name of found.variables) {
        const value = parameters[name];
        if (typeof value !== 'string' || value.trim() === '') return failure(400, 'VALIDATION_008', `Variable '${name}' is invalid: a value is required.`);
        if (/[\r\n\t]| {5,}/.test(value)) return failure(400, 'VALIDATION_008', `Variable '${name}' is invalid: param text cannot have new-line/tab characters or more than 4 consecutive spaces.`);
      }
    }
    const channels = channelList.length === 0 ? [null] : channelList;
    const recipients: { message_id: string; to: string; channel: string | null; body: null }[] = [];
    for (const phone of to) {
      for (const channel of channels) {
        const live = channel === null ? 'sent' : channel;
        const reported = sandbox ? channel : live;
        const id = sandbox ? randomUUID() : startMessage(phone, live === 'sent' ? null : live, found ?? null, rec(template.parameters) as Record<string, string>);
        recipients.push({ message_id: id, to: phone, channel: reported, body: null });
      }
    }
    return ok({ status: 'QUEUED', template_id: found?.id ?? str(template.id) ?? '00000000-0000-0000-0000-000000000000', template_name: found?.name ?? '', recipients }, 202, sandbox ? { 'x-sandbox': 'true' } : undefined);
  }

  // Creates the message and schedules its events. Returns the message id.
  function startMessage(phone: string, pinned: string | null, template: MockTemplate | null, parameters: Record<string, string>): string {
    const contact = upsertContact(phone);
    const message: MockMessage = {
      id: randomUUID(),
      customer_id: accountId,
      contact_id: contact.id,
      phone,
      template_id: template?.id ?? null,
      template_name: template?.name ?? null,
      channel: pinned ?? 'sent',
      pinned,
      direction: 'OUTBOUND',
      status: 'QUEUED',
      body: null,
      price: null,
      reason_code: null,
      reason: null,
      created_at: microIso(clock()),
    };
    state.messages.push(message);
    emitStatus(message, pinned ?? 'sent');
    if (contact.opt_out) {
      message.status = 'FILTERED';
      message.reason_code = 'BUSINESS_004';
      message.reason = 'The recipient has opted out of messages';
      emitStatus(message, pinned ?? 'auto', spacing);
      return message.id;
    }
    const rcsText = template ? render(textOf(template, 'rcs'), parameters) : '';
    const smsText = template ? render(textOf(template, 'sms'), parameters) : '';
    run(message, contact, pinned, rcsText, smsText);
    return message.id;
  }

  function run(message: MockMessage, contact: MockContact, pinned: string | null, rcsText: string, smsText: string) {
    const hasRcs = agentActive() && contact.available_channels.split(',').includes('rcs');
    const failFirstRcs = rerouteNext > 0 && hasRcs && pinned !== 'sms';
    if (failFirstRcs) rerouteNext -= 1;
    const step = (status: string, channel: string, text: string | null, reason?: { code: string; message: string }) => {
      message.status = status;
      message.channel = channel;
      if (text !== null) message.body = text;
      message.reason_code = reason?.code ?? null;
      message.reason = reason?.message ?? null;
    };

    const finish = (channel: 'rcs' | 'sms', text: string, offset: number) => {
      const events: [string, number][] = [['SENT', 1], ['DELIVERED', 2]];
      for (const [status, n] of events) {
        schedule(offset + spacing * n, () => {
          step(status, channel, text);
          emitStatus(message, channel);
          if (status === 'DELIVERED') emitCharge(message, channel, 0);
        });
      }
    };

    schedule(spacing, () => {
      message.status = 'ROUTED';
      emitStatus(message, pinned ?? 'sent');
    });

    if (pinned === 'rcs' && (!hasRcs || failFirstRcs)) {
      const noAgent = !agentActive();
      schedule(spacing * 2, () => {
        step('FAILED', 'rcs', null, noAgent ? { code: 'DELIVERY_003', message: 'No route matched: the account has no sender set up for this destination on this channel' } : { code: 'DELIVERY_007', message: 'The recipient is not on this channel: no RCS-capable handset' });
        emitStatus(message, 'rcs');
      });
      return;
    }
    if (pinned === 'sms' || !hasRcs) {
      finish('sms', smsText, spacing);
      return;
    }
    if (failFirstRcs) {
      // Routing chose RCS, the carrier refused it, and Sent reroutes the same message to SMS: the QUEUED and ROUTED events fire again.
      schedule(spacing * 2, () => {
        step('SENT', 'rcs', rcsText);
        emitStatus(message, 'rcs');
      });
      schedule(spacing * 3, () => {
        step('FAILED', 'rcs', rcsText, { code: 'DELIVERY_007', message: 'The recipient is not on this channel: no RCS-capable handset' });
        emitStatus(message, 'rcs');
      });
      schedule(spacing * 4, () => {
        message.status = 'QUEUED';
        message.reason_code = null;
        message.reason = null;
        emitStatus(message, 'sent');
      });
      schedule(spacing * 5, () => {
        message.status = 'ROUTED';
        emitStatus(message, 'sent');
      });
      finish('sms', smsText, spacing * 5);
      return;
    }
    finish('rcs', rcsText, spacing);
  }

  function schedule(afterMs: number, work: () => void) {
    const timer = setTimeout(() => {
      timers.delete(timer);
      work();
    }, afterMs);
    timers.add(timer);
  }

  const messageData = (message: MockMessage) => ({
    id: message.id,
    customer_id: message.customer_id,
    contact_id: message.contact_id,
    phone: message.phone,
    phone_international: formatsOf(message.phone).international,
    region_code: formatsOf(message.phone).region,
    parent_message_id: null,
    template_id: message.template_id,
    template_name: message.template_name,
    template_category: null,
    channel: message.channel === 'sent' ? 'auto' : message.channel,
    message_body: { header: null, content: message.body ?? '', footer: null, buttons: null, subject: null, media: null, headerMedia: null },
    status: message.status,
    direction: message.direction,
    created_at: message.created_at,
    price: message.price,
    active_contact_price: message.price === null ? null : 0,
    events: [],
    reason_code: message.reason_code,
    reason: message.reason,
  });

  function channelsData() {
    const active = agentActive();
    return {
      customer_id: accountId,
      sms: [{ country: 'US', number_type: 'TEN_DLC', numbers: [{ sender_id: uuidFrom('sender'), sender_value: MOCK_SMS_NUMBER, area_code: '212', status: 'ACTIVE' }], status: 'ACTIVE', compliance: { brand: { inherit: false, legal_name: MOCK_ORG_NAME }, campaigns: [] } }],
      whatsapp: null,
      rcs: active
        ? { id: MOCK_RCS_AGENT_ID, status: 'ACTIVE', display_name: MOCK_ORG_NAME, description: 'Order and tasting notifications for Harbor Coffee Roasters customers.', agent_use_case: 'NOTIFICATIONS', brand_name: MOCK_ORG_NAME, brand_color: '#266df0', created_at: '2026-01-05T12:00:00+00:00' }
        : null,
      mms: [],
      voice: [],
    };
  }

  function api(req: IncomingMessage, url: URL, parts: string[], raw: string): Reply {
    const method = req.method ?? 'GET';
    const key = req.headers['x-api-key'] ?? (typeof req.headers.authorization === 'string' ? req.headers.authorization.replace(/^Bearer /, '') : undefined);
    if (key !== apiKey) return failure(401, 'AUTH_002', 'Invalid or missing API key');
    const family = parts[1];
    const id = parts[2];
    const body = parseJson(raw);

    if (family === 'me' && method === 'GET') {
      return ok({ id: accountId, name: MOCK_ORG_NAME, type: 'organization', profiles: [], channels: { sms: { configured: true, phone_number: MOCK_SMS_NUMBER }, whatsapp: { configured: false }, rcs: { configured: agentActive() } } });
    }
    if (family === 'channels' && method === 'GET' && !id) return ok(channelsData());
    if (family === 'contacts' && method === 'GET' && !id) {
      const phone = url.searchParams.get('phone')?.replace(/^ /, '+');
      if (phone === undefined) return ok({ contacts: state.contacts, pagination: { page: 1, page_size: 20, total_count: state.contacts.length, total_pages: 1, has_more: false, cursors: null } });
      if (!E164.test(phone)) return failure(400, 'VALIDATION_002', 'Invalid phone number format');
      const contact = state.contacts.find((entry) => entry.phone_number === phone);
      return contact ? ok({ contacts: [contact], pagination: { page: 1, page_size: 1, total_count: 1, total_pages: 1, has_more: false, cursors: null } }) : failure(404, 'RESOURCE_001', 'Contact not found with the specified phone number');
    }
    if (family === 'templates' && method === 'POST' && !id) {
      const idempotency = str(req.headers['idempotency-key']);
      const fingerprint = createHash('sha256').update(raw).digest('hex');
      const replay = idempotency ? replays.get(`template:${idempotency}`) : undefined;
      if (replay) return replay.fingerprint === fingerprint ? { ...replay.reply, headers: { ...replay.reply.headers, 'idempotent-replayed': 'true' } } : failure(422, 'CONFLICT_005', 'This Idempotency-Key was already used for a different request.');
      const reply = createTemplate(body);
      if (idempotency && reply.status === 201) replays.set(`template:${idempotency}`, { fingerprint, reply });
      return reply;
    }
    if (family === 'templates' && method === 'GET' && id) {
      const template = state.templates.find((entry) => entry.id === id);
      return template ? ok(templateData(template)) : failure(404, 'RESOURCE_001', 'Template not found');
    }
    if (family === 'messages' && method === 'POST' && !id) {
      const idempotency = str(req.headers['idempotency-key']);
      const fingerprint = createHash('sha256').update(raw).digest('hex');
      const replay = idempotency ? replays.get(`message:${idempotency}`) : undefined;
      if (replay) return replay.fingerprint === fingerprint ? { ...replay.reply, headers: { ...replay.reply.headers, 'idempotent-replayed': 'true' } } : failure(422, 'CONFLICT_005', 'This Idempotency-Key was already used for a different request.');
      const reply = send(body, body.sandbox === true);
      if (idempotency && reply.status === 202) replays.set(`message:${idempotency}`, { fingerprint, reply });
      return reply;
    }
    if (family === 'messages' && method === 'GET' && id) {
      const message = state.messages.find((entry) => entry.id === id);
      return message ? ok(messageData(message)) : failure(404, 'RESOURCE_001', 'Message not found');
    }
    return failure(404, 'RESOURCE_001', `No route for ${method} ${url.pathname}`);
  }

  async function apiWithFaults(req: IncomingMessage, url: URL, parts: string[], raw: string): Promise<Reply> {
    const family = parts[1] ?? '';
    const fault = apiFaults.find((entry) => entry.family === family && entry.times > 0 && (req.method === 'POST' || entry.status === null));
    if (fault) {
      fault.times -= 1;
      if (fault.delayMs > 0) await delay(fault.delayMs);
      if (fault.status !== null) {
        const retry = fault.retryAfterSeconds === null ? undefined : { 'retry-after': String(fault.retryAfterSeconds) };
        return failure(fault.status, fault.status === 429 ? 'BUSINESS_002' : 'INTERNAL_001', fault.status === 429 ? 'Rate limit exceeded' : 'Unexpected error', undefined, retry);
      }
    }
    return api(req, url, parts, raw);
  }

  function inbound(body: Record<string, unknown>): Reply {
    const from = str(body.from);
    if (!from || !E164.test(from)) return control({ error: 'from must be an E.164 number' }, 400);
    const channel = str(body.channel) ?? 'sms';
    if (channel !== 'sms' && channel !== 'rcs') return control({ error: 'channel must be sms or rcs' }, 400);
    if (typeof body.text !== 'string') return control({ error: 'text must be a string' }, 400);
    const contact = upsertContact(from);
    const stamp = clock();
    const message: MockMessage = {
      id: randomUUID(),
      customer_id: accountId,
      contact_id: contact.id,
      phone: from,
      template_id: null,
      template_name: null,
      channel,
      pinned: channel,
      direction: 'INBOUND',
      status: 'RECEIVED',
      body: body.text,
      price: null,
      reason_code: null,
      reason: null,
      created_at: microIso(stamp),
    };
    state.messages.push(message);
    const keyword = body.text.trim().toUpperCase();
    const change = OPT_OUT_KEYWORDS.has(keyword) ? true : OPT_IN_KEYWORDS.has(keyword) ? false : null;
    if (change !== null) {
      contact.opt_out = change;
      contact.updated_at = microIso(stamp);
    }
    const eventIds: string[] = [];
    if (body.deliver !== false) {
      const times = body.duplicate === true ? 2 : 1;
      const receivedId = randomUUID();
      eventIds.push(receivedId);
      emit('message', 'message.received', { message_id: message.id, updated_at: secondsIso(stamp), account_id: accountId, inbound_number: from, outbound_number: MOCK_SMS_NUMBER, text: body.text, channel, received_at: secondsIso(stamp) }, receivedId, times);
      if (change !== null) {
        const contactEventId = randomUUID();
        eventIds.push(contactEventId);
        emit('contact', change ? 'contact.opt_out' : 'contact.opt_in', { account_id: accountId, contact_id: contact.id, from, to: channel === 'rcs' ? null : MOCK_SMS_NUMBER, ...(channel === 'rcs' && { agent_id: MOCK_RCS_AGENT_ID }), opt_out: change, source: 'INBOUND_KEYWORD', channel, text: body.text, message_id: message.id, template_id: null }, contactEventId, times);
      }
    }
    return control({ messageId: message.id, eventIds });
  }

  function mockRoute(req: IncomingMessage, url: URL, raw: string): Reply {
    const route = `${req.method} ${url.pathname}`;
    const body = parseJson(raw);
    if (route === 'GET /__mock/health') return control({ ok: true });
    if (route === 'POST /__mock/mode') {
      if (body.rcs !== 'capable' && body.rcs !== 'unavailable') return control({ error: 'rcs must be capable or unavailable' }, 400);
      state.rcs = body.rcs;
      return control({ rcs: state.rcs });
    }
    if (route === 'POST /__mock/charges') {
      if (typeof body.events !== 'boolean') return control({ error: 'events must be a boolean' }, 400);
      chargeEvents = body.events;
      return control({ events: chargeEvents });
    }
    if (route === 'POST /__mock/numbers') {
      const phone = str(body.phone);
      if (!phone || !E164.test(phone) || typeof body.rcs !== 'boolean') return control({ error: 'phone must be E.164 and rcs a boolean' }, 400);
      if (body.rcs) noRcs.delete(phone);
      else noRcs.add(phone);
      const contact = state.contacts.find((entry) => entry.phone_number === phone);
      if (contact) contact.available_channels = contactChannels(phone);
      return control({ phone, rcs: body.rcs });
    }
    if (route === 'POST /__mock/inbound') return inbound(body);
    if (route === 'POST /__mock/reroute') {
      rerouteNext = typeof body.times === 'number' ? Math.max(0, Math.floor(body.times)) : 1;
      return control({ times: rerouteNext });
    }
    if (route === 'POST /__mock/status') {
      const message = state.messages.find((entry) => entry.id === body.messageId);
      if (!message) return control({ error: 'No message with that messageId' }, 404);
      const next = str(body.status)?.toUpperCase();
      if (!next || !STATUSES.has(next)) return control({ error: `status must be one of ${[...STATUSES].join(', ')}` }, 400);
      message.status = next;
      const channel = str(body.channel) ?? message.channel;
      message.channel = channel;
      message.reason_code = str(body.reasonCode);
      message.reason = str(body.reason);
      return control({ eventId: emitStatus(message, channel) });
    }
    if (route === 'POST /__mock/faults') {
      if (body.clear === true) {
        apiFaults.length = 0;
        webhookFault.times = 0;
        return control({ cleared: true });
      }
      if (typeof body.webhookStatus === 'number') {
        webhookFault.status = body.webhookStatus;
        webhookFault.times = typeof body.times === 'number' ? body.times : 1;
        return control({ webhookStatus: webhookFault.status, times: webhookFault.times });
      }
      const family = str(body.api);
      if (!family) return control({ error: 'api must name a family, such as messages' }, 400);
      apiFaults.push({ family, status: typeof body.status === 'number' ? body.status : null, times: typeof body.times === 'number' ? body.times : 1, delayMs: typeof body.delayMs === 'number' ? body.delayMs : 0, retryAfterSeconds: typeof body.retryAfterSeconds === 'number' ? body.retryAfterSeconds : null });
      return control({ faults: apiFaults.length });
    }
    if (route === 'POST /__mock/template') {
      const template = state.templates.find((entry) => entry.id === body.templateId);
      const channel = str(body.channel);
      const status = str(body.status)?.toUpperCase();
      if (!template || !channel || !status) return control({ error: 'templateId, channel and status are required' }, 400);
      if (status === 'APPROVED') {
        if (!template.channels.includes(channel)) template.channels.push(channel);
        delete template.legs[channel];
        template.status = 'APPROVED';
      } else {
        template.channels = template.channels.filter((entry) => entry !== channel);
        template.legs[channel] = { status, reason: str(body.reason) ?? null };
      }
      emit('templates', `templates.${status.toLowerCase()}`, { account_id: accountId, template_id: template.id, template_name: template.name, status, language: template.language, category: template.category, channel, ...(str(body.reason) && { reason: str(body.reason) }) });
      return control({ ok: true });
    }
    if (route === 'POST /__mock/clear') {
      state.messages.length = 0;
      state.contacts.length = 0;
      state.templates.length = 0;
      state.deliveries.length = 0;
      state.requests.length = 0;
      replays.clear();
      rerouteNext = 0;
      return control({ cleared: true });
    }
    if (route === 'GET /__mock/requests') return control(state.requests);
    if (route === 'GET /__mock/state') {
      return control({ rcs: state.rcs, accountId, messages: state.messages, contacts: state.contacts.map((contact) => ({ phone: contact.phone_number, channels: contact.available_channels, optOut: contact.opt_out })), templates: state.templates.map((template) => ({ id: template.id, name: template.name, status: template.status, channels: template.channels })), deliveries: state.deliveries });
    }
    return control({ error: `No control route ${route}` }, 404);
  }

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let reply: Reply;
      const url = new URL(req.url ?? '/', 'http://mock');
      const parts = url.pathname.split('/').filter(Boolean);
      let raw = '';
      try {
        raw = req.method === 'GET' ? '' : await readRaw(req);
        if (parts[0] === '__mock') reply = mockRoute(req, url, raw);
        else if (parts[0] === 'v3') reply = await apiWithFaults(req, url, parts, raw);
        else reply = failure(404, 'RESOURCE_001', `No route for ${req.method} ${url.pathname}`);
      } catch (error) {
        reply = failure(500, 'INTERNAL_001', error instanceof Error ? error.message : 'Unexpected error');
      }
      if (parts[0] === 'v3') {
        state.requests.push({ method: req.method ?? '', path: `${url.pathname}${url.search}`, headers: Object.fromEntries(Object.entries(req.headers).filter(([name]) => ['idempotency-key', 'x-profile-id'].includes(name)).map(([name, value]) => [name, String(value)])), body: raw ? parseJson(raw) : null, status: reply.status });
        if (state.requests.length > 500) state.requests.shift();
      }
      res.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
      res.end(reply.body === undefined ? undefined : JSON.stringify(reply.body));
    })();
  });

  return {
    server,
    url: '',
    port: 0,
    accountId,
    state,
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      await chain;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

export async function startMock(options: Partial<MockOptions> & { webhookSecret: string }): Promise<MockSent> {
  const mock = createMock(options);
  await new Promise<void>((resolve, reject) => {
    mock.server.once('error', reject);
    mock.server.listen(options.port ?? DEFAULT_PORT, HOST, resolve);
  });
  const port = (mock.server.address() as AddressInfo).port;
  return { ...mock, port, url: `http://${HOST}:${port}` };
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<MockSent | null> {
  const port = Number(env.PORT_MOCK ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.log('PORT_MOCK must be a whole number between 0 and 65535.');
    return null;
  }
  const rcs: RcsMode = env.MOCK_RCS === 'unavailable' ? 'unavailable' : 'capable';
  const webhookUrl = env.MOCK_WEBHOOK_URL ?? DEFAULT_WEBHOOK_URL;
  const webhookSecret = env.SENT_DM_WEBHOOK_SECRET ?? '';
  const review = env.MOCK_REVIEW_DELAY_MS === undefined ? undefined : Number(env.MOCK_REVIEW_DELAY_MS);
  if (review !== undefined && (!Number.isInteger(review) || review < 0)) {
    console.log('MOCK_REVIEW_DELAY_MS must be a whole number of milliseconds.');
    return null;
  }
  const mock = await startMock({ port, webhookUrl, webhookSecret, rcs, ...(review !== undefined && { reviewDelayMs: review }), chargeEvents: env.MOCK_CHARGE_EVENTS !== 'false' });
  console.log(`Mock Sent listening on ${mock.url} with RCS ${rcs}. No message reaches a phone.`);
  console.log(`Point the app at it with:\n  SENT_BASE_URL=${mock.url}\n  SENT_DM_API_KEY=${MOCK_API_KEY}`);
  console.log(`Webhooks go to ${webhookUrl}. Switch the RCS agent with: curl -X POST ${mock.url}/__mock/mode -d '{"rcs":"unavailable"}'`);
  if (!webhookSecret) console.log('SENT_DM_WEBHOOK_SECRET is not set, so the webhooks are signed with an empty secret and the app will refuse them.');
  return mock;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = await main();
  if (!mock) process.exit(1);
  const stop = async () => {
    await mock.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
