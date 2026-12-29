/** Fails the chaos run early, with the fix, when the production build is missing. */
import fs from 'node:fs';
import { HUB_ENTRY } from '../server.js';

export default function setup(): void {
  if (!fs.existsSync(HUB_ENTRY))
    throw new Error(
      `chaos suite needs the production build: ${HUB_ENTRY} is missing (run pnpm build)`,
    );
}
