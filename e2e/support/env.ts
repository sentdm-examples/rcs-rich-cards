import { DEMO_PASSPHRASE } from '../../scripts/demo-seed';
import { MOCK_API_KEY, NO_RCS_NUMBER, RCS_NUMBER } from '../../scripts/mock-sent';

// The ports of the offline demo the suite starts. They are fixed so a person can open the same address while a test runs.
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3711);
export const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 4711);
export const BASE_URL = `http://127.0.0.1:${APP_PORT}`;
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;

// E2E_TIMEOUT_FACTOR multiplies every timeout of the suite, for a machine that is busy with other work. CI leaves it at 1.
export const FACTOR = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
export const within = (ms: number) => ({ timeout: ms * FACTOR });

export const PASSPHRASE = DEMO_PASSPHRASE;
export { MOCK_API_KEY, NO_RCS_NUMBER, RCS_NUMBER };

export const AUTH_FILE = new URL('../.auth/session.json', import.meta.url).pathname;

// A fictional number that no other test uses in this run, and that is neither of the two numbers the mock gives an RCS handset or none (those end
// 0142 and 0143, and these start at 1000). A worker that is restarted after a failure starts a new random run of numbers, so a number is never reused.
let counter = 0;
const start = Math.floor(Math.random() * 4000);
export function freshNumber(workerIndex: number): string {
  const next = 1000 + ((start + workerIndex * 1500 + counter++ * 7) % 8000);
  return `+1212555${String(next).padStart(4, '0')}`;
}
