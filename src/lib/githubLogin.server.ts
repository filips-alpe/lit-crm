import { randomBytes, timingSafeEqual } from 'node:crypto';
import { safeRedirectTo } from '$lib/server/auth/redirectTo';

/**
 * Optional "Sign in with GitHub" (README "Sign in with GitHub"). lit-crm ships with a username-only
 * login picker; a project that wants real authentication sets a GitHub OAuth App's credentials:
 *
 * - `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` both set: GitHub login is on. `/login` offers only
 *   "Sign in with GitHub", the picker's POST is refused and the HTTP Basic access gate is not
 *   applied (GitHub is the gate).
 * - neither set: off, behaviour is exactly as before.
 * - only one set: a startup error (a half-configured deploy must not silently fall back to the open picker).
 *
 * The flow is the plain OAuth web flow: `/login/github` redirects to GitHub with a random `state`
 * that is also kept in a short-lived httpOnly cookie; `/login/github/callback` checks it, trades the
 * code for a token on the server, reads the GitHub user, maps it through the project's allowlist to a
 * lit-crm user and sets the usual session. The token is used for that one request and never stored;
 * neither it nor the client secret is logged or sent to the browser.
 *
 * Everything here is pure or takes its I/O (fetch, user lookup) as arguments, so it is unit-tested
 * without a database or network. The routes under `src/routes/login/github` are thin wrappers.
 */

export const GITHUB_STATE_COOKIE = 'lit_github_state';
/** The cookie is only sent to the two GitHub routes (`/login/github` and its callback). */
export const GITHUB_COOKIE_PATH = '/login/github';
export const GITHUB_CALLBACK_PATH = '/login/github/callback';
/** Ten minutes: enough to sign in at GitHub (2FA included), short enough not to linger. */
export const GITHUB_STATE_MAX_AGE_SECONDS = 600;

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const REQUEST_TIMEOUT_MS = 10_000;

export type GithubConfig = { clientId: string; clientSecret: string };
/** Reads `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` (SvelteKit's `env` is a plain string map). */
export type GithubEnv = Record<string, string | undefined>;

/**
 * GitHub login is on exactly when both variables are set (non-blank). Returns null when neither is;
 * throws when only one is, so a typo cannot quietly leave the site on the username-only picker.
 */
export function githubConfig(env: GithubEnv): GithubConfig | null {
  const clientId = (env.GITHUB_CLIENT_ID ?? '').trim();
  const clientSecret = (env.GITHUB_CLIENT_SECRET ?? '').trim();
  if (!clientId && !clientSecret) return null;
  if (!clientId || !clientSecret) {
    throw new Error('GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together (or neither)');
  }
  return { clientId, clientSecret };
}

/**
 * The password for the HTTP Basic access gate. With GitHub login on there is none: GitHub is the
 * gate, so the shared password is not applied (even when `LIT_ACCESS_PASSWORD` is still set).
 */
export function accessGatePassword(env: GithubEnv) {
  return githubConfig(env) ? undefined : env.LIT_ACCESS_PASSWORD;
}

/**
 * Allowlist: lowercased GitHub login (or `id:<numeric GitHub id>`) -> lit-crm username. Core's
 * default is empty, so enabling GitHub login admits nobody until the project supplies entries
 * (README "Sign in with GitHub"; `src/extensions/githubAllowlist.server.ts`).
 */
export type GithubAllowlist = ReadonlyMap<string, string>;

export type GithubUser = { id: number; login: string };

/** The lit-crm username for a GitHub account, or null. The numeric id wins: logins can be renamed. */
export function allowedUsername(allowlist: GithubAllowlist, user: GithubUser): string | null {
  return allowlist.get(`id:${user.id}`) ?? allowlist.get(user.login.toLowerCase()) ?? null;
}

/** Why a sign-in was refused. Shown on /login through `githubFailureMessage`, never GitHub's own text. */
export const GITHUB_FAILURES = [
  'denied',
  'state',
  'code',
  'exchange',
  'profile',
  'not_allowed',
  'no_user',
] as const;
export type GithubFailure = (typeof GITHUB_FAILURES)[number];

/** A `?github_error=` value from the URL; anything that is not a known code is ignored. */
export function parseGithubFailure(value: string | null | undefined): GithubFailure | null {
  return GITHUB_FAILURES.find((f) => f === value) ?? null;
}

type StatePayload = { s: string; r: string };

function encodeState(payload: StatePayload): string {
  return Buffer.from(JSON.stringify(payload)).toString('base64url');
}

