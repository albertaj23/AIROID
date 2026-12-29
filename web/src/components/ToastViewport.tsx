import { Fragment, type ReactNode } from 'react';
import { useServices, useToasts } from '../app/hooks';
import '../styles/dnd.css';

/** The message with the given names in bold. */
function emphasised(message: string, names: readonly string[] = []): ReactNode {
  const wanted = names.filter((n) => n !== '');
  if (wanted.length === 0) return message;
  const escaped = wanted.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return message
    .split(new RegExp(`(${escaped.join('|')})`))
    .map((part, i) =>
      i % 2 ? <strong key={i}>{part}</strong> : <Fragment key={i}>{part}</Fragment>,
    );
}

/** Transient notifications. Errors are announced assertively, the rest politely. */
export function ToastViewport() {
  const toasts = useToasts();
  const { toasts: store } = useServices();
  return (
    <div className="toasts" aria-label="Notifications">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast toast--${t.kind}`}
          role={t.kind === 'error' ? 'alert' : 'status'}
        >
          <span>{emphasised(t.message, t.emphasis)}</span>
          {t.action && (
            <button
              type="button"
              className="toast__action"
              onClick={() => {
                store.dismiss(t.id);
                t.action?.run();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            type="button"
            className="toast__close"
            aria-label="Dismiss notification"
            onClick={() => store.dismiss(t.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
