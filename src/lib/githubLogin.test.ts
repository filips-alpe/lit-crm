import { describe, expect, it, vi } from 'vitest';
import type { Handle, RequestEvent } from '@sveltejs/kit';
import { createAccessGate } from './accessGate.server';
import {
  GITHUB_FAILURES,
  accessGatePassword,
  allowedUsername,
  completeGithubLogin,
  githubConfig,
  parseGithubFailure,
  startGithubLogin,
  type GithubLoginDeps,
} from './githubLogin.server';

const config = { clientId: 'cid-123', clientSecret: 'sekrit-456' };
const ORIGIN = 'https://crm.example';

describe('githubConfig', () => {
  it('is off when neither variable is set (or both are blank)', () => {
    expect(githubConfig({})).toBeNull();
    expect(githubConfig({ GITHUB_CLIENT_ID: ' ', GITHUB_CLIENT_SECRET: '' })).toBeNull();
  });

  it('is on when both are set', () => {
    expect(githubConfig({ GITHUB_CLIENT_ID: ' cid ', GITHUB_CLIENT_SECRET: 's' })).toEqual({
      clientId: 'cid',
      clientSecret: 's',
    });
  });

  it('refuses a half-configured deploy instead of falling back to the open picker', () => {
    expect(() => githubConfig({ GITHUB_CLIENT_ID: 'cid' })).toThrow(/must be set together/);
    expect(() => githubConfig({ GITHUB_CLIENT_SECRET: 's' })).toThrow(/must be set together/);
  });
});

describe('access gate', () => {
  const request = new Request(`${ORIGIN}/login`);
  const run = (handle: Handle) =>
    handle({
      event: { request } as RequestEvent,
      resolve: async () => new Response('page'),
    });

  it('is unchanged when GitHub login is off', async () => {
    expect(accessGatePassword({ LIT_ACCESS_PASSWORD: 'pw' })).toBe('pw');
    expect(accessGatePassword({})).toBeUndefined();
    const res = await run(
      createAccessGate(() => ({ password: accessGatePassword({ LIT_ACCESS_PASSWORD: 'pw' }) })),
    );
    expect(res.status).toBe(401);
  });

  it('is not applied when GitHub login is on, even with LIT_ACCESS_PASSWORD set', async () => {
    const env = {
      LIT_ACCESS_PASSWORD: 'pw',
      GITHUB_CLIENT_ID: 'cid',
      GITHUB_CLIENT_SECRET: 's',
    };
    expect(accessGatePassword(env)).toBeUndefined();
    const res = await run(createAccessGate(() => ({ password: accessGatePassword(env) })));
    expect(res.status).toBe(200);
  });
});

