import type { UiDevice as Device } from '../api/tolerant';
import { useInfiniteQuery } from '@tanstack/react-query';
import { errorMessage } from '../api/errors';
import { useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { absoluteTime, commandStatusText, describeCommand, relativeTime } from '../lib/format';

const PAGE = 20;

/** Command history of one device with status and error (FR-CMD-05, FR-LOG-04). */
export function CommandHistory({ device }: { device: Device }) {
  const { api, now } = useServices();
  const q = useInfiniteQuery({
    queryKey: queryKeys.commands(device.id),
    queryFn: ({ pageParam, signal }) =>
      api.listDeviceCommands(device.id, { limit: PAGE, before: pageParam }, { signal }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const nowMs = now();

  return (
    <section className="panel" aria-labelledby="cmd-history">
      <h2 id="cmd-history">Command history</h2>
      {q.isPending ? (
        <p role="status">Loading commands…</p>
      ) : q.isError ? (
        <p className="error" role="alert">
          {errorMessage(q.error)}
        </p>
      ) : items.length === 0 ? (
        <p className="muted">No commands yet.</p>
      ) : (
        <ul className="history">
          {items.map((c) => {
            const cap = device.capabilities.find((x) => x.name === c.request.capability);
            return (
              <li key={c.id} className={`history__item history__item--${c.status}`}>
                <span className="history__what">{describeCommand(c.request, cap)}</span>
                <span className={`badge badge--${c.status}`}>{commandStatusText(c.status)}</span>
                <time dateTime={c.createdAt} title={absoluteTime(c.createdAt)} className="muted">
                  {relativeTime(c.createdAt, nowMs)}
                </time>
                {c.error && <span className="error history__error">{c.error.message}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {q.hasNextPage && (
        <button
          type="button"
          onClick={() => void q.fetchNextPage()}
          disabled={q.isFetchingNextPage}
        >
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}
