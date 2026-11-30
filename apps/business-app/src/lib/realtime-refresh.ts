'use client';

import { useEffect, useEffectEvent } from 'react';
import { createBrowserDatabase } from '@business-os/database/browser';
import { createRealtimeRefreshScheduler } from './realtime-refresh-scheduler';

export type RealtimeTable = {
  table: string;
  filter: string;
};

/**
 * One subscription per scope; events invalidate authenticated API/RSC reads
 * rather than trusting or retaining database payloads in browser state.
 * Poll only while disconnected; reconcile on subscribe, wake and reconnect.
 */
export function useRealtimeRefresh({
  scope,
  tables,
  refresh,
  fallbackMs = 4000,
  debounceMs = 80,
  refreshWhenHidden = false,
}: {
  scope: string;
  tables: readonly RealtimeTable[];
  refresh: () => void;
  fallbackMs?: number;
  debounceMs?: number;
  refreshWhenHidden?: boolean;
}) {
  const onRefresh = useEffectEvent(refresh);
  // Stable primitive dependency: callers can build table descriptors inline.
  const descriptors = JSON.stringify(tables);
  useEffect(() => {
    if (!scope) return;
    const database = createBrowserDatabase();
    const scheduler = createRealtimeRefreshScheduler({
      refresh: () => onRefresh(),
      visible: () => document.visibilityState === 'visible',
      fallbackMs,
      debounceMs,
      refreshWhenHidden,
    });
    let channel = database.channel(`${scope}-${crypto.randomUUID()}`);
    for (const { table, filter } of JSON.parse(
      descriptors,
    ) as RealtimeTable[]) {
      // DELETE cannot be filtered safely by Postgres Changes. Soft-deletion
      // UPDATEs and the project invalidation signal cover the supported flows.
      for (const event of ['INSERT', 'UPDATE'] as const) {
        channel = channel.on(
          'postgres_changes',
          { event, schema: 'public', table, filter },
          scheduler.schedule,
        );
      }
    }
    channel.subscribe(scheduler.status);
    document.addEventListener('visibilitychange', scheduler.resume);
    window.addEventListener('online', scheduler.resume);
    return () => {
      scheduler.stop();
      document.removeEventListener('visibilitychange', scheduler.resume);
      window.removeEventListener('online', scheduler.resume);
      void database.removeChannel(channel);
    };
  }, [scope, descriptors, fallbackMs, debounceMs, refreshWhenHidden]);
}
