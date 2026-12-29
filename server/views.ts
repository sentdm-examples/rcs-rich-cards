import type { CapabilityView, RecipientView, ReplyRow, RouteLabel, StateView, TemplateRow, TimelineItem } from '../lib/client/types';
import { type Capability, expectedRoute, type Recipient } from '../src/capability.ts';
import type { ChannelMode } from '../src/compose.ts';
import { reasonHelp } from '../src/errors.ts';
import { isOptInText } from '../src/replies.ts';
import { isSendable, isSendingStopped, type MessageRecord, type SendRecord, type Store, type TemplateRecord } from '../src/store.ts';

export const LIST_LIMIT = 100;

export function capabilityView(capability: Capability, checkedAt: Date): CapabilityView {
  const { rcs } = capability;
  return {
    checkedAt: checkedAt.toISOString(),
    error: null,
    rcs: { state: rcs.state, status: rcs.status, reasonCode: rcs.reasonCode, reason: rcs.reason, displayName: rcs.displayName },
    sms: capability.sms,
  };
}

export function recipientView(phone: string, recipient: Recipient, capability: Capability, mode: ChannelMode): RecipientView {
  return {
    phone,
    known: recipient.known,
    availableChannels: recipient.availableChannels,
    defaultChannel: recipient.defaultChannel,
    optOut: recipient.optOut,
    rcsListed: recipient.known ? recipient.availableChannels.includes('rcs') : null,
    route: expectedRoute(capability, recipient, mode),
  };
}

// A send is written as `prepared` before the first call to Sent. One that is still `prepared` after this long was cut off by a crash or a restart, so it is
// offered for a retry, which reuses its key and its bytes. A shorter wait would show the button on a send that is on its way.
const INTERRUPTED_MS = 30_000;
const interrupted = (send: SendRecord): boolean => send.state === 'prepared' && Date.now() - Date.parse(send.updatedAt) > INTERRUPTED_MS;

export function templateRow(template: TemplateRecord): TemplateRow {
  return {
    id: template.id,
    name: template.definition.name,
    kind: template.definition.kind,
    status: template.status,
    channels: template.channels,
    simulated: template.simulated,
    ready: isSendable(template),
    stopped: isSendingStopped(template.status),
    declined: Object.entries(template.declined ?? {}).map(([scope, entry]) => ({ channel: scope === 'template' ? null : scope, status: entry.status, reason: entry.reason })),
    sentId: template.sentId,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
    definition: template.definition,
  };
}

// How the message travelled. Automatic routing that ended on SMS is a fallback: the card was written for RCS and RCS was not used.
export function routeOf(send: SendRecord, message: MessageRecord | null): RouteLabel {
  if (send.simulated) return 'simulated';
  const channel = message?.channel ?? 'auto';
  if (channel === 'rcs') return 'rcs';
  if (channel === 'sms') return send.mode === 'auto' ? 'sms-fallback' : 'sms';
  return 'pending';
}

function itemOf(send: SendRecord, message: MessageRecord | null, templateName: string): TimelineItem {
  const accepted = message !== null;
  return {
    id: message?.id ?? send.id,
    sendId: send.id,
    messageId: message?.id ?? null,
    to: send.to,
    mode: send.mode,
    templateName,
    status: message?.status ?? send.state.toUpperCase(),
    statusAt: message?.statusAt ?? send.updatedAt,
    route: routeOf(send, message),
    channel: message?.channel ?? 'auto',
    attempts: message?.attempts ?? [],
    body: message?.body ?? null,
    reasonCode: message?.reasonCode ?? send.errorCode,
    reason: message?.reason ?? send.error,
    help: reasonHelp(message?.reasonCode ?? send.errorCode),
    price: message?.price ?? null,
    sendState: send.state,
    retryable: !accepted && (send.retryable || interrupted(send)),
    error: send.error,
    simulated: send.simulated,
    createdAt: message?.createdAt ?? send.createdAt,
  };
}

export async function stateView(store: Store): Promise<StateView> {
  const [templates, sends, messages, replies] = await Promise.all([store.listTemplates(), store.listSends(LIST_LIMIT), store.listMessages(LIST_LIMIT * 2), store.listReplies(LIST_LIMIT)]);
  const names = new Map(templates.map((template) => [template.id, template.definition.name]));
  const bySend = new Map<string, MessageRecord[]>();
  for (const message of messages) bySend.set(message.sendId, [...(bySend.get(message.sendId) ?? []), message]);

  const timeline: TimelineItem[] = [];
  for (const send of sends) {
    const name = names.get(send.templateId) ?? 'Deleted template';
    const found = bySend.get(send.id) ?? [];
    if (found.length === 0) timeline.push(itemOf(send, null, name));
    for (const message of found) timeline.push(itemOf(send, message, name));
  }
  timeline.sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));

  const sendTemplate = new Map(sends.map((send) => [send.id, names.get(send.templateId) ?? null]));
  const replyRows: ReplyRow[] = replies.map((reply) => ({
    id: reply.id,
    from: reply.from,
    channel: reply.channel,
    text: reply.text,
    receivedAt: reply.receivedAt,
    templateName: reply.sendId ? (sendTemplate.get(reply.sendId) ?? null) : null,
    actionLabel: reply.actionLabel,
    via: reply.via,
    optOut: reply.optOut,
    optIn: isOptInText(reply.text),
  }));
  return { templates: templates.map(templateRow), timeline: timeline.slice(0, LIST_LIMIT), replies: replyRows };
}
