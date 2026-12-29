import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, test } from 'node:test';
import { SqliteStore } from '../server/sqlite-store';
import { errorMessage } from '../src/errors.ts';

describe('errorMessage', () => {
  test('is the message of an error, and the text of anything else', () => {
    assert.equal(errorMessage(new Error('disk is full')), 'disk is full');
    assert.equal(errorMessage('plain'), 'plain');
    assert.equal(errorMessage(42), '42');
  });

  test('an AggregateError with no message, which a connection to localhost makes, gives the messages of its causes once each', () => {
    const refused = (address: string) => Object.assign(new Error(`connect ECONNREFUSED ${address}:5432`), { code: 'ECONNREFUSED' });
    assert.equal(errorMessage(new AggregateError([refused('::1'), refused('127.0.0.1'), refused('127.0.0.1')])), 'connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432');
  });

  test('an error with no message gives its code, or its name', () => {
    assert.equal(errorMessage(Object.assign(new Error(''), { code: 'ECONNRESET' })), 'ECONNRESET');
    assert.equal(errorMessage(new TypeError('')), 'TypeError');
  });
});

describe('SqliteStore', () => {
  test('a store that is opened and closed at once does not end the process with an unhandled rejection', async () => {
    const store = new SqliteStore(':memory:');
    await store.close();
    await delay(100);
  });
});
