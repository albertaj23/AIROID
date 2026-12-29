#!/usr/bin/env node
/** Entry point: `node backend/dist/cli/index.js <command>` (root script `pnpm nexus`). */
import { loadDotEnv } from '../server/config.js';
import { runCli } from './run.js';

// Before anything is written: the database, its copies and the key are for this user only.
process.umask(0o077);
loadDotEnv();

const code = await runCli(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
});
process.exitCode = code;
