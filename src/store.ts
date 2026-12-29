// What the library keeps: the templates it created, each logical send with the exact request it made, the messages Sent reported, the replies that
// came back, the numbers that opted out, and the ids of the webhook events it has already applied. `createMemoryStore` is the store for tests and for a
// single process. The console brings SQLite and Postgres stores that implement the same interface.

import type { ChannelMode, TemplatePayload } from './compose.ts';
import type { RichMessage } from './model.ts';

export type SendState =
  // Written before the first call to Sent, so a crash leaves a record that can be retried with the same key.
  | 'prepared'
  // Sent answered 202 and returned a message id for each recipient and channel.
  | 'accepted'
  // Sent refused the request. `retryable` says whether the same request may be sent again.
  | 'rejected'
  // The outcome is unknown: a timeout, a lost connection, a 409 or a 5xx. Sent again with the same key and the same bytes, it answers once.
  | 'uncertain';

export interface TemplateRecord {
  id: string;
  definition: RichMessage;
  // The request body of POST /v3/templates, as sent.
  payload: TemplatePayload;
  // The id Sent gave the template. A sandbox creation returns a simulated one.
  sentId: string | null;
  // Sent's status: DRAFT, PENDING, APPROVED, REJECTED, PAUSED, DISABLED, REVOKED, DELETED or PENDING_DELETION.
  status: string;
  // The channels the template is approved on, from the review of each channel that `GET /v3/templates/{id}` reports in `versions` and from the `templates.approved` events.
  channels: string[];
  // What Sent said when it did not approve the template or one channel of it, by channel, or by `template` for a decision about the whole template.
  declined?: Record<string, { status: string; reason: string | null }>;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

// A template in one of these states is not sent by Sent, whatever channels it was approved on. The app never edits a template, so a rejection has no
// earlier approved revision to fall back on (https://docs.sent.dm/start/webhooks/event-types).
const SENDING_STOPPED: Record<string, true> = { REJECTED: true, PAUSED: true, DISABLED: true, REVOKED: true, DELETED: true, PENDING_DELETION: true };
export const isSendingStopped = (status: string): boolean => Object.hasOwn(SENDING_STOPPED, status);

// True when a send may go out: the creation was simulated, or Sent approved the template, on channels it names or as a whole, and has not stopped it.
export const isSendable = (template: Pick<TemplateRecord, 'simulated' | 'channels' | 'status'>): boolean =>
  template.simulated || (!isSendingStopped(template.status) && (template.channels.length > 0 || template.status === 'APPROVED'));

export interface SendRecord {
  id: string;
  // Chosen by the caller, one per logical send. A second call with the same id returns the first send instead of making another.
  requestId: string;
  templateId: string;
  to: string;
  mode: ChannelMode;
  values: Record<string, string>;
  // The Idempotency-Key header, made before the first attempt and reused on every retry.
  idempotencyKey: string;
  // The request body, serialized once, before the first attempt.
  requestJson: string;
  state: SendState;
  attempts: number;
  retryable: boolean;
  errorCode: string | null;
  error: string | null;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  // The `message_id` Sent returned for one recipient and one channel.
  id: string;
  sendId: string;
  to: string;
  // The channel the send asked for: `sent` (automatic), `rcs`, `sms`, or null in a simulation without a channel.
  requestedChannel: string | null;
  // The channel of the route Sent attempted last: sms, rcs, or `sent` and `auto` while none was chosen.
  channel: string;
  // Every real channel an attempt used, in order. Two entries mean Sent rerouted the message.
  attempts: string[];
  status: string;
  statusAt: string;
  // The text Sent says it delivered, plain text, cut at 3072 characters.
  body: string | null;
  reasonCode: string | null;
  reason: string | null;
  // The sum of the `price` of the charges Sent reported, in USD, or null when none arrived.
  price: number | null;
  charges: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ReplyRecord {
  // The `message_id` of the inbound message.
  id: string;
  from: string;
  channel: string;
  text: string;
  receivedAt: string;
  // The send of the card this reply answers, the latest accepted send to the number.
  sendId: string | null;
  // The action it matched, by position, or null for a free text answer.
  actionIndex: number | null;
  actionLabel: string | null;
  via: 'label' | 'keyword' | null;
  optOut: boolean;
  createdAt: string;
}

export interface OptOutRecord {
  phone: string;
  optedOut: boolean;
  at: string;
}

export interface UnattributedEvent {
  eventId: string;
  accountId: string | null;
  event: string;
  receivedAt: string;
  reason: string;
  body: string;
}

export interface StoreOps {
  saveTemplate(template: TemplateRecord): Promise<void>;
  getTemplate(id: string): Promise<TemplateRecord | null>;
  getTemplateBySentId(sentId: string): Promise<TemplateRecord | null>;
  listTemplates(): Promise<TemplateRecord[]>;

