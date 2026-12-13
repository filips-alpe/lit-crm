import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { githubAllowlist } from '$extensions/githubAllowlist.server';
import {
  GITHUB_COOKIE_PATH,
  GITHUB_STATE_COOKIE,
  completeGithubLogin,
  githubConfig,
} from '$lib/githubLogin.server';
import { prisma } from '$lib/prisma';
import { setSession } from '$lib/server/auth/session';

/** Step 2 of "Sign in with GitHub": check the state, trade the code, map the account, set the session. */
export const GET: RequestHandler = async ({ url, cookies }) => {
  const config = githubConfig(env);
  if (!config) error(404, 'Not found');

  const cookie = cookies.get(GITHUB_STATE_COOKIE);
  // Single use: the state is gone whatever the outcome.
  cookies.delete(GITHUB_STATE_COOKIE, { path: GITHUB_COOKIE_PATH });

  const result = await completeGithubLogin(
    {
      config,
      allowlist: githubAllowlist,
      origin: url.origin,
      fetch,
      // The same definer function the username picker uses; it only returns ACTIVE users.
      resolveUser: async (username) => {
        const [user] = await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM lit_resolve_user(${username})`;
        return user?.id ?? null;
      },
      log: (message) => console.warn(`[github-login] ${message}`),
    },
    {
      code: url.searchParams.get('code'),
      state: url.searchParams.get('state'),
      oauthError: url.searchParams.get('error'),
      cookie,
    },
  );

  if (!result.ok) redirect(303, `/login?github_error=${result.failure}`);

  setSession(cookies, result.userId, url);
  redirect(303, result.redirectTo);
};
