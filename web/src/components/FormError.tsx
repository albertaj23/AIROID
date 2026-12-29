import { useEffect, useRef } from 'react';
import { shake } from '../lib/motion';

/**
 * A visible error message (role="alert"). When a new message appears it gets one short shake;
 * the text and colour are the real signal, and reduced motion keeps it still.
 */
export function FormError({
  message,
  className = 'error',
}: {
  message: string | null | undefined;
  className?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (message) shake(ref.current);
  }, [message]);
  if (!message) return null;
  return (
    <p ref={ref} className={className} role="alert">
      {message}
    </p>
  );
}
