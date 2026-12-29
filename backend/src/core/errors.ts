import { ERROR_HTTP_STATUS, type ErrorBody, type ErrorCode } from '@nexus/contracts';

/** The one error type modules throw. The HTTP layer maps it to { error: ErrorBody } + status. */
export class NexusError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'NexusError';
  }
  get httpStatus(): number {
    return ERROR_HTTP_STATUS[this.code];
  }
  toBody(requestId?: string): ErrorBody {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
      ...(requestId ? { requestId } : {}),
    };
  }
}

export const isNexusError = (e: unknown): e is NexusError => e instanceof NexusError;

/** The answer of a contract route or field this hub has not built yet. */
export const notAvailable = () =>
  new NexusError('CONFLICT', 'This is not available on this hub yet');
