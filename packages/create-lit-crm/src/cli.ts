#!/usr/bin/env bun
import { DEFAULT_SOURCE, USAGE, UsageError, makeRunner, parseArgs, scaffold } from './scaffold.ts';

const argv = process.argv.slice(2);
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

try {
  const opts = parseArgs(argv);
  const { dir, ref, sha } = scaffold(opts, {
    source: process.env.LIT_CRM_SOURCE || DEFAULT_SOURCE,
    cwd: process.cwd(),
    run: makeRunner(),
    log: (line) => console.log(`> ${line}`),
  });
  console.log(`\nCreated ${dir} from lit-crm ${ref} (${sha.slice(0, 7)}).
Next: edit .env (DATABASE_URL, AUTH_SECRET), then \`bun run dev\`.
Updates: \`git pull upstream main\` (or a tag), then \`bun run ext sync\`.`);
} catch (e) {
  console.error(`create-lit-crm: ${(e as Error).message}`);
  if (e instanceof UsageError) console.error(`\n${USAGE}`);
  process.exit(1);
}
