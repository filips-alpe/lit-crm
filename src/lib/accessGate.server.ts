import { createHash, timingSafeEqual } from 'node:crypto';
import type { Handle } from '@sveltejs/kit';

/**
 * The deploy access gate, ported from Overwatch's `deploy/gate.ts`. Login is username-only until
 * real auth lands (LIT-10): anyone who reaches `/login` can sign in as any listed user. A public
 * deploy therefore needs one shared secret in front of the whole site.
 *
 * - `LIT_ACCESS_PASSWORD` set: HTTP Basic auth on every request (the user name is ignored).
 * - `LIT_ACCESS_PASSWORD=off`: no gate, on purpose (the site is open to anyone with the address).
 * - not set and `VERCEL_ENV=production`: every request gets a 503 page that says to set it, so a
 *   fresh production deploy never shows the open login picker.
 * - not set anywhere else (local dev, tests, Vercel previews): no gate.
 */

/** The `LIT_ACCESS_PASSWORD` value that turns the gate off on purpose. */
export const GATE_OFF = 'off';

const REALM = 'lit-crm';

export type GateEnv = { password: string | undefined; vercelEnv: string | undefined };

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** The password part of an `Authorization: Basic base64(user:password)` header; null when absent or malformed. */
export function passwordFromHeader(header: string | null): string | null {
  if (!header) return null;
  const match = /^Basic\s+([A-Za-z0-9+/=_-]+)\s*$/i.exec(header);
  if (!match) return null;
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  return colon < 0 ? null : decoded.slice(colon + 1);
}

/** Constant-time comparison (both sides hashed first, so lengths do not leak). */
export function passwordMatches(offered: string | null, expected: string): boolean {
  if (offered === null || expected === '') return false;
  return timingSafeEqual(digest(offered), digest(expected));
}

const SETUP_PAGE = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Set LIT_ACCESS_PASSWORD</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 40rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">
<h1>Set LIT_ACCESS_PASSWORD</h1>
<p>This production deployment has no access password, so it refuses every request. Sign-in is username-only for now: without a password in front of it, anyone with this address could sign in as any user.</p>
<p>In the Vercel project, open Settings &rarr; Environment Variables, add <code>LIT_ACCESS_PASSWORD</code> for Production with a long random value, and redeploy. Visitors then enter that password (any user name) before the login page.</p>
<p>To run the site open on purpose, set <code>LIT_ACCESS_PASSWORD=off</code>.</p>
</body>
</html>
`;

/** null = let the request through; otherwise the response that stops it. */
export function gateResponse(request: Request, env: GateEnv): Response | null {
  const expected = (env.password ?? '').trim();
  if (expected === GATE_OFF) return null;
  if (expected === '') {
    if (env.vercelEnv !== 'production') return null;
    return new Response(SETUP_PAGE, {
      status: 503,
      headers: { 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' },
    });
  }
  if (passwordMatches(passwordFromHeader(request.headers.get('authorization')), expected)) {
    return null;
  }
  return new Response('Enter the access password for this lit-crm site.', {
    status: 401,
    headers: {
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      'www-authenticate': `Basic realm="${REALM}", charset="UTF-8"`,
    },
  });
}

/** The hook; `readEnv` is read per request so a changed variable needs no code path of its own. */
export function createAccessGate(readEnv: () => GateEnv): Handle {
  return ({ event, resolve }) => gateResponse(event.request, readEnv()) ?? resolve(event);
}
