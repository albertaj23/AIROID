import { z } from 'zod';
import { named } from './registry.js';

/** Fixed error codes (EXECUTION_PLAN §4.3). Clients switch on `code`, never on `message`. */
export const ErrorCode = named(
  'ErrorCode',
  z.enum([
    'VALIDATION_FAILED',
    'UNAUTHENTICATED',
    'FORBIDDEN',
    'NOT_FOUND',
    'CONFLICT',
    /** A single-use link that was used, replaced or has expired (ADR-0014). */
    'GONE',
    'CAPABILITY_UNSUPPORTED',
    'CAPABILITY_READ_ONLY',
    'VALUE_OUT_OF_RANGE',
    'DEVICE_OFFLINE',
    'ADAPTER_UNAVAILABLE',
    'ADAPTER_TIMEOUT',
    'ADAPTER_ERROR',
    'RATE_LIMITED',
    'INTERNAL',
  ]),
);
export type ErrorCode = z.infer<typeof ErrorCode>;

/** HTTP status used for each code when it is returned as an error response. */
export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  GONE: 410,
  CAPABILITY_UNSUPPORTED: 422,
  CAPABILITY_READ_ONLY: 422,
  VALUE_OUT_OF_RANGE: 422,
  DEVICE_OFFLINE: 409,
  ADAPTER_UNAVAILABLE: 422,
  ADAPTER_TIMEOUT: 504,
  ADAPTER_ERROR: 502,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export const ErrorBody = named(
  'ErrorBody',
  z.object({
    code: ErrorCode,
    message: z.string().min(1).max(512),
    /** Machine-readable extras, e.g. { issues: [{ path, message }] } or { commandId }. */
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string().max(64).optional(),
  }),
);
export type ErrorBody = z.infer<typeof ErrorBody>;

export const ErrorResponse = named('ErrorResponse', z.object({ error: ErrorBody }));
export type ErrorResponse = z.infer<typeof ErrorResponse>;
