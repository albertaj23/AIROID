import type { ReactNode } from 'react';

/** Rose left border; the server message is shown verbatim. "Try again" only when it is safe. */
export function InlineError({
  message,
  onRetry,
  children,
}: {
  message: string;
  /** Pass only for safe, repeatable reads. */
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="inline-error" role="alert">
      <p className="inline-error__message">{message}</p>
      {children}
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
