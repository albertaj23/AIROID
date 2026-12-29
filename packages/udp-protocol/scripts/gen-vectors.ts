import { writeFileSync } from 'node:fs';
import { buildVectors } from './vectors.js';

const target = new URL('../test-vectors.json', import.meta.url);
writeFileSync(target, buildVectors());
process.stdout.write(`wrote ${target.pathname}\n`);
