// What this account and this number can do on RCS. The account side is `GET /v3/channels`, where `data.rcs` is the RCS agent: null when none was
// requested, otherwise an object with a `status` of PROVISIONING, ACTION_NEEDED, PENDING_REVIEW or ACTIVE and, when it is not ACTIVE, a `reason_code`
// and a `reason` (https://docs.sent.dm/reference/api/channels/SentDmServicesEndpointsCustomerAPIv3ChannelsGetChannelsEndpoint). The number side is
// the contact: `available_channels` is a comma separated list and `default_channel` one name.

import type { ChannelMode } from './compose.ts';

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

export type RcsState = 'active' | 'pending' | 'provisioning' | 'action-needed' | 'missing' | 'unknown';

export interface RcsAgent {
  state: RcsState;
  status: string | null;
  reasonCode: string | null;
  reason: string | null;
  displayName: string | null;
  agentId: string | null;
}

export interface SmsSummary {
  active: number;
  total: number;
}

export interface Capability {
  rcs: RcsAgent;
  sms: SmsSummary;
  whatsapp: { status: string | null } | null;
}

const STATES: Record<string, RcsState> = { ACTIVE: 'active', PENDING_REVIEW: 'pending', PROVISIONING: 'provisioning', ACTION_NEEDED: 'action-needed' };

// Reads the `data` object of GET /v3/channels. Anything it does not recognise is `unknown`, which is treated as not able to send.
export function parseChannels(data: unknown): Capability {
  const channels = record(data);
  const rcs = channels.rcs === null || channels.rcs === undefined ? null : record(channels.rcs);
  const sms = Array.isArray(channels.sms) ? channels.sms.map(record) : [];
  const whatsapp = channels.whatsapp === null || channels.whatsapp === undefined ? null : record(channels.whatsapp);
  const status = rcs ? text(rcs.status)?.toUpperCase() ?? null : null;
  return {
    rcs: {
      state: rcs === null ? 'missing' : ((status && STATES[status]) || 'unknown'),
      status,
      reasonCode: rcs ? text(rcs.reason_code) : null,
      reason: rcs ? text(rcs.reason) : null,
      displayName: rcs ? text(rcs.display_name) : null,
      agentId: rcs ? text(rcs.id) : null,
    },
    sms: { active: sms.filter((market) => text(market.status)?.toUpperCase() === 'ACTIVE').length, total: sms.length },
    whatsapp: whatsapp ? { status: text(whatsapp.status)?.toUpperCase() ?? null } : null,
  };
}

export interface Recipient {
  // False when Sent has no contact for the number yet. It learns the number's channels the first time it meets it.
  known: boolean;
  availableChannels: string[];
  defaultChannel: string | null;
  optOut: boolean;
}

export const UNKNOWN_RECIPIENT: Recipient = { known: false, availableChannels: [], defaultChannel: null, optOut: false };

export function parseContact(contact: unknown): Recipient {
  const found = record(contact);
  const channels = (text(found.available_channels) ?? '')
    .split(',')
    .map((channel) => channel.trim().toLowerCase())
    .filter((channel) => channel !== '');
  return { known: true, availableChannels: channels, defaultChannel: text(found.default_channel)?.toLowerCase() ?? null, optOut: found.opt_out === true };
}

export interface Route {
  // `rcs`: the card is expected on RCS, with SMS behind it when the mode is automatic. `sms`: the text goes out as SMS. `refused`: nothing goes out.
  expect: 'rcs' | 'sms' | 'refused';
  // A sentence for the person who is about to send.
  reason: string;
}

// What a send in this mode will probably do, from what is known now. Sent decides at send time, so this is a prediction and never a promise.
export function expectedRoute(capability: Capability, recipient: Recipient, mode: ChannelMode): Route {
  if (recipient.optOut) return { expect: 'refused', reason: 'The recipient opted out. Sent filters the message and reports BUSINESS_004.' };
  const agent = capability.rcs.state === 'active';
  if (mode === 'sms') return { expect: 'sms', reason: 'The send is pinned to SMS, so the readable text goes out as SMS.' };
  if (mode === 'rcs') {
    if (!agent) return { expect: 'refused', reason: 'The send is pinned to RCS and this account has no active RCS agent. A pinned send never falls back, so it fails.' };
    if (recipient.known && !recipient.availableChannels.includes('rcs')) return { expect: 'refused', reason: 'The send is pinned to RCS and Sent does not list RCS for this number. A pinned send never falls back, so it fails.' };
    return { expect: 'rcs', reason: 'The send is pinned to RCS. If the device or carrier cannot take it, it fails and does not fall back.' };
  }
  if (!agent) return { expect: 'sms', reason: 'This account has no active RCS agent, so automatic routing sends the readable text as SMS.' };
  if (recipient.known && !recipient.availableChannels.includes('rcs')) return { expect: 'sms', reason: 'Sent does not list RCS for this number, so automatic routing falls back to SMS.' };
  return { expect: 'rcs', reason: 'Automatic routing tries RCS and falls back to SMS when RCS cannot reach the number.' };
}
