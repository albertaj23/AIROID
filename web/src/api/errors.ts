import { ErrorResponse, type ErrorCode } from '@nexus/contracts';

/**
 * Client-side codes for failures that never reached a server error body.
 * Server codes come from the contract (`ErrorCode`); the UI switches on `code`, never on `message`.
 */
export type ClientErrorCode = 'NETWORK_ERROR' | 'TIMEOUT' | 'INVALID_RESPONSE';
export type ApiErrorCode = ErrorCode | ClientErrorCode;

/** Every failed API call rejects with this. `message` is safe to show to the user. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly requestId: string | undefined;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: Record<string, unknown>,
    requestId?: string,
    /** Seconds from a `retry-after` header (429). */
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** Fallback code when an error response has no parseable `{ error }` body. */
function fallbackCode(status: number): ApiErrorCode {
  switch (status) {
    case 400:
      return 'VALIDATION_FAILED';
    case 401:
      return 'UNAUTHENTICATED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    case 409:
      return 'CONFLICT';
    case 429:
      return 'RATE_LIMITED';
    default:
      return 'INTERNAL';
  }
}

/** Maps an HTTP error status and its (possibly unparseable) JSON body to an ApiError. */
export function toApiError(status: number, body: unknown, retryAfter?: string | null): ApiError {
  const wait = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : undefined;
  const parsed = ErrorResponse.safeParse(body);
  if (parsed.success) {
    const e = parsed.data.error;
    return new ApiError(status, e.code, e.message, e.details, e.requestId, wait);
  }
  return new ApiError(
    status,
    fallbackCode(status),
    `Request failed (HTTP ${status})`,
    undefined,
    undefined,
    wait,
  );
}

/** A user-facing message for any thrown value. */
export function errorMessage(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return 'Something went wrong';
}
