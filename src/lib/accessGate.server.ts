import { createHash, timingSafeEqual } from 'node:crypto';
import type { Handle } from '@sveltejs/kit';

/**
 * Optional access gate, ported from Overwatch's `deploy/gate.ts`. lit-crm ships open (username-only
 * login) so a fresh deploy works as a demo; projects add their own auth. Until they do, one shared
 * secret can sit in front of the whole site:
 *
 * - `LIT_ACCESS_PASSWORD` set: HTTP Basic auth on every request (the user name is ignored).
 * - not set, empty or `off`: no gate.
 */

/** The `LIT_ACCESS_PASSWORD` value that turns the gate off on purpose. */
export const GATE_OFF = 'off';

const REALM = 'lit-crm';

export type GateEnv = { password: string | undefined };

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

/** null = let the request through; otherwise the response that stops it. */
export function gateResponse(request: Request, env: GateEnv): Response | null {
  const expected = (env.password ?? '').trim();
  if (expected === '' || expected === GATE_OFF) return null;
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
