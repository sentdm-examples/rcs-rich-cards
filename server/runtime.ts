import { createRuntime, type Runtime } from './bootstrap';

const globalStore = globalThis as typeof globalThis & { __rcsRuntime?: Promise<Runtime> };

export function getRuntime(): Promise<Runtime> {
  globalStore.__rcsRuntime ??= createRuntime().catch((error) => {
    globalStore.__rcsRuntime = undefined;
    throw error;
  });
  return globalStore.__rcsRuntime;
}