function decodeState(cookie: string | undefined): StatePayload | null {
  if (!cookie) return null;
  try {
    const raw = JSON.parse(Buffer.from(cookie, 'base64url').toString()) as unknown;
    if (typeof raw !== 'object' || raw === null) return null;
    const { s, r } = raw as Record<string, unknown>;
    return typeof s === 'string' && s !== '' && typeof r === 'string' ? { s, r } : null;
  } catch {
    return null;
  }
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Step 1: where to send the browser, and the cookie value that binds this browser to the request.
 * `redirectTo` (the page the user wanted) rides in the cookie and is re-checked when used. No
 * `scope`: GitHub's default is read-only access to public profile data, all this needs.
 */
export function startGithubLogin(opts: {
  config: GithubConfig;
  origin: string;
  redirectTo?: string | null;
  newState?: () => string;
}): { location: string; cookie: string } {
  const state = (opts.newState ?? (() => randomBytes(32).toString('base64url')))();
  const params = new URLSearchParams({
    client_id: opts.config.clientId,
    redirect_uri: `${opts.origin}${GITHUB_CALLBACK_PATH}`,
    state,
    allow_signup: 'false',
  });
  return {
    location: `${AUTHORIZE_URL}?${params}`,
    cookie: encodeState({ s: state, r: safeRedirectTo(opts.redirectTo) }),
  };
}

export type GithubLoginDeps = {
  config: GithubConfig;
  allowlist: GithubAllowlist;
  origin: string;
  fetch: typeof fetch;
  /** The id of the ACTIVE lit-crm user with this username, or null. */
  resolveUser: (username: string) => Promise<string | null>;
  /** Diagnostics for the operator: a short code, never a token, secret or response body. */
  log?: (message: string) => void;
};

export type GithubCallbackInput = {
  code: string | null;
  state: string | null;
  /** GitHub's `error` query parameter (e.g. `access_denied` when the user cancels). */
  oauthError: string | null;
  /** The value of the state cookie, if the browser sent one. */
  cookie: string | undefined;
};

export type GithubLoginResult =
  | { ok: true; userId: string; redirectTo: string }
  | { ok: false; failure: GithubFailure };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

async function exchangeCode(deps: GithubLoginDeps, code: string): Promise<string | null> {
  const log = deps.log ?? (() => {});
  let res: Response;
  try {
    res = await deps.fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'user-agent': 'lit-crm',
      },
      body: JSON.stringify({
        client_id: deps.config.clientId,
        client_secret: deps.config.clientSecret,
        code,
        redirect_uri: `${deps.origin}${GITHUB_CALLBACK_PATH}`,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    log(`github token exchange failed: ${e instanceof Error ? e.name : 'error'}`);
    return null;
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // not JSON: handled below
  }
  // GitHub answers 200 with `{ error }` for a bad or reused code, so the body decides, not the status.
  if (res.ok && isRecord(body) && typeof body.access_token === 'string' && body.access_token) {
    return body.access_token;
  }
  const reason = isRecord(body) && typeof body.error === 'string' ? body.error : 'no token';
  log(`github token exchange refused: HTTP ${res.status}, ${reason}`);
  return null;
}

async function fetchGithubUser(deps: GithubLoginDeps, token: string): Promise<GithubUser | null> {
  const log = deps.log ?? (() => {});
  try {
    const res = await deps.fetch(USER_URL, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'lit-crm',
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body: unknown = res.ok ? await res.json() : null;
    if (
      isRecord(body) &&
      typeof body.id === 'number' &&
      Number.isSafeInteger(body.id) &&
      typeof body.login === 'string' &&
      body.login !== ''
    ) {
      return { id: body.id, login: body.login };
    }
    log(`github user lookup refused: HTTP ${res.status}`);
  } catch (e) {
    log(`github user lookup failed: ${e instanceof Error ? e.name : 'error'}`);
  }
  return null;
}

/**
 * Step 2, the callback: verify state, exchange the code, read the GitHub user, map it to a lit-crm
 * user. The caller sets the session on `ok` and always deletes the state cookie (single use).
 */
export async function completeGithubLogin(
  deps: GithubLoginDeps,
  input: GithubCallbackInput,
): Promise<GithubLoginResult> {
  if (input.oauthError) return { ok: false, failure: 'denied' };

  const bound = decodeState(input.cookie);
  if (!bound || !input.state || !sameString(bound.s, input.state)) {
    return { ok: false, failure: 'state' };
  }
  if (!input.code) return { ok: false, failure: 'code' };

  const token = await exchangeCode(deps, input.code);
  if (!token) return { ok: false, failure: 'exchange' };

  const user = await fetchGithubUser(deps, token);
  if (!user) return { ok: false, failure: 'profile' };

  const username = allowedUsername(deps.allowlist, user);
  if (!username) return { ok: false, failure: 'not_allowed' };

  const userId = await deps.resolveUser(username);
  if (!userId) return { ok: false, failure: 'no_user' };

  return { ok: true, userId, redirectTo: safeRedirectTo(bound.r) };
}
