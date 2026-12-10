/** Entry point for `bun run import:itcrm` (see cli.ts). */
import { main } from './cli';

process.exitCode = await main(process.argv.slice(2), process.env);
