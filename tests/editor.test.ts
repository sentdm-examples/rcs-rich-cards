import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { exampleDraft, ownValue, toMessage } from '../components/editor.ts';
import { validate } from '../src/validate.ts';

describe('the composer draft', () => {
  test('a variable named like a property of every object is an undeclared sample, not a function', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const draft = { ...exampleDraft('reminder'), description: `Hi {{${name}}}, please confirm your tasting tomorrow at ten.`, samples: {} };
      const message = toMessage(draft);
      assert.deepEqual(Object.keys(message.variables ?? {}), [name]);
      assert.equal(Object.getOwnPropertyDescriptor(message.variables, name)?.value, '', name);
      assert.ok(validate(message).some((issue) => issue.rule === 'variable-sample'), name);
    }
  });

  test('ownValue reads own entries only', () => {
    assert.equal(ownValue({ a: 'x' }, 'a'), 'x');
    assert.equal(ownValue({ a: 'x' }, 'constructor'), undefined);
    assert.equal(ownValue({}, '__proto__'), undefined);
  });
});