describe('startGithubLogin', () => {
  it('redirects to GitHub with the client id, a callback on this origin, the state and no scope', () => {
    const { location, cookie } = startGithubLogin({
      config,
      origin: ORIGIN,
      redirectTo: '/records/1',
      newState: () => 'state-abc',
    });
    const url = new URL(location);
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('cid-123');
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/login/github/callback`);
    expect(url.searchParams.get('state')).toBe('state-abc');
    expect(url.searchParams.has('scope')).toBe(false);
    expect(location).not.toContain('sekrit');
    expect(cookie).not.toContain('sekrit');
  });

  it('uses a fresh random state each time', () => {
    const a = new URL(startGithubLogin({ config, origin: ORIGIN }).location);
    const b = new URL(startGithubLogin({ config, origin: ORIGIN }).location);
    expect(a.searchParams.get('state')).not.toBe(b.searchParams.get('state'));
    expect(a.searchParams.get('state')!.length).toBeGreaterThanOrEqual(32);
  });
});

describe('allowedUsername', () => {
  const allowlist = new Map([
    ['filips-alpe', 'owner'],
    ['id:42', 'bob'],
  ]);
  it('matches a login case-insensitively', () => {
    expect(allowedUsername(allowlist, { id: 7, login: 'Filips-Alpe' })).toBe('owner');
  });
  it('matches a numeric id even after a rename, and prefers it', () => {
    expect(allowedUsername(allowlist, { id: 42, login: 'renamed' })).toBe('bob');
    expect(allowedUsername(allowlist, { id: 42, login: 'filips-alpe' })).toBe('bob');
  });
  it('admits nobody from an empty allowlist or an unlisted account', () => {
    expect(allowedUsername(new Map(), { id: 7, login: 'filips-alpe' })).toBeNull();
    expect(allowedUsername(allowlist, { id: 7, login: 'mallory' })).toBeNull();
  });
});

describe('parseGithubFailure', () => {
  it('accepts only known codes', () => {
    for (const f of GITHUB_FAILURES) expect(parseGithubFailure(f)).toBe(f);
    expect(parseGithubFailure('<script>')).toBeNull();
    expect(parseGithubFailure(null)).toBeNull();
  });
});

describe('completeGithubLogin', () => {
  const STATE = 'state-abc';
  const started = startGithubLogin({
    config,
    origin: ORIGIN,
    redirectTo: '/records/1',
    newState: () => STATE,
  });
  const input = (over: Partial<Parameters<typeof completeGithubLogin>[1]> = {}) => ({
    code: 'the-code',
    state: STATE,
    oauthError: null,
    cookie: started.cookie,
    ...over,
  });

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });

  type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
  function setup(
    handlers: { token?: Handler; user?: Handler } = {},
    over: Partial<GithubLoginDeps> = {},
  ) {
    const logs: string[] = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://github.com/login/oauth/access_token') {
        return (handlers.token ?? (() => json({ access_token: 'gho_TOKEN' })))(url, init ?? {});
      }
      if (url === 'https://api.github.com/user') {
        return (handlers.user ?? (() => json({ id: 7, login: 'Filips-Alpe' })))(url, init ?? {});
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    const resolveUser = vi.fn(async (username: string) =>
      username === 'owner' ? 'u-owner' : null,
    );
    const deps: GithubLoginDeps = {
      config,
      allowlist: new Map([['filips-alpe', 'owner']]),
      origin: ORIGIN,
      fetch: fetchMock as unknown as typeof fetch,
      resolveUser,
      log: (m) => logs.push(m),
      ...over,
    };
    return { deps, fetchMock, resolveUser, logs };
  }

  it('success: exchanges the code server-side, maps the account and returns the user', async () => {
    const { deps, fetchMock, resolveUser } = setup();
    const result = await completeGithubLogin(deps, input());
    expect(result).toEqual({ ok: true, userId: 'u-owner', redirectTo: '/records/1' });
    expect(resolveUser).toHaveBeenCalledWith('owner');

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0]!;
    expect(tokenUrl).toBe('https://github.com/login/oauth/access_token');
    expect(JSON.parse(String(tokenInit!.body))).toEqual({
      client_id: 'cid-123',
      client_secret: 'sekrit-456',
      code: 'the-code',
      redirect_uri: `${ORIGIN}/login/github/callback`,
    });
    const [, userInit] = fetchMock.mock.calls[1]!;
    expect((userInit!.headers as Record<string, string>).authorization).toBe('Bearer gho_TOKEN');
  });

  it('refuses a state that does not match the cookie, without calling GitHub', async () => {
    const { deps, fetchMock } = setup();
    expect(await completeGithubLogin(deps, input({ state: 'other' }))).toEqual({
      ok: false,
      failure: 'state',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a missing state, a missing cookie and a garbage cookie', async () => {
    const { deps, fetchMock } = setup();
    for (const over of [{ state: null }, { cookie: undefined }, { cookie: 'not-base64-json' }]) {
      expect(await completeGithubLogin(deps, input(over))).toEqual({
        ok: false,
        failure: 'state',
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a missing code', async () => {
    const { deps, fetchMock } = setup();
    expect(await completeGithubLogin(deps, input({ code: null }))).toEqual({
      ok: false,
      failure: 'code',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses when the user cancels at GitHub', async () => {
    const { deps } = setup();
    expect(await completeGithubLogin(deps, input({ oauthError: 'access_denied' }))).toEqual({
      ok: false,
      failure: 'denied',
    });
  });

  it('refuses when the token exchange fails (error body, HTTP error, network error)', async () => {
    for (const token of [
      () => json({ error: 'bad_verification_code' }),
      () => json({ access_token: 'x' }, 500),
      () => new Response('<html>', { status: 200 }),
      () => {
        throw new TypeError('network down');
      },
    ]) {
      const { deps, resolveUser, logs } = setup({ token });
      expect(await completeGithubLogin(deps, input())).toEqual({ ok: false, failure: 'exchange' });
      expect(resolveUser).not.toHaveBeenCalled();
      expect(logs.join('\n')).not.toMatch(/sekrit|gho_/);
    }
  });

  it('refuses when the GitHub user cannot be read', async () => {
    for (const user of [
      () => json({ message: 'Bad credentials' }, 401),
      () => json({ id: 'seven', login: 'x' }),
      () => json({ id: 7 }),
    ]) {
      const { deps } = setup({ user });
      expect(await completeGithubLogin(deps, input())).toEqual({ ok: false, failure: 'profile' });
    }
  });

  it('refuses an account that is not on the allowlist, without looking up a user', async () => {
    const { deps, resolveUser } = setup({ user: () => json({ id: 9, login: 'mallory' }) });
    expect(await completeGithubLogin(deps, input())).toEqual({ ok: false, failure: 'not_allowed' });
    expect(resolveUser).not.toHaveBeenCalled();
  });

  it('refuses everyone when the allowlist is empty (core default)', async () => {
    const { deps } = setup({}, { allowlist: new Map() });
    expect(await completeGithubLogin(deps, input())).toEqual({ ok: false, failure: 'not_allowed' });
  });

  it('refuses a listed account whose lit-crm user is missing or inactive', async () => {
    // lit_resolve_user returns only ACTIVE users, so an inactive user resolves to null like a missing one.
    const { deps } = setup({}, { allowlist: new Map([['filips-alpe', 'ghost']]) });
    expect(await completeGithubLogin(deps, input())).toEqual({ ok: false, failure: 'no_user' });
  });

  it('never lets the redirect leave the site', async () => {
    const evil = startGithubLogin({
      config,
      origin: ORIGIN,
      redirectTo: '//evil.example',
      newState: () => STATE,
    });
    const { deps } = setup();
    const result = await completeGithubLogin(deps, input({ cookie: evil.cookie }));
    expect(result).toEqual({ ok: true, userId: 'u-owner', redirectTo: '/' });
  });
});
