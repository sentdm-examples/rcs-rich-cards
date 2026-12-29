import { type MessageRecord, type OptOutRecord, type ReplyRecord, type SendRecord, type Store, type StoreOps, type TemplateRecord, UNATTRIBUTED_KEEP, type UnattributedEvent } from '../src/store.ts';

// One implementation of the Store interface for both databases. The SQL is the common subset of SQLite and Postgres, written with `?` placeholders.
// Each backend only supplies the connection, the transaction handling and the schema, so the two cannot drift apart. A record is kept as JSON in
// `data`, with the columns that a query or a unique rule needs beside it.

export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  // Returns the number of rows changed.
  run(sql: string, params?: unknown[]): Promise<number>;
  // Inside a transaction on a database that lets two transactions read the same row and then both write it (Postgres at READ COMMITTED): waits until
  // no other transaction holds `key`, and holds it until this one ends. A read that is followed by a write of the same record takes the lock first, so
  // a webhook and the answer to a send cannot each overwrite what the other wrote. SQLite runs one transaction at a time and has no use for it.
  lock?(key: string): Promise<void>;
}

export interface Backend extends Db {
  transaction<T>(work: (tx: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export { EVENT_RETENTION_MS } from '../src/store.ts';
export type Dialect = 'sqlite' | 'postgres';

const UNATTRIBUTED_BODY_CHARS = 20_000;

export function schemaStatements(dialect: Dialect): string[] {
  const pg = dialect === 'postgres';
  // Byte order comparison keeps ISO timestamps and ids sorting the same way on both databases.
  const text = pg ? 'TEXT COLLATE "C"' : 'TEXT';
  return [
    `CREATE TABLE IF NOT EXISTS templates (
      id TEXT PRIMARY KEY,
      sent_id TEXT,
      created_at ${text} NOT NULL,
      data TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS templates_sent ON templates (sent_id)',
    `CREATE TABLE IF NOT EXISTS sends (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      to_phone ${text} NOT NULL,
      state TEXT NOT NULL,
      created_at ${text} NOT NULL,
      data TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS sends_to ON sends (to_phone, state, created_at DESC)',
    `CREATE TABLE IF NOT EXISTS messages (
      id ${text} PRIMARY KEY,
      send_id TEXT NOT NULL,
      created_at ${text} NOT NULL,
      data TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS messages_listed ON messages (send_id, created_at DESC)',
    `CREATE TABLE IF NOT EXISTS replies (
      id ${text} PRIMARY KEY,
      received_at ${text} NOT NULL,
      data TEXT NOT NULL
    )`,
    'CREATE INDEX IF NOT EXISTS replies_received ON replies (received_at DESC)',
    `CREATE TABLE IF NOT EXISTS opt_outs (
      phone TEXT PRIMARY KEY,
      at ${text} NOT NULL,
      opted_out INTEGER NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS seen_events (event_id TEXT PRIMARY KEY, seen_at ${text} NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS unattributed_events (
      id ${pg ? 'BIGSERIAL' : 'INTEGER'} PRIMARY KEY${pg ? '' : ' AUTOINCREMENT'},
      event_id TEXT NOT NULL,
      account_id TEXT,
      event TEXT NOT NULL,
      received_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      body TEXT NOT NULL
    )`,
  ];
}

export function isUniqueViolation(error: unknown): boolean {
  const found = error as { code?: unknown; message?: unknown; errcode?: unknown };
  return found?.code === '23505' || found?.errcode === 2067 || found?.errcode === 1555 || (typeof found?.message === 'string' && /UNIQUE constraint failed/i.test(found.message));
}

interface Row {
  data: string;
}

const parse = <T>(row: Row | undefined): T | null => (row ? (JSON.parse(row.data) as T) : null);
const parseAll = <T>(rows: Row[]): T[] => rows.map((row) => JSON.parse(row.data) as T);

export class SqlOps implements StoreOps {
  constructor(protected readonly db: Db) {}

  private async one<T>(sql: string, params: unknown[]): Promise<T | undefined> {
    return (await this.db.query<T>(sql, params))[0];
  }

  async saveTemplate(template: TemplateRecord): Promise<void> {
    const data = JSON.stringify(template);
    const changed = await this.db.run('UPDATE templates SET sent_id = ?, data = ? WHERE id = ?', [template.sentId, data, template.id]);
    if (changed === 0) await this.db.run('INSERT INTO templates (id, sent_id, created_at, data) VALUES (?, ?, ?, ?)', [template.id, template.sentId, template.createdAt, data]);
  }

  async getTemplate(id: string): Promise<TemplateRecord | null> {
    return parse<TemplateRecord>(await this.one<Row>('SELECT data FROM templates WHERE id = ?', [id]));
  }

  async getTemplateBySentId(sentId: string): Promise<TemplateRecord | null> {
    await this.db.lock?.(`template:${sentId}`);
    return parse<TemplateRecord>(await this.one<Row>('SELECT data FROM templates WHERE sent_id = ? ORDER BY created_at DESC LIMIT 1', [sentId]));
  }

  async listTemplates(): Promise<TemplateRecord[]> {
    return parseAll<TemplateRecord>(await this.db.query<Row>('SELECT data FROM templates ORDER BY created_at DESC, id DESC LIMIT 200'));
  }

  async insertSend(send: SendRecord): Promise<{ send: SendRecord; created: boolean }> {
    const inserted = await this.db.run('INSERT INTO sends (id, request_id, to_phone, state, created_at, data) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (request_id) DO NOTHING', [send.id, send.requestId, send.to, send.state, send.createdAt, JSON.stringify(send)]);
    if (inserted > 0) return { send, created: true };
    const existing = parse<SendRecord>(await this.one<Row>('SELECT data FROM sends WHERE request_id = ?', [send.requestId]));
    if (!existing) throw new Error('A send with this request id vanished while it was being stored.');
    return { send: existing, created: false };
  }

  async getSend(id: string): Promise<SendRecord | null> {
    return parse<SendRecord>(await this.one<Row>('SELECT data FROM sends WHERE id = ?', [id]));
  }

  async saveSend(send: SendRecord): Promise<void> {
    await this.db.run('UPDATE sends SET state = ?, data = ? WHERE id = ?', [send.state, JSON.stringify(send), send.id]);
  }

  async listSends(limit: number): Promise<SendRecord[]> {
    return parseAll<SendRecord>(await this.db.query<Row>('SELECT data FROM sends ORDER BY created_at DESC, id DESC LIMIT ?', [limit]));
  }

  async acceptedSendsTo(phone: string, limit: number): Promise<SendRecord[]> {
    return parseAll<SendRecord>(await this.db.query<Row>("SELECT data FROM sends WHERE to_phone = ? AND state = 'accepted' ORDER BY created_at DESC, id DESC LIMIT ?", [phone, limit]));
  }

  async getMessage(id: string): Promise<MessageRecord | null> {
    await this.db.lock?.(`message:${id}`);
    return parse<MessageRecord>(await this.one<Row>('SELECT data FROM messages WHERE id = ?', [id]));
  }

  async saveMessage(message: MessageRecord): Promise<void> {
    const data = JSON.stringify(message);
    const changed = await this.db.run('UPDATE messages SET send_id = ?, created_at = ?, data = ? WHERE id = ?', [message.sendId, message.createdAt, data, message.id]);
    if (changed === 0) {
      await this.db.run('INSERT INTO messages (id, send_id, created_at, data) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET send_id = excluded.send_id, created_at = excluded.created_at, data = excluded.data', [message.id, message.sendId, message.createdAt, data]);
    }
  }

  async listMessages(limit: number): Promise<MessageRecord[]> {
    return parseAll<MessageRecord>(await this.db.query<Row>("SELECT data FROM messages WHERE send_id <> '' ORDER BY created_at DESC, id DESC LIMIT ?", [limit]));
  }

  async insertReply(reply: ReplyRecord): Promise<boolean> {
    return (await this.db.run('INSERT INTO replies (id, received_at, data) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', [reply.id, reply.receivedAt, JSON.stringify(reply)])) > 0;
  }

  async listReplies(limit: number): Promise<ReplyRecord[]> {
    return parseAll<ReplyRecord>(await this.db.query<Row>('SELECT data FROM replies ORDER BY received_at DESC, id DESC LIMIT ?', [limit]));
  }

  async getOptOut(phone: string): Promise<OptOutRecord | null> {
    const row = await this.one<{ phone: string; at: string; opted_out: number | boolean }>('SELECT phone, at, opted_out FROM opt_outs WHERE phone = ?', [phone]);
    return row ? { phone: row.phone, at: row.at, optedOut: Number(row.opted_out) === 1 || row.opted_out === true } : null;
  }

  async setOptOut(record: OptOutRecord): Promise<void> {
    // An older signal never overwrites a newer one.
    await this.db.run('INSERT INTO opt_outs (phone, at, opted_out) VALUES (?, ?, ?) ON CONFLICT (phone) DO UPDATE SET at = excluded.at, opted_out = excluded.opted_out WHERE opt_outs.at <= excluded.at', [record.phone, record.at, record.optedOut ? 1 : 0]);
  }

  async claimEvent(eventId: string, at: string): Promise<boolean> {
    return (await this.db.run('INSERT INTO seen_events (event_id, seen_at) VALUES (?, ?) ON CONFLICT (event_id) DO NOTHING', [eventId, at])) > 0;
  }

  async recordUnattributed(event: UnattributedEvent): Promise<void> {
    await this.db.run('INSERT INTO unattributed_events (event_id, account_id, event, received_at, reason, body) VALUES (?, ?, ?, ?, ?, ?)', [event.eventId, event.accountId, event.event, event.receivedAt, event.reason, event.body.slice(0, UNATTRIBUTED_BODY_CHARS)]);
    await this.db.run(`DELETE FROM unattributed_events WHERE id NOT IN (SELECT id FROM unattributed_events ORDER BY id DESC LIMIT ${UNATTRIBUTED_KEEP})`);
  }

  async listUnattributed(limit: number): Promise<UnattributedEvent[]> {
    const rows = await this.db.query<{ event_id: string; account_id: string | null; event: string; received_at: string; reason: string; body: string }>('SELECT * FROM unattributed_events ORDER BY id DESC LIMIT ?', [limit]);
    return rows.map((row) => ({ eventId: row.event_id, accountId: row.account_id, event: row.event, receivedAt: row.received_at, reason: row.reason, body: row.body }));
  }

  async pruneEvents(before: Date): Promise<void> {
    const cutoff = before.toISOString();
    await this.db.run('DELETE FROM seen_events WHERE seen_at < ?', [cutoff]);
    // A message nobody asked this app to send is only kept for as long as an event ids are.
    await this.db.run("DELETE FROM messages WHERE send_id = '' AND created_at < ?", [cutoff]);
  }
}

export class SqlStore extends SqlOps implements Store {
  constructor(readonly backend: Backend) {
    super(backend);
  }

  atomically<T>(work: (ops: StoreOps) => Promise<T>): Promise<T> {
    return this.backend.transaction((tx) => work(new SqlOps(tx)));
  }

  close(): Promise<void> {
    return this.backend.close();
  }
}
