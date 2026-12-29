import { getRuntime } from '@/server/runtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Liveness of what the app needs to answer: the configuration was read and the database opened. A start that failed answers 503, so that a host that
// checks this address, as Render and the Docker HEALTHCHECK do, does not take a broken start for a good one. It does not call Sent, and it says nothing
// about why it failed: the reason is in the server log.
export async function GET() {
  try {
    await getRuntime();
    return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
