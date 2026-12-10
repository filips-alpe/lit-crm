/**
 * The import target: the safe-target check run before anything connects, and the read-only
 * snapshot of natural keys the dry run compares against. The importer runs on the owner
 * connection given by `--db` (never defaulting to DATABASE_URL), like `prisma/seed.ts`.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client';
import type { TargetSnapshot } from './plan';

export type TargetCheck = { ok: true } | { ok: false; reason: string };

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

interface PgTarget {
  host: string;
  port: string;
  database: string;
  user: string;
}

function parsePg(url: string): PgTarget | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return null;
  const socketHost = u.searchParams.get('host');
  return {
    host: (socketHost ?? u.hostname).toLowerCase(),
    port: u.port || '5432',
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    user: decodeURIComponent(u.username),
  };
}

/** A unix socket path, an empty host (default socket) or a loopback name. */
function isLocal(host: string): boolean {
  return host === '' || host.startsWith('/') || LOCAL_HOSTS.has(host);
}

/**
 * `--db` must be a Postgres URL on a local host and must not be the app's DATABASE_URL;
 * `--i-mean-it` overrides those two refusals (and only those).
 */
export function checkTarget(
  db: string | undefined,
  env: { DATABASE_URL?: string },
  iMeanIt: boolean,
): TargetCheck {
  if (!db)
    return {
      ok: false,
      reason: '--db <postgres url> is required (it never defaults to DATABASE_URL).',
    };
  const target = parsePg(db);
  if (!target) return { ok: false, reason: '--db must be a postgres:// or postgresql:// URL.' };
  if (!isLocal(target.host) && !iMeanIt)
    return {
      ok: false,
      reason: `--db host "${target.host}" is not local; pass --i-mean-it to import into it anyway.`,
    };
  const app = env.DATABASE_URL ? parsePg(env.DATABASE_URL) : null;
  const same =
    app !== null &&
    app.host === target.host &&
    app.port === target.port &&
    app.database === target.database &&
    app.user === target.user;
  if (same && !iMeanIt)
    return {
      ok: false,
      reason:
        '--db is the same database as DATABASE_URL; pass --i-mean-it to import into it anyway.',
    };
  return { ok: true };
}

export function connectTarget(db: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: db }) });
}

/** Natural keys already in the target (owner connection: RLS does not apply). Reads only. */
export async function readTargetSnapshot(db: PrismaClient): Promise<TargetSnapshot> {
  const [users, types, projects, refs] = await Promise.all([
    db.user.findMany({ select: { username: true } }),
    db.type.findMany({ select: { code: true, system: true } }),
    db.project.findMany({ select: { code: true } }),
    db.$queryRaw<{ ref: string }[]>`
      SELECT DISTINCT ref FROM lit_record, unnest("references") AS ref WHERE ref LIKE 'itcrm:%'`,
  ]);
  return {
    usernames: new Set(users.map((u) => u.username)),
    typeCodes: new Map(types.map((t) => [t.code, { system: t.system }])),
    projectCodes: new Set(projects.map((p) => p.code)),
    references: new Set(refs.map((r) => r.ref)),
  };
}
