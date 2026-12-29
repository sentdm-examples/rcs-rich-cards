import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import pg from 'pg';
import { PostgresStore } from '../server/postgres-store';
import { SqliteStore } from '../server/sqlite-store';
import type { SqlStore } from '../server/sql-store';
import { toTemplatePayload } from '../src/compose.ts';
import { reminderCard, shippedCard } from '../src/examples.ts';
import { applyEvent, READ_PRICE, stubMessage } from '../src/ingest.ts';
import { createMemoryStore, type MessageRecord, type ReplyRecord, type SendRecord, type Store, type TemplateRecord, UNATTRIBUTED_KEEP } from '../src/store.ts';

// One suite, run against every store that implements the interface: the memory store, SQLite in memory, and Postgres when TEST_DATABASE_URL names a
// database that this suite may empty.

const TABLES = ['templates', 'sends', 'messages', 'replies', 'opt_outs', 'seen_events', 'unattributed_events'];

const backends: { name: string; open: () => Promise<Store>; skip?: string }[] = [
  { name: 'memory store', open: async () => createMemoryStore() },
  { name: 'SQLite store', open: async () => new SqliteStore(':memory:') },
  {
    name: 'Postgres store',
    skip: process.env.TEST_DATABASE_URL ? undefined : 'set TEST_DATABASE_URL',
    open: async () => {
      const store = await PostgresStore.connect(process.env.TEST_DATABASE_URL ?? '', 2);
      for (const table of TABLES) await (store as SqlStore).backend.run(`DELETE FROM ${table}`);
      return store;
    },
  },
];

const PHONE = '+12125550142';
const OTHER = '+12125550143';
const t = (minute: number) => `2025-10-31T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00.000Z`;

const send = (id: string, minute: number, over: Partial<SendRecord> = {}): SendRecord => ({
  id,
  requestId: `request-${id}`,
  templateId: 'tpl-1',
  to: PHONE,
  mode: 'auto',
  values: { firstName: 'Maya' },
  idempotencyKey: `key-${id}`,
  requestJson: '{"to":["+12125550142"]}',
  state: 'prepared',
  attempts: 0,
  retryable: false,
  errorCode: null,
  error: null,
  simulated: false,
  createdAt: t(minute),
  updatedAt: t(minute),
  ...over,
});

const message = (id: string, minute: number, over: Partial<MessageRecord> = {}): MessageRecord => ({ ...stubMessage(id, PHONE, t(minute)), sendId: 'send-1', ...over });

const reply = (id: string, minute: number, over: Partial<ReplyRecord> = {}): ReplyRecord => ({
  id,
  from: PHONE,
  channel: 'rcs',
  text: 'Confirm',
  receivedAt: t(minute),
  sendId: 'send-1',
  actionIndex: 0,
  actionLabel: 'Confirm',
  via: 'label',
  optOut: false,
  createdAt: t(minute),
  ...over,
});

const template = (id: string, minute: number, over: Partial<TemplateRecord> = {}): TemplateRecord => ({
  id,
  definition: reminderCard,
  payload: toTemplatePayload(reminderCard),
  sentId: `sent-${id}`,
  status: 'APPROVED',
  channels: ['sms', 'rcs'],
  simulated: false,
  createdAt: t(minute),
  updatedAt: t(minute),
  ...over,
});

