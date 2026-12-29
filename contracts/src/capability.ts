import { z } from 'zod';
import { named } from './registry.js';

/** Capability names are stable identifiers: snake_case, 1–32 chars (e.g. power, brightness). */
export const CapabilityName = named(
  'CapabilityName',
  z.string().regex(/^[a-z][a-z0-9_]{0,31}$/, 'snake_case, 1-32 chars'),
);

const base = {
  name: CapabilityName,
  label: z.string().trim().min(1).max(64).optional(),
  /** Writable capabilities accept commands; read-only ones are reported by the device only. */
  writable: z.boolean(),
};

export const BooleanCapability = named(
  'BooleanCapability',
  z.object({ ...base, type: z.literal('boolean') }),
);
export const IntegerCapability = named(
  'IntegerCapability',
  z.object({
    ...base,
    type: z.literal('integer'),
    min: z.number().int(),
    max: z.number().int(),
    step: z.number().int().positive().optional(),
    unit: z.string().max(16).optional(),
  }),
);
export const NumberCapability = named(
  'NumberCapability',
  z.object({
    ...base,
    type: z.literal('number'),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().positive().optional(),
    unit: z.string().max(16).optional(),
  }),
);
export const EnumCapability = named(
  'EnumCapability',
  z.object({
    ...base,
    type: z.literal('enum'),
    values: z.array(z.string().min(1).max(32)).min(1).max(32),
  }),
);
export const StringCapability = named(
  'StringCapability',
  z.object({ ...base, type: z.literal('string'), maxLength: z.number().int().min(1).max(1024) }),
);

/** A device capability (SRS §3.4). Discriminated by `type`. */
export const Capability = named(
  'Capability',
  z
    .discriminatedUnion('type', [
      BooleanCapability,
      IntegerCapability,
      NumberCapability,
      EnumCapability,
      StringCapability,
    ])
    .superRefine((c, ctx) => {
      if ((c.type === 'integer' || c.type === 'number') && c.min > c.max) {
        ctx.addIssue({ code: 'custom', message: 'min must be <= max', path: ['min'] });
      }
      if (c.type === 'enum' && new Set(c.values).size !== c.values.length) {
        ctx.addIssue({ code: 'custom', message: 'enum values must be unique', path: ['values'] });
      }
    }),
);
export type Capability = z.infer<typeof Capability>;
export type CapabilityType = Capability['type'];

/** 1–32 capabilities with unique names. */
export const CapabilityList = z
  .array(Capability)
  .min(1)
  .max(32)
  .refine((caps) => new Set(caps.map((c) => c.name)).size === caps.length, {
    message: 'capability names must be unique',
  });
