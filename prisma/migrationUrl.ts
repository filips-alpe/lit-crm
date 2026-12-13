/**
 * The connection string `prisma migrate` uses: a direct (unpooled) connection.
 *
 * - `DIRECT_URL`: this repo's own name (local dev, tests, existing deploys).
 * - `DATABASE_URL_UNPOOLED`: what Vercel's Neon integration sets next to the pooled
 *   `DATABASE_URL`, so a fresh Vercel + Neon project migrates with no extra variable.
 * - `DATABASE_URL`: last resort (a plain Postgres where pooled and direct are the same).
 *
 * Empty values are skipped. Undefined when none is set (`prisma generate` needs no URL).
 */
export const MIGRATION_URL_VARS = ['DIRECT_URL', 'DATABASE_URL_UNPOOLED', 'DATABASE_URL'] as const;

export function resolveMigrationUrl(env: Record<string, string | undefined>): string | undefined {
  for (const name of MIGRATION_URL_VARS) {
    const value = env[name];
    if (value && value.trim() !== '') return value;
  }
  return undefined;
}
