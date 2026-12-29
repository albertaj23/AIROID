#!/usr/bin/env node
/** Entry point: `node backend/dist/cli/index.js <command>` (root script `pnpm nexus`). */
import { loadDotEnv } from '../server/config.js';
import { runCli } from './run.js';

loadDotEnv();

const code = await runCli(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
});
process.exitCode = code;
