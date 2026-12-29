import { useQuery } from '@tanstack/react-query';
import type { EventRecord } from '@nexus/contracts';
import { useApi, useNetworkScope } from '../../app/hooks';

const PAGE = 200;

/** Pages GET /events with `before` until `limit` events or the end of the log. */
export function useRecentEvents(limit = 500) {
  const api = useApi();
  const networkId = useNetworkScope();
  return useQuery({
    queryKey: ['events', 'recent', limit, networkId],
    queryFn: async ({ signal }): Promise<EventRecord[]> => {
      const out: EventRecord[] = [];
      let before: string | undefined;
      while (out.length < limit) {
        const page = await api.listEvents(
          { limit: Math.min(PAGE, limit - out.length), before, networkId },
          { signal },
        );
        out.push(...page.items);
        if (!page.nextCursor || page.items.length === 0) break;
        before = page.nextCursor;
      }
      return out.slice(0, limit);
    },
  });
}
