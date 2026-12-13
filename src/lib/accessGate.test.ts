import { describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import {
  createAccessGate,
  gateResponse,
  passwordFromHeader,
  passwordMatches,
  type GateEnv,
} from './accessGate.server';

const basic = (user: string, password: string) =>
  `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`;

const req = (authorization?: string) =>
  new Request('https://crm.example/login', {
    headers: authorization ? { authorization } : {},
  });

describe('access gate', () => {
  it('lets every request through when no password is set outside production', () => {
    for (const vercelEnv of [undefined, 'preview', 'development', '']) {
      expect(gateResponse(req(), { password: undefined, vercelEnv })).toBeNull();
      expect(gateResponse(req(), { password: '  ', vercelEnv })).toBeNull();
    }
  });

  it('serves the setup page, not the app, in production with no password', async () => {
    for (const password of [undefined, '', '   ']) {
      const res = gateResponse(req(), { password, vercelEnv: 'production' });
      expect(res?.status).toBe(503);
      expect(res?.headers.get('content-type')).toMatch(/text\/html/);
      expect(res?.headers.get('cache-control')).toBe('no-store');
      expect(await res?.text()).toContain('LIT_ACCESS_PASSWORD');
    }
  });

  it('asks for Basic auth when a password is set, in any environment', () => {
    for (const vercelEnv of [undefined, 'preview', 'production']) {
      const res = gateResponse(req(), { password: 's3cret-pass', vercelEnv });
      expect(res?.status).toBe(401);
      expect(res?.headers.get('www-authenticate')).toMatch(/^Basic realm=/);
    }
  });

  it('lets the right password through whatever the user name, and refuses a wrong one', () => {
    const env: GateEnv = { password: 's3cret-pass', vercelEnv: 'production' };
    expect(gateResponse(req(basic('anyone', 's3cret-pass')), env)).toBeNull();
    expect(gateResponse(req(basic('', 's3cret-pass')), env)).toBeNull();
    expect(gateResponse(req(basic('anyone', 'wrong')), env)?.status).toBe(401);
    expect(gateResponse(req(basic('anyone', 's3cret-pass ')), env)?.status).toBe(401);
    expect(gateResponse(req('Bearer s3cret-pass'), env)?.status).toBe(401);
  });

  it('is off on purpose with LIT_ACCESS_PASSWORD=off, even in production', () => {
    expect(gateResponse(req(), { password: 'off', vercelEnv: 'production' })).toBeNull();
  });

  it('parses Basic headers and refuses malformed ones', () => {
    expect(passwordFromHeader(basic('u', 'p:w'))).toBe('p:w');
    expect(passwordFromHeader(null)).toBeNull();
    expect(passwordFromHeader('Basic !!!')).toBeNull();
    expect(passwordFromHeader(`Basic ${Buffer.from('nocolon').toString('base64')}`)).toBeNull();
    expect(passwordMatches(null, 'x')).toBe(false);
    expect(passwordMatches('', '')).toBe(false);
  });

  it('as a hook: stops the request before resolve, or resolves it', async () => {
    const resolve = vi.fn(() => new Response('app'));
    let env: GateEnv = { password: undefined, vercelEnv: 'production' };
    const handle = createAccessGate(() => env);
    const event = (authorization?: string) => ({ request: req(authorization) }) as RequestEvent;

    const stopped = await handle({ event: event(), resolve });
    expect(stopped.status).toBe(503);
    expect(resolve).not.toHaveBeenCalled();

    env = { password: 'pw-123456', vercelEnv: 'production' };
    expect((await handle({ event: event(), resolve })).status).toBe(401);
    expect(resolve).not.toHaveBeenCalled();

    const passed = await handle({ event: event(basic('x', 'pw-123456')), resolve });
    expect(await passed.text()).toBe('app');
    expect(resolve).toHaveBeenCalledTimes(1);
  });
});
