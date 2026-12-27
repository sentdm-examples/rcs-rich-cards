import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;

// Starts the offline demo without sample traffic, for the screenshot and GIF scripts, and returns the function that stops it. It needs a build
// (npm run build) and uses it when there is one.
export async function startDemo(appPort: number, mockPort: number): Promise<() => void> {
  const production = existsSync(join(ROOT, '.next', 'BUILD_ID'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/demo.ts', ...(production ? ['--production'] : []), '--no-seed'], {
    cwd: ROOT,
    env: { ...process.env, DEMO_APP_PORT: String(appPort), DEMO_MOCK_PORT: String(mockPort) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    let seen = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      seen += chunk.toString();
      if (seen.includes('The demo is running.')) resolve();
    });
    child.once('exit', (code) => reject(new Error(`The demo stopped with code ${code}.`)));
  });
  return () => void child.kill('SIGTERM');
}
