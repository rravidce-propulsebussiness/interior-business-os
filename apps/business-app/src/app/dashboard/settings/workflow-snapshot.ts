import { createHash } from 'node:crypto';
import {
  companyConstructionStages,
  type CompanyConstructionStage,
} from '@business-os/core/company-construction-defaults';

/** Reject malformed saved workflows rather than presenting a fallback as the
 * company's actual template. Missing industries retain the shared defaults. */
export function workflowSettingsSnapshot(value: unknown, canEdit: boolean) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries: [string, CompanyConstructionStage[]][] = [];
  for (const [key, raw] of Object.entries(value)) {
    if (
      !/^[a-z][a-z0-9-]{0,59}$/.test(key) ||
      key === 'constructor' ||
      key === 'prototype'
    )
      return null;
    const rows = companyConstructionStages.safeParse(raw);
    if (!rows.success) return null;
    entries.push([key, rows.data]);
  }
  return {
    canEdit,
    initial: Object.fromEntries(entries),
    sourceVersions: Object.fromEntries(
      entries.map(([key, rows]) => [
        key,
        createHash('sha256').update(JSON.stringify(rows)).digest('hex'),
      ]),
    ),
    industries: [
      { key: 'construction', name: 'Construction' },
      { key: 'interior', name: 'Interior' },
      ...entries
        .map(([key]) => key)
        .filter((key) => !['construction', 'interior'].includes(key))
        .map((key) => ({
          key,
          name: key
            .split('-')
            .map((part) => part[0]?.toUpperCase() + part.slice(1))
            .join(' '),
        })),
    ],
  };
}
