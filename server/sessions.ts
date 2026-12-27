import { createHmac, timingSafeEqual } from 'node:crypto';
import { isSecure } from '../src/http.ts';

export const SESSION_COOKIE = 'rcs_console_session';
export const SESSION_MS = 12 * 60 * 60_000;

const DOMAIN = 'rcs-rich-cards:session:v1';

export interface SessionCodec {
  issue(req: Request, now: number): string;
  clear(req: Request): string;
  // True when the cookie was made with this secret and has not expired.
  valid(cookieHeader: string | null | undefined, now: number): boolean;
}

const flags = (req: Request, maxAgeSeconds: number) => `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${isSecure(req) ? '; Secure' : ''}`;

function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

// A cookie holds `expires.signature`. It names nobody and carries nothing else: the console has one passphrase and one role.
export function createSessionCodec(secret: string): SessionCodec {
  const sign = (payload: string) => createHmac('sha256', secret).update(`${DOMAIN}\n${payload}`).digest('base64url');
  const seconds = SESSION_MS / 1000;

  return {
    issue(req, now) {
      const expires = String(now + SESSION_MS);
      return `${SESSION_COOKIE}=${expires}.${sign(expires)}; ${flags(req, seconds)}`;
    },
    clear: (req) => `${SESSION_COOKIE}=; ${flags(req, 0)}`,
    valid(header, now) {
      const [expires, signature, extra] = (readCookie(header, SESSION_COOKIE) ?? '').split('.');
      if (!expires || !signature || extra !== undefined || !/^\d{1,16}$/.test(expires) || Number(expires) <= now) return false;
      const expected = Buffer.from(sign(expires));
      const given = Buffer.from(signature);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
  };
}
