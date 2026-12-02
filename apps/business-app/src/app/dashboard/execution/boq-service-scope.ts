export type BoqService = 'interior' | 'construction';

export function boqService(
  value: string | null | undefined,
): BoqService | null {
  const key = value
    ?.trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (['interior', 'interiors', 'interior_design'].includes(key || ''))
    return 'interior';
  if (key === 'construction') return 'construction';
  return null;
}

/** Explicit service wins; an industry supplies the fallback for older records. */
export function belongsToBoqService(
  row: {
    service_type?: string | null;
    project_type?: string | null;
    industry_id?: string | null;
    lifecycle?: string;
  },
  service: BoqService,
  industries: readonly { id: string; key: string }[],
): boolean {
  if (row.lifecycle === 'archived') return false;
  const explicit = boqService(row.service_type || row.project_type);
  const industry = industries.find((entry) => entry.id === row.industry_id);
  return (explicit ?? boqService(industry?.key)) === service;
}
