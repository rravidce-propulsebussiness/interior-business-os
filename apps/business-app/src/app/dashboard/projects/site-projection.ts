function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
export function projectSiteRows(id: string, data: unknown) {
  const site = record(data);
  const project = record(site.project);
  if (
    !id ||
    project.id !== id ||
    typeof site.role !== 'string' ||
    typeof site.stage !== 'string'
  )
    return null;
  function rows(value: unknown, keys: string[]) {
    if (!Array.isArray(value)) return [];
    return value.map((raw) => {
      const row = record(raw);
      if (
        typeof row.id !== 'string' ||
        !row.id ||
        (row.project_id != null && row.project_id !== id)
      )
        throw Error('Invalid site record');
      const result: Record<string, unknown> = { id: row.id, project_id: id };
      for (const key of keys) {
        const item = row[key];
        if (typeof item === 'string' || typeof item === 'number')
          result[key] = item;
      }
      return result;
    });
  }
  return {
    project: {
      id,
      name: typeof project.name === 'string' ? project.name : 'Project',
      role: site.role,
      stage: site.stage,
    },
    reports: rows(site.reports, [
      'report_date',
      'worker_count',
      'completed_work',
      'tomorrow_plan',
      'blockers',
    ]),
    checks: rows(site.checks, [
      'title',
      'notes',
      'due_date',
      'created_at',
      'status',
    ]),
  };
}