  // Inserts the send, or returns the one that has the same request id with `created` false.
  insertSend(send: SendRecord): Promise<{ send: SendRecord; created: boolean }>;
  getSend(id: string): Promise<SendRecord | null>;
  saveSend(send: SendRecord): Promise<void>;
  listSends(limit: number): Promise<SendRecord[]>;
  // The newest accepted sends to a number, newest first, which a reply from that number may answer.
  acceptedSendsTo(phone: string, limit: number): Promise<SendRecord[]>;

  getMessage(id: string): Promise<MessageRecord | null>;
  saveMessage(message: MessageRecord): Promise<void>;
  listMessages(limit: number): Promise<MessageRecord[]>;

  insertReply(reply: ReplyRecord): Promise<boolean>;
  listReplies(limit: number): Promise<ReplyRecord[]>;

  getOptOut(phone: string): Promise<OptOutRecord | null>;
  // An older signal never overwrites a newer one.
  setOptOut(record: OptOutRecord): Promise<void>;

  // True the first time an event id is seen. Called in the same transaction as the writes the event causes, so a failed write releases the claim.
  claimEvent(eventId: string, at: string): Promise<boolean>;
  recordUnattributed(event: UnattributedEvent): Promise<void>;
  listUnattributed(limit: number): Promise<UnattributedEvent[]>;
  pruneEvents(before: Date): Promise<void>;
}

export interface Store extends StoreOps {
  atomically<T>(work: (ops: StoreOps) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const RANK: Record<string, number> = { QUEUED: 0, SCHEDULED: 0, ROUTED: 1, SENT: 2, DELIVERED: 3, FAILED: 3, BLOCKED: 3, FILTERED: 3, CANCELLED: 3, READ: 4 };
const LOCKED = new Set(['READ', 'FAILED', 'BLOCKED', 'FILTERED', 'CANCELLED']);

// Sent's forward only rule for message status (https://docs.sent.dm/build/status-tracking): a status replaces the stored one only when its rank is
// higher, and READ and the states that stop a message for good are locked. A reroute fires QUEUED and ROUTED again under the same message id, which
// is the one case the caller handles itself before it asks.
export function advanceStatus(current: string, next: string): boolean {
  if (current === next) return false;
  const from = RANK[current];
  const to = RANK[next];
  if (from === undefined || to === undefined) return false;
  if (LOCKED.has(current)) return false;
  return to > from;
}

export const EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000;
export const UNATTRIBUTED_KEEP = 200;

interface Tables {
  templates: Map<string, TemplateRecord>;
  sends: Map<string, SendRecord>;
  messages: Map<string, MessageRecord>;
  replies: Map<string, ReplyRecord>;
  optOuts: Map<string, OptOutRecord>;
  seen: Map<string, string>;
  unattributed: UnattributedEvent[];
}

const newest = <T extends { createdAt: string; id: string }>(rows: Iterable<T>, limit: number): T[] =>
  [...rows].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1)).slice(0, limit);

function opsOver(tables: Tables): StoreOps {
  return {
    async saveTemplate(template) {
      tables.templates.set(template.id, structuredClone(template));
    },
    async getTemplate(id) {
      return structuredClone(tables.templates.get(id) ?? null);
    },
    async getTemplateBySentId(sentId) {
      return structuredClone([...tables.templates.values()].find((template) => template.sentId === sentId) ?? null);
    },
    async listTemplates() {
      return structuredClone(newest(tables.templates.values(), 200));
    },
    async insertSend(send) {
      const existing = [...tables.sends.values()].find((row) => row.requestId === send.requestId);
      if (existing) return { send: structuredClone(existing), created: false };
      tables.sends.set(send.id, structuredClone(send));
      return { send: structuredClone(send), created: true };
    },
    async getSend(id) {
      return structuredClone(tables.sends.get(id) ?? null);
    },
    async saveSend(send) {
      tables.sends.set(send.id, structuredClone(send));
    },
    async listSends(limit) {
      return structuredClone(newest(tables.sends.values(), limit));
    },
    async acceptedSendsTo(phone, limit) {
      const rows = [...tables.sends.values()].filter((send) => send.to === phone && send.state === 'accepted');
      return structuredClone(newest(rows, limit));
    },
    async getMessage(id) {
      return structuredClone(tables.messages.get(id) ?? null);
    },
    async saveMessage(message) {
      tables.messages.set(message.id, structuredClone(message));
    },
    async listMessages(limit) {
      // A stub, a message that an event named before the send was stored, has an empty sendId and is not listed.
      return structuredClone(newest([...tables.messages.values()].filter((message) => message.sendId !== ''), limit));
    },
    async insertReply(reply) {
      if (tables.replies.has(reply.id)) return false;
      tables.replies.set(reply.id, structuredClone(reply));
      return true;
    },
    async listReplies(limit) {
      return structuredClone([...tables.replies.values()].sort((a, b) => (a.receivedAt === b.receivedAt ? (a.id < b.id ? 1 : -1) : a.receivedAt < b.receivedAt ? 1 : -1)).slice(0, limit));
    },
    async getOptOut(phone) {
      return structuredClone(tables.optOuts.get(phone) ?? null);
    },
    async setOptOut(record) {
      const current = tables.optOuts.get(record.phone);
      if (!current || current.at <= record.at) tables.optOuts.set(record.phone, structuredClone(record));
    },
    async claimEvent(eventId, at) {
      if (tables.seen.has(eventId)) return false;
      tables.seen.set(eventId, at);
      return true;
    },
    async recordUnattributed(event) {
      tables.unattributed.unshift(event);
      tables.unattributed.length = Math.min(tables.unattributed.length, UNATTRIBUTED_KEEP);
    },
    async listUnattributed(limit) {
      return structuredClone(tables.unattributed.slice(0, limit));
    },
    async pruneEvents(before) {
      for (const [id, at] of tables.seen) if (Date.parse(at) < before.getTime()) tables.seen.delete(id);
      // A stub, which no send claimed, is kept for as long as an event id is.
      for (const [id, message] of tables.messages) if (message.sendId === '' && Date.parse(message.createdAt) < before.getTime()) tables.messages.delete(id);
    },
  };
}

const empty = (): Tables => ({ templates: new Map(), sends: new Map(), messages: new Map(), replies: new Map(), optOuts: new Map(), seen: new Map(), unattributed: [] });

export function createMemoryStore(): Store {
  const tables = empty();
  const ops = opsOver(tables);
  // One transaction at a time, and a failed one puts every table back as it was.
  let tail: Promise<unknown> = Promise.resolve();
  return {
    ...ops,
    atomically<T>(work: (ops: StoreOps) => Promise<T>): Promise<T> {
      const run = tail.then(async () => {
        const before = structuredClone(tables);
        try {
          return await work(ops);
        } catch (error) {
          Object.assign(tables, before);
          throw error;
        }
      });
      tail = run.catch(() => undefined);
      return run;
    },
    async close() {},
  };
}
