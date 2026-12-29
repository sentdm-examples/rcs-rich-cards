import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, test } from 'node:test';
import { createShutdown } from '../server/shutdown';

describe('shutdown', () => {
  test('waits for a request that runs, closes the store, and exits with 0', async () => {
    const events: string[] = [];
    const shutdown = createShutdown({ close: async () => void events.push('closed'), exit: (code) => void events.push(`exit ${code}`), graceMs: 2000 });
    const request = shutdown.track(async () => {
      await delay(120);
      events.push('request done');
      return 'answer';
    });
    const stopped = shutdown.stop();
    assert.equal(await request, 'answer');
    await stopped;
    assert.deepEqual(events, ['request done', 'closed', 'exit 0']);
  });

  test('stops at once when nothing runs, and a second stop is the first', async () => {
    const events: string[] = [];
    const shutdown = createShutdown({ close: async () => void events.push('closed'), exit: (code) => void events.push(`exit ${code}`) });
    await Promise.all([shutdown.stop(), shutdown.stop()]);
    assert.deepEqual(events, ['closed', 'exit 0']);
  });

  test('gives up on a request that does not end within the grace time, and exits with 1', async () => {
    const events: string[] = [];
    const shutdown = createShutdown({ close: async () => void events.push('closed'), exit: (code) => void events.push(`exit ${code}`), graceMs: 80 });
    void shutdown.track(() => delay(2000));
    await shutdown.stop();
    assert.deepEqual(events, ['closed', 'exit 1']);
  });

  test('a request that fails is not counted any more, and a store that cannot be closed exits with 1', async () => {
    const events: string[] = [];
    const shutdown = createShutdown({
      close: async () => {
        throw new Error('disk gone');
      },
      exit: (code) => void events.push(`exit ${code}`),
    });
    await assert.rejects(
      shutdown.track(async () => {
        throw new Error('boom');
      }),
      /boom/,
    );
    const quiet = console.error;
    console.error = () => undefined;
    try {
      await shutdown.stop();
    } finally {
      console.error = quiet;
    }
    assert.deepEqual(events, ['exit 1']);
  });
});
