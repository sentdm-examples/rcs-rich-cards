import { createRuntime, type Runtime } from './bootstrap';
import { createShutdown, type Shutdown } from './shutdown';

const globalStore = globalThis as typeof globalThis & { __rcsRuntime?: Promise<Runtime>; __rcsShutdown?: Shutdown };

export function getRuntime(): Promise<Runtime> {
  globalStore.__rcsRuntime ??= createRuntime().catch((error) => {
    globalStore.__rcsRuntime = undefined;
    throw error;
  });
  return globalStore.__rcsRuntime;
}

// One for the process. The requests of the API and of the webhook are counted in it, and a SIGTERM or SIGINT stops it (see instrumentation.ts).
export function getShutdown(): Shutdown {
  globalStore.__rcsShutdown ??= createShutdown({
    close: async () => {
      const runtime = await globalStore.__rcsRuntime?.catch(() => undefined);
      await runtime?.store.close();
    },
    exit: (code) => process.exit(code),
  });
  return globalStore.__rcsShutdown;
}
