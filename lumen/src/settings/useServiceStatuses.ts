import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { sessionGeneration } from '../sessionState';
import {
  getCachedServiceStatus,
  loadServiceStatusCached,
  type ServiceStatusEntry,
} from './serviceStatus';

// Service cards load their statuses lazily, only for administrators, through
// the existing admin-only settings endpoints (see serviceStatus.ts).
export function useLazyServiceStatuses(
  serviceIds: readonly string[],
  isAdmin: boolean
) {
  const key = serviceIds.join(',');
  const [statuses, setStatuses] = useState<Record<string, ServiceStatusEntry>>(
    () => {
      if (!isAdmin) return {};
      const initial: Record<string, ServiceStatusEntry> = {};
      for (const id of serviceIds) {
        const hit = getCachedServiceStatus(id);
        if (hit) initial[id] = hit;
      }
      return initial;
    }
  );
  const [refreshing, setRefreshing] = useState(false);

  const loadAll = useCallback(
    (force: boolean) => {
      if (!isAdmin || !serviceIds.length) return;
      let cancelled = false;
      const generation = sessionGeneration();
      if (force) setRefreshing(true);

      const pending = serviceIds.filter(
        (id) => force || !getCachedServiceStatus(id)
      );
      if (!pending.length) {
        setStatuses((current) => {
          const next = { ...current };
          for (const id of serviceIds) {
            const hit = getCachedServiceStatus(id);
            if (hit) next[id] = hit;
          }
          return next;
        });
        setRefreshing(false);
        return;
      }

      // Schedule probes lazily in small batches so initial page paint is unblocked.
      const batchSize = 4;
      let index = 0;
      const runBatch = async () => {
        while (index < pending.length && !cancelled) {
          const batch = pending.slice(index, index + batchSize);
          index += batchSize;
          await Promise.all(
            batch.map(async (id) => {
              const entry = await loadServiceStatusCached(id, {
                force,
                fetcher: (path) => api(path),
              });
              if (!cancelled && generation === sessionGeneration()) {
                setStatuses((current) => ({ ...current, [id]: entry }));
              }
            })
          );
        }
        if (!cancelled && generation === sessionGeneration()) {
          setRefreshing(false);
        }
      };

      const timer = window.setTimeout(() => {
        void runBatch();
      }, 0);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isAdmin, key]
  );

  useEffect(() => loadAll(false), [loadAll]);

  const refresh = useCallback(() => {
    loadAll(true);
  }, [loadAll]);

  return { statuses, refreshing, refresh };
}