for (const backend of backends) {
  describe(backend.name, { skip: backend.skip }, () => {
    let store: Store;
    beforeEach(async () => {
      store = await backend.open();
    });
    afterEach(async () => {
      await store.close();
    });

    test('templates: save, update, get, by Sent id, newest first', async () => {
      await store.saveTemplate(template('a', 1));
      await store.saveTemplate(template('b', 2, { definition: shippedCard, payload: toTemplatePayload(shippedCard) }));
      await store.saveTemplate(template('c', 3, { sentId: null, status: 'DRAFT', channels: [], simulated: true }));
      assert.deepEqual(await store.getTemplate('a'), template('a', 1));
      assert.equal(await store.getTemplate('missing'), null);
      assert.equal((await store.getTemplateBySentId('sent-b'))?.id, 'b');
      assert.equal(await store.getTemplateBySentId('sent-zzz'), null);
      assert.deepEqual((await store.listTemplates()).map((x) => x.id), ['c', 'b', 'a']);
      await store.saveTemplate(template('a', 1, { status: 'REJECTED', channels: ['sms'], updatedAt: t(9) }));
      const updated = await store.getTemplate('a');
      assert.equal(updated?.status, 'REJECTED');
      assert.deepEqual(updated?.channels, ['sms']);
      assert.equal((await store.listTemplates()).length, 3);
      assert.equal((await store.getTemplate('c'))?.sentId, null);
    });

    test('insertSend: a second send with the same requestId returns the first', async () => {
      const first = await store.insertSend(send('s1', 1, { requestId: 'shared-request' }));
      assert.equal(first.created, true);
      assert.deepEqual(first.send, send('s1', 1, { requestId: 'shared-request' }));
      const second = await store.insertSend(send('s2', 2, { requestId: 'shared-request', idempotencyKey: 'another-key', requestJson: '{"other":true}' }));
      assert.equal(second.created, false);
      assert.equal(second.send.id, 's1');
      assert.equal(second.send.idempotencyKey, 'key-s1');
      assert.equal(second.send.requestJson, '{"to":["+12125550142"]}');
      assert.deepEqual((await store.listSends(10)).map((x) => x.id), ['s1']);
      assert.equal(await store.getSend('s2'), null);
    });

    test('insertSend: concurrent inserts of one requestId create one', async () => {
      const results = await Promise.all([1, 2, 3, 4].map((n) => store.insertSend(send(`s${n}`, n, { requestId: 'one-request' }))));
      assert.equal(results.filter((r) => r.created).length, 1);
      assert.equal(new Set(results.map((r) => r.send.id)).size, 1);
      assert.equal((await store.listSends(10)).length, 1);
    });

    test('saveSend and getSend: the whole record comes back', async () => {
      await store.insertSend(send('s1', 1));
      assert.deepEqual(await store.getSend('s1'), send('s1', 1));
      const next = send('s1', 1, { state: 'uncertain', attempts: 2, retryable: true, errorCode: 'INTERNAL_001', error: 'Sent said 500', updatedAt: t(5) });
      await store.saveSend(next);
      assert.deepEqual(await store.getSend('s1'), next);
      assert.equal(await store.getSend('nope'), null);
    });

    test('a state change is what acceptedSendsTo reads', async () => {
      await store.insertSend(send('s1', 1));
      assert.deepEqual(await store.acceptedSendsTo(PHONE, 5), []);
      await store.saveSend(send('s1', 1, { state: 'accepted' }));
      assert.deepEqual((await store.acceptedSendsTo(PHONE, 5)).map((x) => x.id), ['s1']);
    });

    test('listSends: newest first, limited', async () => {
      for (const [id, minute] of [['s1', 1], ['s3', 3], ['s2', 2]] as const) await store.insertSend(send(id, minute));
      assert.deepEqual((await store.listSends(10)).map((x) => x.id), ['s3', 's2', 's1']);
      assert.deepEqual((await store.listSends(2)).map((x) => x.id), ['s3', 's2']);
      assert.deepEqual((await store.listSends(0)).map((x) => x.id), []);
    });

    test('listSends: the same time is ordered by id, descending', async () => {
      for (const id of ['sa', 'sc', 'sb']) await store.insertSend(send(id, 1));
      assert.deepEqual((await store.listSends(10)).map((x) => x.id), ['sc', 'sb', 'sa']);
    });

    test('acceptedSendsTo: the newest accepted sends to that number only, newest first, limited', async () => {
      await store.insertSend(send('s1', 1, { state: 'accepted' }));
      await store.insertSend(send('s2', 2, { state: 'accepted' }));
      await store.insertSend(send('s3', 3, { state: 'rejected' }));
      await store.insertSend(send('s4', 4, { state: 'uncertain' }));
      await store.insertSend(send('s5', 5, { state: 'prepared' }));
      await store.insertSend(send('s6', 6, { state: 'accepted', to: OTHER }));
      assert.deepEqual((await store.acceptedSendsTo(PHONE, 10)).map((x) => x.id), ['s2', 's1']);
      assert.deepEqual((await store.acceptedSendsTo(PHONE, 1)).map((x) => x.id), ['s2']);
      assert.deepEqual((await store.acceptedSendsTo(OTHER, 10)).map((x) => x.id), ['s6']);
      assert.deepEqual(await store.acceptedSendsTo('+12125550199', 10), []);
    });

    test('saveMessage is an upsert', async () => {
      await store.saveMessage(message('m1', 1));
      await store.saveMessage(message('m1', 1, { status: 'DELIVERED', channel: 'rcs', attempts: ['rcs'], price: 0.01, charges: ['c1'], body: 'Hello' }));
      const found = await store.getMessage('m1');
      assert.equal(found?.status, 'DELIVERED');
      assert.deepEqual(found?.attempts, ['rcs']);
      assert.deepEqual(found?.charges, ['c1']);
      assert.equal(found?.price, 0.01);
      assert.equal(found?.body, 'Hello');
      assert.equal((await store.listMessages(10)).length, 1);
      assert.equal(await store.getMessage('missing'), null);
    });

    test('a price read from Sent keeps its marker and its digits, and a charge replaces it inside one transaction', async () => {
      await store.saveMessage(message('m1', 1, { status: 'DELIVERED', price: 0.126, charges: [READ_PRICE] }));
      assert.deepEqual((await store.getMessage('m1'))?.charges, [READ_PRICE]);
      assert.equal((await store.getMessage('m1'))?.price, 0.126);
      const outcome = await store.atomically((ops) =>
        applyEvent(ops, { kind: 'charged', accountId: null, messageId: 'm1', chargeId: 'charge-1', price: 0.126, at: '2026-12-29T13:28:29.000Z' }, new Date('2026-12-29T13:28:30.000Z')),
      );
      assert.equal(outcome, 'applied');
      const found = await store.getMessage('m1');
      assert.equal(found?.price, 0.126);
      assert.deepEqual(found?.charges, ['charge-1']);
    });

    test('saveMessage: a stub filled in by a send changes its sendId and its place in the list', async () => {
      await store.saveMessage(message('m1', 1, { sendId: '' }));
      assert.deepEqual(await store.listMessages(10), []);
      await store.saveMessage(message('m1', 2, { sendId: 'send-9' }));
      assert.deepEqual((await store.listMessages(10)).map((m) => [m.id, m.sendId]), [['m1', 'send-9']]);
    });

    test('listMessages hides stubs, shows newest first and honours the limit', async () => {
      await store.saveMessage(message('m1', 1));
      await store.saveMessage(message('m2', 2));
      await store.saveMessage(message('m3', 3));
      await store.saveMessage(message('stub', 4, { sendId: '' }));
      assert.deepEqual((await store.listMessages(10)).map((m) => m.id), ['m3', 'm2', 'm1']);
      assert.deepEqual((await store.listMessages(2)).map((m) => m.id), ['m3', 'm2']);
      assert.equal((await store.getMessage('stub'))?.sendId, '');
    });

    test('insertReply stores a reply once', async () => {
      assert.equal(await store.insertReply(reply('r1', 1)), true);
      assert.equal(await store.insertReply(reply('r1', 1, { text: 'Changed' })), false);
      const [found] = await store.listReplies(10);
      assert.deepEqual(found, reply('r1', 1));
    });

    test('listReplies: newest received first, limited, with null fields kept', async () => {
      await store.insertReply(reply('r1', 1));
      await store.insertReply(reply('r3', 3, { sendId: null, actionIndex: null, actionLabel: null, via: null, text: 'free text' }));
      await store.insertReply(reply('r2', 2, { optOut: true, text: 'STOP' }));
      assert.deepEqual((await store.listReplies(10)).map((r) => r.id), ['r3', 'r2', 'r1']);
      assert.deepEqual((await store.listReplies(1)).map((r) => r.id), ['r3']);
      const [newest, middle] = await store.listReplies(10);
      assert.deepEqual([newest?.sendId, newest?.actionIndex, newest?.via], [null, null, null]);
      assert.equal(middle?.optOut, true);
    });

    test('setOptOut: none, set, and an older signal is ignored', async () => {
      assert.equal(await store.getOptOut(PHONE), null);
      await store.setOptOut({ phone: PHONE, optedOut: true, at: t(30) });
      assert.deepEqual(await store.getOptOut(PHONE), { phone: PHONE, optedOut: true, at: t(30) });
      await store.setOptOut({ phone: PHONE, optedOut: false, at: t(20) });
      assert.deepEqual(await store.getOptOut(PHONE), { phone: PHONE, optedOut: true, at: t(30) });
      await store.setOptOut({ phone: PHONE, optedOut: false, at: t(40) });
      assert.deepEqual(await store.getOptOut(PHONE), { phone: PHONE, optedOut: false, at: t(40) });
      assert.equal(await store.getOptOut(OTHER), null);
    });

    test('setOptOut: a signal with the same time replaces the stored one', async () => {
      await store.setOptOut({ phone: PHONE, optedOut: true, at: t(30) });
      await store.setOptOut({ phone: PHONE, optedOut: false, at: t(30) });
      assert.equal((await store.getOptOut(PHONE))?.optedOut, false);
    });

    test('claimEvent is true once and then false', async () => {
      assert.equal(await store.claimEvent('evt-1', t(1)), true);
      assert.equal(await store.claimEvent('evt-1', t(2)), false);
      assert.equal(await store.claimEvent('evt-2', t(2)), true);
    });

    test('concurrent claims of one id give one winner', async () => {
      const results = await Promise.all([1, 2, 3, 4, 5].map(() => store.claimEvent('evt-race', t(1))));
      assert.equal(results.filter(Boolean).length, 1);
    });

    test('two transactions that each read a message and then write it keep both changes, whichever commits first', async () => {
      const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
      for (let round = 0; round < 10; round += 1) {
        const id = `race-${round}`;
        await Promise.all([
          // The webhook: a status event for a message the send has not stored yet.
          store.atomically(async (ops) => {
            const found = (await ops.getMessage(id)) ?? stubMessage(id, PHONE, t(1));
            await pause();
            await ops.saveMessage({ ...found, status: 'DELIVERED', channel: 'rcs', attempts: ['rcs'] });
          }),
          // The answer to POST /v3/messages: the send claims the message.
          store.atomically(async (ops) => {
            const found = (await ops.getMessage(id)) ?? stubMessage(id, PHONE, t(1));
            await pause();
            await ops.saveMessage({ ...found, sendId: 'send-1' });
          }),
        ]);
        const stored = await store.getMessage(id);
        assert.equal(stored?.sendId, 'send-1', `round ${round}: the send's claim was lost`);
        assert.equal(stored?.status, 'DELIVERED', `round ${round}: the status was lost`);
      }
      assert.equal((await store.listMessages(50)).length, 10);
    });

    test('atomically returns what the work returns and keeps its writes', async () => {
      const value = await store.atomically(async (ops) => {
        await ops.claimEvent('evt-1', t(1));
        await ops.saveMessage(message('m1', 1));
        assert.ok(await ops.getMessage('m1'), 'the work sees its own write');
        return 42;
      });
      assert.equal(value, 42);
      assert.equal(await store.claimEvent('evt-1', t(2)), false);
      assert.ok(await store.getMessage('m1'));
    });

    test('atomically rolls back every write when the work throws, and the claim is released', async () => {
      await assert.rejects(
        store.atomically(async (ops) => {
          assert.equal(await ops.claimEvent('evt-1', t(1)), true);
          await ops.saveMessage(message('m1', 1));
          await ops.insertReply(reply('r1', 1));
          await ops.setOptOut({ phone: PHONE, optedOut: true, at: t(1) });
          await ops.saveTemplate(template('a', 1));
          await ops.insertSend(send('s1', 1));
          throw new Error('the write failed');
        }),
        /the write failed/,
      );
      assert.equal(await store.getMessage('m1'), null);
      assert.deepEqual(await store.listReplies(10), []);
      assert.equal(await store.getOptOut(PHONE), null);
      assert.equal(await store.getTemplate('a'), null);
      assert.equal(await store.getSend('s1'), null);
      assert.equal(await store.claimEvent('evt-1', t(2)), true, 'the claim was released');
    });

    test('a transaction that fails does not stop the next one', async () => {
      await assert.rejects(
        store.atomically(async () => {
          throw new Error('first');
        }),
        /first/,
      );
      assert.equal(await store.atomically(async (ops) => ops.claimEvent('evt-2', t(1))), true);
    });

    test('transactions that run together do not see each other half done', async () => {
      const order: string[] = [];
      await Promise.all([
        store.atomically(async (ops) => {
          order.push('a start');
          await ops.claimEvent('evt-a', t(1));
          await ops.saveMessage(message('ma', 1));
          order.push('a end');
        }),
        store.atomically(async (ops) => {
          order.push('b start');
          await ops.claimEvent('evt-b', t(1));
          await ops.saveMessage(message('mb', 1));
          order.push('b end');
        }),
      ]);
      assert.deepEqual(order, ['a start', 'a end', 'b start', 'b end']);
    });

    test('recordUnattributed keeps the newest and at most 200', async () => {
      assert.equal(UNATTRIBUTED_KEEP, 200);
      for (let n = 0; n < 205; n += 1) {
        await store.recordUnattributed({ eventId: `evt-${n}`, accountId: n % 2 === 0 ? 'other-account' : null, event: 'status', receivedAt: t(n), reason: 'the event belongs to another account', body: `{"n":${n}}` });
      }
      const all = await store.listUnattributed(1000);
      assert.equal(all.length, 200);
      assert.equal(all[0]?.eventId, 'evt-204');
      assert.equal(all[199]?.eventId, 'evt-5');
      assert.deepEqual(all[0], { eventId: 'evt-204', accountId: 'other-account', event: 'status', receivedAt: t(204), reason: 'the event belongs to another account', body: '{"n":204}' });
      assert.equal(all[1]?.accountId, null);
      assert.equal((await store.listUnattributed(3)).length, 3);
    });

    test('pruneEvents removes old claims and old stubs, and keeps the recent ones and every real message', async () => {
      await store.claimEvent('old-event', t(1));
      await store.claimEvent('new-event', t(500));
      await store.saveMessage(message('old-stub', 1, { sendId: '' }));
      await store.saveMessage(message('new-stub', 500, { sendId: '' }));
      await store.saveMessage(message('old-real', 1, { sendId: 'send-1' }));
      await store.pruneEvents(new Date(t(100)));
      assert.equal(await store.claimEvent('old-event', t(600)), true, 'the old claim was removed');
      assert.equal(await store.claimEvent('new-event', t(600)), false, 'the new claim was kept');
      assert.equal(await store.getMessage('old-stub'), null);
      assert.ok(await store.getMessage('new-stub'));
      assert.ok(await store.getMessage('old-real'));
    });

    test('pruneEvents does not touch sends, replies, templates or opt outs', async () => {
      await store.insertSend(send('s1', 1));
      await store.insertReply(reply('r1', 1));
      await store.saveTemplate(template('a', 1));
      await store.setOptOut({ phone: PHONE, optedOut: true, at: t(1) });
      await store.pruneEvents(new Date(t(1000)));
      assert.ok(await store.getSend('s1'));
      assert.equal((await store.listReplies(10)).length, 1);
      assert.ok(await store.getTemplate('a'));
      assert.equal((await store.getOptOut(PHONE))?.optedOut, true);
    });

    test('what comes back is a copy: changing it does not change the store', async () => {
      await store.saveMessage(message('m1', 1, { attempts: ['rcs'] }));
      const found = await store.getMessage('m1');
      assert.ok(found);
      found.attempts.push('sms');
      found.status = 'FAILED';
      const again = await store.getMessage('m1');
      assert.deepEqual(again?.attempts, ['rcs']);
      assert.equal(again?.status, 'QUEUED');
    });

    test('text that is not ASCII survives the round trip', async () => {
      const text = 'Caf\u00e9 \u{1F600} \u4e2d\u6587 <b>"quoted"</b> \'x\'';
      await store.insertReply(reply('r1', 1, { text }));
      assert.equal((await store.listReplies(1))[0]?.text, text);
    });
  });
}

