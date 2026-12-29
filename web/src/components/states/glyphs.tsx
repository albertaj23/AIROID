import type { EventType } from '@nexus/contracts';

const P = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** Small inline glyph per event family (decorative; the type text stays in the row). */
export function EventGlyph({ type }: { type: EventType }) {
  let body;
  if (type === 'command.succeeded') body = <path d="M5 12.5l4.5 4.5L19 7.5" {...P} />;
  else if (type === 'command.failed' || type === 'connection.failure')
    body = <path d="M6 6l12 12M18 6L6 18" {...P} />;
  else if (type === 'device.state_changed') body = <path d="M4 12h4l2-5 4 10 2-5h4" {...P} />;
  else if (type === 'device.status_changed')
    body = (
      <>
        <circle cx="12" cy="12" r="3" {...P} />
        <circle cx="12" cy="12" r="8" {...P} />
      </>
    );
  else if (type === 'server.started') body = <path d="M12 4v8M7 8a7 7 0 1 0 10 0" {...P} />;
  else body = <path d="M12 5v14M5 12h14" {...P} />;
  return (
    <svg className="event-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {body}
    </svg>
  );
}

export function BrowserGlyph() {
  return (
    <svg className="session-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="3" y="5" width="18" height="14" rx="3" {...P} />
      <path d="M3 9.5h18" {...P} />
      <circle cx="6.5" cy="7.3" r=".6" {...P} />
    </svg>
  );
}

export function PhoneGlyph() {
  return (
    <svg className="session-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="7" y="3" width="10" height="18" rx="3" {...P} />
      <path d="M10.5 18h3" {...P} />
    </svg>
  );
}
