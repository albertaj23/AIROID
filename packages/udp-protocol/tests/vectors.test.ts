import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildVectors } from '../scripts/vectors.js';

describe('test-vectors.json', () => {
  it('matches what the implementation generates (run `pnpm gen:vectors` after a change)', () => {
    const checkedIn = readFileSync(new URL('../test-vectors.json', import.meta.url), 'utf8');
    expect(JSON.parse(buildVectors())).toEqual(JSON.parse(checkedIn));
  });
});
