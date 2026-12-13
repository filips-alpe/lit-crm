#!/usr/bin/env bun
import { link, parseCommand, upgrade } from './commands.ts';
import { DEFAULT_SOURCE, USAGE, UsageError, makeRunner, parseArgs, scaffold } from './scaffold.ts';

const argv = process.argv.slice(2);
if (argv.includes('-h') || argv.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

const log = (line: string) => console.log(`> ${line}`);

try {
  const command = parseCommand(argv);
  if (command?.name === 'link') {
    link({ dryRun: command.dryRun }, { cwd: process.cwd(), run: makeRunner(), log });
  } else if (command?.name === 'upgrade') {
    const { ref, sha, merged } = upgrade(
      { ref: command.ref },
      { cwd: process.cwd(), run: makeRunner(), log },
    );
    if (merged) console.log(`\nUpgraded to lit-crm ${ref} (${sha.slice(0, 7)}).`);
  } else {
    const opts = parseArgs(argv);
    const { dir, ref, sha } = scaffold(opts, {
      source: process.env.LIT_CRM_SOURCE || DEFAULT_SOURCE,
      cwd: process.cwd(),
      run: makeRunner(),
      log,
    });
    console.log(`\nCreated ${dir} from lit-crm ${ref} (${sha.slice(0, 7)}).
Next: edit .env (DATABASE_URL, AUTH_SECRET), then \`bun run dev\`.
Connect GitHub, Vercel and Neon: \`create-lit-crm link\` (try \`--dry-run\` first).
Updates: \`create-lit-crm upgrade\` (fetch, merge, ext sync, check).`);
  }
} catch (e) {
  console.error(`create-lit-crm: ${(e as Error).message}`);
  if (e instanceof UsageError) console.error(`\n${USAGE}`);
  process.exit(1);
}
