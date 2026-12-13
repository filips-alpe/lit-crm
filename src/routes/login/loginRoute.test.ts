import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  queryRaw: vi.fn(),
}));
vi.mock('$env/dynamic/private', () => ({ env: mocks.env }));
vi.mock('$lib/prisma', () => ({ prisma: { $queryRaw: mocks.queryRaw } }));

const { actions, load } = await import('./+page.server');

const cookies = { set: vi.fn(), get: vi.fn(), delete: vi.fn() };
function event(url: string, body?: Record<string, string>) {
  return {
    url: new URL(url),
    locals: {},
    cookies,
    request: new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body ?? {}),
    }),
  } as unknown as RequestEvent;
}
const callLoad = (url: string) =>
  load(event(url) as unknown as Parameters<NonNullable<typeof load>>[0]) as Promise<
    Record<string, unknown>
  >;
const callAction = (url: string, body: Record<string, string>) =>
  (actions.default as (e: RequestEvent) => Promise<unknown>)(event(url, body));

beforeEach(() => {
  for (const k of Object.keys(mocks.env)) delete mocks.env[k];
  mocks.env.AUTH_SECRET = 'a-long-random-test-secret-value';
  mocks.queryRaw.mockReset();
  cookies.set.mockReset();
});

describe('/login with GitHub login off', () => {
  it('lists the users for the picker and signs in a picked one, as before', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{ id: 'u1', username: 'ada' }]);
    const data = await callLoad('https://crm.example/login');
    expect(data.users).toEqual([{ id: 'u1', username: 'ada' }]);
    expect(data.githubLogin).toBe(false);

    mocks.queryRaw.mockResolvedValueOnce([{ id: 'u1' }]);
    await expect(
      callAction('https://crm.example/login', { username: 'ada' }),
    ).rejects.toMatchObject({ status: 303, location: '/' });
    expect(cookies.set).toHaveBeenCalledWith('sid', expect.any(String), expect.anything());
  });
});

describe('/login with GitHub login on', () => {
  beforeEach(() => {
    mocks.env.GITHUB_CLIENT_ID = 'cid';
    mocks.env.GITHUB_CLIENT_SECRET = 'secret';
  });

  it('offers only GitHub: no user list is read, a known error code is passed on', async () => {
    const data = await callLoad('https://crm.example/login?github_error=not_allowed&redirectTo=/x');
    expect(data).toMatchObject({
      users: [],
      githubLogin: true,
      githubError: 'not_allowed',
      redirectTo: '/x',
    });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
    expect((await callLoad('https://crm.example/login?github_error=<b>')).githubError).toBeNull();
  });

  it('refuses the picker POST on the server: 403, no user lookup, no session', async () => {
    await expect(
      callAction('https://crm.example/login', { username: 'ada' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
    expect(cookies.set).not.toHaveBeenCalled();
  });
});
