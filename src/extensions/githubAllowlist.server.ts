import type { GithubAllowlist } from '$lib/githubLogin.server';
import { extensionIdOf } from './collect';

// A GitHub login: 1-39 letters, digits or single hyphens, not starting or ending with one.
const LOGIN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const ID_KEY = /^id:[1-9][0-9]*$/;

/**
 * Merge every extension's `githubAllowlist` (GitHub login or `id:<numeric id>` -> lit-crm username)
 * into one lookup, keyed by lowercased login. A malformed key or username, or an account claimed
 * twice (logins compare case-insensitively), fails at startup naming the extension.
 */
export function collectGithubAllowlist(
  modules: Record<string, { githubAllowlist: Record<string, string> }>,
): GithubAllowlist {
  const out = new Map<string, string>();
  const owners = new Map<string, string>();
  for (const path of Object.keys(modules).sort()) {
    const ext = extensionIdOf(path);
    const entries: unknown = modules[path].githubAllowlist;
    if (typeof entries !== 'object' || entries === null || Array.isArray(entries)) {
      throw new Error(
        `src/extensions/${ext}/githubLogin.ts must export "githubAllowlist" as an object`,
      );
    }
    for (const [account, username] of Object.entries(entries)) {
      if (!ID_KEY.test(account) && !LOGIN.test(account)) {
        throw new Error(
          `GitHub allowlist key "${account}" of "${ext}" is not a GitHub login or "id:<number>"`,
        );
      }
      if (typeof username !== 'string' || username.trim() === '') {
        throw new Error(`GitHub allowlist entry "${account}" of "${ext}" needs a lit-crm username`);
      }
      const key = account.toLowerCase();
      const prior = owners.get(key);
      if (prior)
        throw new Error(`GitHub account "${account}" is allowed by both "${prior}" and "${ext}"`);
      owners.set(key, ext);
      out.set(key, username.trim());
    }
  }
  return out;
}

/**
 * Who may sign in with GitHub, from installed extensions. Discovered, not registered: any
 * `src/extensions/<id>/githubLogin.ts` that exports `githubAllowlist` is picked up. Empty when no
 * extension ships one, and then nobody gets in. Server-only: import this from login routes only.
 */
export const githubAllowlist: GithubAllowlist = collectGithubAllowlist(
  import.meta.glob<{ githubAllowlist: Record<string, string> }>('./*/githubLogin.ts', {
    eager: true,
  }),
);
