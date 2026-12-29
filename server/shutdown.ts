import { setTimeout as delay } from 'node:timers/promises';

// What happens when the process is told to stop, which is what `docker stop`, Render and a deploy do with SIGTERM. The standalone server of Next.js has no
// handler of its own, so the signal ended the process at once with exit code 143, in the middle of a send or of a webhook that was being applied.
// Here the requests of the API and of the webhook that are running are given time to finish, then the store is closed and the process exits with 0.

export interface Shutdown {
  // Runs the work of one request and counts it while it runs.
  track<T>(work: () => Promise<T>): Promise<T>;
  // Waits for the requests that run, closes the store and exits. A second call waits for the first.
  stop(): Promise<void>;
}

export interface ShutdownOptions {
  close: () => Promise<void>;
  exit: (code: number) => void;
  // The longest wait for running requests. Docker kills the container after ten seconds by default, so the wait is shorter than that.
  graceMs?: number;
}

export function createShutdown(options: ShutdownOptions): Shutdown {
  const grace = options.graceMs ?? 8_000;
  let running = 0;
  let stopping: Promise<void> | null = null;

  return {
    async track(work) {
      running += 1;
      try {
        return await work();
      } finally {
        running -= 1;
      }
    },
    stop() {
      stopping ??= (async () => {
        const deadline = Date.now() + grace;
        while (running > 0 && Date.now() < deadline) await delay(25);
        const drained = running === 0;
        try {
          await options.close();
        } catch (error) {
          console.error(error instanceof Error ? error.message : error);
          options.exit(1);
          return;
        }
        options.exit(drained ? 0 : 1);
      })();
      return stopping;
    },
  };
}
