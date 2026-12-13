import { describe, expect, it } from 'vitest';
import { collectGithubAllowlist, githubAllowlist } from './githubAllowlist.server';

describe('collectGithubAllowlist', () => {
  it('merges extensions, keys logins by lowercase and keeps numeric ids', () => {
    const list = collectGithubAllowlist({
      './b/githubLogin.ts': { githubAllowlist: { 'id:42': 'bob' } },
      './a/githubLogin.ts': { githubAllowlist: { 'Filips-Alpe': 'owner' } },
    });
    expect(Object.fromEntries(list)).toEqual({ 'filips-alpe': 'owner', 'id:42': 'bob' });
  });

  it('is empty without extensions, so nobody gets in', () => {
    expect(collectGithubAllowlist({}).size).toBe(0);
    expect(githubAllowlist.size).toBe(0);
  });

  it('refuses an account claimed twice, case-insensitively, naming both extensions', () => {
    expect(() =>
      collectGithubAllowlist({
        './a/githubLogin.ts': { githubAllowlist: { Ada: 'ada' } },
        './b/githubLogin.ts': { githubAllowlist: { ada: 'other' } },
      }),
    ).toThrow(/"ada" is allowed by both "a" and "b"/);
  });

  it('refuses malformed keys, usernames and exports', () => {
    expect(() =>
      collectGithubAllowlist({ './a/githubLogin.ts': { githubAllowlist: { 'not a login': 'x' } } }),
    ).toThrow(/not a GitHub login/);
    expect(() =>
      collectGithubAllowlist({ './a/githubLogin.ts': { githubAllowlist: { 'id:abc': 'x' } } }),
    ).toThrow(/not a GitHub login/);
    expect(() =>
      collectGithubAllowlist({ './a/githubLogin.ts': { githubAllowlist: { ada: ' ' } } }),
    ).toThrow(/needs a lit-crm username/);
    expect(() =>
      collectGithubAllowlist({
        './a/githubLogin.ts': {} as unknown as { githubAllowlist: Record<string, string> },
      }),
    ).toThrow(/must export "githubAllowlist"/);
  });
});
