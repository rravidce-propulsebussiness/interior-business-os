import { expect, it } from 'vitest';
import { isProjectRoleDraft, type PhoneRow } from './phone-editor';
it('keeps unfinished employee assignments for review and admits complete targets only', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const row: PhoneRow = {
    key: id,
    kind: 'site',
    state: 'draft',
    label: 'Role',
    input: {
      operation: 'role',
      projectId: id,
      target: {},
      values: { user_id: id, role: 'site_engineer' },
    },
  };
  expect(isProjectRoleDraft(row)).toBe(true);
  expect(isProjectRoleDraft({ ...row, state: 'review' })).toBe(false);
  row.input.values = {
    user_id: '  unfinished employee  ',
    role: 'site_engineer',
  };
  expect(isProjectRoleDraft(row)).toBe(false);
  row.input = {
    operation: 'remove_role',
    projectId: id,
    values: {},
    target: { id, version: 1 },
  };
  expect(isProjectRoleDraft(row)).toBe(true);
  row.input.target = { id, version: 0 };
  expect(isProjectRoleDraft(row)).toBe(false);
});
