import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import {
  GITHUB_COOKIE_PATH,
  GITHUB_STATE_COOKIE,
  GITHUB_STATE_MAX_AGE_SECONDS,
  githubConfig,
  startGithubLogin,
} from '$lib/githubLogin.server';

/** Step 1 of "Sign in with GitHub": remember the state in a cookie, send the browser to GitHub. */
export const GET: RequestHandler = ({ url, cookies, locals }) => {
  const config = githubConfig(env);
  if (!config) error(404, 'Not found');
  if (locals.user) redirect(303, '/');

  const { location, cookie } = startGithubLogin({
    config,
    origin: url.origin,
    redirectTo: url.searchParams.get('redirectTo'),
  });
  cookies.set(GITHUB_STATE_COOKIE, cookie, {
    path: GITHUB_COOKIE_PATH,
    httpOnly: true,
    // Lax: the callback is a top-level GET navigation from github.com, which Lax still sends.
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    maxAge: GITHUB_STATE_MAX_AGE_SECONDS,
  });
  redirect(303, location);
};
