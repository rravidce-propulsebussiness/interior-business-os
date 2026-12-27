import type { TemporaryExportMaintenance } from './temporary-export-policy.ts';

// Native Metro resolution selects the cache-only maintenance adapter.
export function startTemporaryExportMaintenance(): TemporaryExportMaintenance {
  return {
    refresh() {},
    close() {},
  };
}
