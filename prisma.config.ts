import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { resolveMigrationUrl } from './prisma/migrationUrl';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // DIRECT_URL, else DATABASE_URL_UNPOOLED (Vercel's Neon integration), else DATABASE_URL.
    url: resolveMigrationUrl(process.env),
    // Only the drift check needs it (prisma migrate diff --from-migrations ... --exit-code,
    // see README). Point it at an empty, disposable database. Unset, Prisma creates its own
    // shadow database for `migrate dev`.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