test('Postgres: a connection lost while a transaction runs rejects that call and does not end the process', { skip: process.env.TEST_DATABASE_URL ? undefined : 'set TEST_DATABASE_URL' }, async () => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.searchParams.set('application_name', 'rcs_lost_connection_test');
  const store = await PostgresStore.connect(url.toString(), 3);
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  admin.on('error', () => undefined);
  await admin.connect();
  const killer = setInterval(() => void admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'rcs_lost_connection_test'").catch(() => undefined), 40);
  let finished = 0;
  let rejected = 0;
  try {
    await Promise.all(
      Array.from({ length: 12 }, (_, worker) =>
        (async () => {
          for (let round = 0; round < 25; round += 1) {
            try {
              await store.atomically(async (ops) => {
                const message = (await ops.getMessage(`lost-${worker}`)) ?? stubMessage(`lost-${worker}`, PHONE, t(1));
                await ops.saveMessage({ ...message, charges: [...message.charges, `charge-${round}`] });
                await ops.claimEvent(`lost-${worker}-${round}`, t(1));
              });
              finished += 1;
            } catch {
              rejected += 1;
            }
          }
        })(),
      ),
    );
  } finally {
    clearInterval(killer);
    await admin.end();
    await store.close();
  }
  assert.equal(finished + rejected, 300);
});
