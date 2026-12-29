import { z } from 'zod';

/**
 * Every named schema is registered here with a stable id. The id is the schema's name in
 * OpenAPI (#/components/schemas/<id>), in generated JSON Schema files, in fixture file
 * names (fixtures/valid/<id>.<case>.json) and in the Android DTO map (A-005).
 */
export const registry = z.registry<{ id: string; description?: string }>();
const byId = new Map<string, z.ZodType>();

export function named<T extends z.ZodType>(id: string, schema: T, description?: string): T {
  if (byId.has(id)) throw new Error(`duplicate contract schema id: ${id}`);
  (schema as z.ZodType).register(registry, description ? { id, description } : { id });
  byId.set(id, schema);
  return schema;
}

/** All registered schemas, by id (index.ts imports every module, so this is complete). */
export function schemasById(): ReadonlyMap<string, z.ZodType> {
  return byId;
}
