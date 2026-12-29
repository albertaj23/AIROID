/**
 * G5 — golden fixtures (ADR-0002). The same files feed the web mocks (MSW), the Android
 * round-trip tests (A-005) and MockWebServer, so every client tests against real shapes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { schemasById } from '../src/index.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const load = (kind: 'valid' | 'invalid') =>
  fs
    .readdirSync(path.join(dir, kind))
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({
      file: f,
      schemaId: f.split('.')[0] ?? '',
      body: JSON.parse(fs.readFileSync(path.join(dir, kind, f), 'utf8')) as unknown,
    }));

const schemas = schemasById();
const valid = load('valid');
const invalid = load('invalid');

describe('valid fixtures', () => {
  it.each(valid.map((v) => [v.file, v] as const))(
    '[NFR-MAINT-03] %s matches its schema and is canonical',
    (_f, v) => {
      const schema = schemas.get(v.schemaId);
      expect(schema, `no schema named ${v.schemaId}`).toBeDefined();
      const res = schema!.safeParse(v.body);
      expect(res.success, JSON.stringify(res.error?.issues)).toBe(true);
      // canonical: parsing adds/removes nothing (no stray keys, no injected defaults)
      expect(res.data).toEqual(v.body);
    },
  );
});

describe('invalid fixtures', () => {
  it.each(invalid.map((v) => [v.file, v] as const))('[NFR-SEC-03] %s is rejected', (_f, v) => {
    const schema = schemas.get(v.schemaId);
    expect(schema, `no schema named ${v.schemaId}`).toBeDefined();
    expect(schema!.safeParse(v.body).success).toBe(false);
  });
});

describe('forward-compatibility fixtures', () => {
  const forward = fs
    .readdirSync(path.join(dir, 'forward'))
    .filter((f) => f.endsWith('.json'))
    .sort();
  it('exist', () => expect(forward.length).toBeGreaterThan(0));
  it.each(forward)(
    '[ADR-0007] %s is rejected by the strict schema (clients must tolerate it)',
    (f) => {
      const schema = schemas.get(f.split('.')[0] ?? '');
      expect(schema, `no schema named for ${f}`).toBeDefined();
      const body = JSON.parse(fs.readFileSync(path.join(dir, 'forward', f), 'utf8')) as unknown;
      expect(schema!.safeParse(body).success).toBe(false);
    },
  );
});

describe('fixture coverage', () => {
  it('every object-shaped contract schema has at least one valid fixture', () => {
    const covered = new Set(valid.map((v) => v.schemaId));
    const missing: string[] = [];
    for (const [id, schema] of schemas) {
      const js = z.toJSONSchema(schema, { unrepresentable: 'any' }) as {
        type?: string;
        properties?: object;
        oneOf?: unknown[];
      };
      // objects and discriminated unions of objects (oneOf); plain scalar unions (anyOf) are exempt
      const objectLike = (js.type === 'object' && js.properties) || js.oneOf;
      if (objectLike && !covered.has(id)) missing.push(id);
    }
    expect(missing).toEqual([]);
  });
});
