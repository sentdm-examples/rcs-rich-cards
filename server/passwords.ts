import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_BYTES = 32;
const COST = 16384;
const BLOCK = 8;
const PARALLEL = 1;

const derive = (password: string, salt: Buffer): Promise<Buffer> => {
  const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
  scrypt(password, salt, KEY_BYTES, { N: COST, r: BLOCK, p: PARALLEL, maxmem: 64 * 1024 * 1024 }, (error, key) => (error ? reject(error) : resolve(key)));
  return promise;
};

// The passphrase of the console, hashed once at startup with scrypt and a random salt. Checking a login hashes the attempt the same way and
// compares in constant time, so the time taken says nothing about how much of the attempt was right.
export interface Passphrase {
  matches(attempt: string): Promise<boolean>;
}

export async function createPassphrase(passphrase: string): Promise<Passphrase> {
  const salt = randomBytes(16);
  const expected = await derive(passphrase, salt);
  return {
    async matches(attempt) {
      const actual = await derive(attempt, salt);
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    },
  };
}
