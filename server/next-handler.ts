import { json } from '../src/http.ts';
import { getRuntime, getShutdown } from './runtime';

type Surface = 'api' | 'webhook';

// Connects a Next.js route file to the handler of one surface. A failure the handler did not expect answers 500 without detail, and for the
// webhook that makes Sent deliver the event again. The request is counted while it runs, so that a stop waits for it.
export const handle = (surface: Surface) => async (req: Request): Promise<Response> =>
  getShutdown().track(async () => {
    try {
      const runtime = await getRuntime();
      return await runtime[surface](req);
    } catch (error) {
      // The detail can name configuration problems or database hosts, so it stays in the server log.
      console.error(error instanceof Error ? error.message : error);
      return json({ error: 'The server could not handle the request.' }, 500);
    }
  });
