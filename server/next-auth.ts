import 'server-only';
import { cookies } from 'next/headers';
import { getRuntime } from './runtime';
import { SESSION_COOKIE } from './sessions';

// Used by server components to decide what to render or where to redirect. Mirrors the check the API makes on every request.
export async function signedIn(): Promise<boolean> {
  const { sessions } = await getRuntime();
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  return sessions.valid(value ? `${SESSION_COOKIE}=${value}` : null, Date.now());
}
