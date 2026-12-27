import type { WorkspaceDraft } from './workspace-types.ts';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function operationDraftId(action: string, suffix: string) {
  if (!/^[a-z][a-z0-9_]{0,150}$/.test(action) || !uuid.test(suffix))
    throw Error('Invalid operation draft');
  return action + ':' + suffix;
}

export function operationChoices(
  action: string,
  rows: readonly Pick<WorkspaceDraft, 'id' | 'data'>[],
) {
  const prefix = action + ':';
  return rows.flatMap(({ id, data }) => {
    if (!id.startsWith(prefix) || !uuid.test(id.slice(prefix.length)))
      return [];
    const label = [
      data.name,
      data.title,
      data.description,
      data.note,
      data.reason,
      data.movement_date,
      data.inspection_date,
      data.notes,
    ].find((value) => typeof value === 'string' && value.trim());
    const title =
      typeof label === 'string' ? label.trim().slice(0, 64) : 'Draft';
    return [{ id, title: title + ' · ' + id.slice(-8) }];
  });
}
