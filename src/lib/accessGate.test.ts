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
  it('is open by default: no password, empty or off lets every request through', () => {
    for (const password of [undefined, '', '   ', 'off']) {
      expect(gateResponse(req(), { password })).toBeNull();
    }
  });

  it('asks for Basic auth when a password is set', () => {
    const res = gateResponse(req(), { password: 's3cret-pass' });
    expect(res?.status).toBe(401);
    expect(res?.headers.get('www-authenticate')).toMatch(/^Basic realm=/);
  });

  it('lets the right password through whatever the user name, and refuses a wrong one', () => {
    const env: GateEnv = { password: 's3cret-pass' };
    expect(gateResponse(req(basic('anyone', 's3cret-pass')), env)).toBeNull();
    expect(gateResponse(req(basic('', 's3cret-pass')), env)).toBeNull();
    expect(gateResponse(req(basic('anyone', 'wrong')), env)?.status).toBe(401);
    expect(gateResponse(req(basic('anyone', 's3cret-pass ')), env)?.status).toBe(401);
    expect(gateResponse(req('Bearer s3cret-pass'), env)?.status).toBe(401);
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
    let env: GateEnv = { password: 'pw-123456' };
    const handle = createAccessGate(() => env);
    const event = (authorization?: string) => ({ request: req(authorization) }) as RequestEvent;

    expect((await handle({ event: event(), resolve })).status).toBe(401);
    expect(resolve).not.toHaveBeenCalled();

    const passed = await handle({ event: event(basic('x', 'pw-123456')), resolve });
    expect(await passed.text()).toBe('app');
    expect(resolve).toHaveBeenCalledTimes(1);

    env = { password: undefined };
    expect(await (await handle({ event: event(), resolve })).text()).toBe('app');
    expect(resolve).toHaveBeenCalledTimes(2);
  });
});
