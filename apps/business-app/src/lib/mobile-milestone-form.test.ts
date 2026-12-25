import { describe, expect, it } from 'vitest';
import {
  decodeMilestoneDraft,
  milestoneDraftForm,
  milestoneDraftScope,
} from '../app/dashboard/operations/milestone-draft-form';
import type { MilestoneCommandAccess } from '../app/dashboard/operations/milestone-command-types';

const id = '71000000-0000-4000-8000-000000000001';
const project = '71000000-0000-4000-8000-000000000002';
const access: MilestoneCommandAccess = {
  schemaVersion: 1,
  action: 'milestone_progress',
  sourceEntity: 'project_milestones',
  sourceId: id,
  sourceVersion: 7,
  sourceStatus: 'in_progress',
  organizationId: '71000000-0000-4000-8000-000000000003',
  projectId: project,
  permissions: { view: true, submit: true },
};
const initial = {
  id,
  version: 7,
  status: 'in_progress',
  completion_percentage: '25.000000',
  reason: '',
};

describe('milestone unfinished form', () => {
  it.each(['', '33.', '-.5', '100.000000'])(
    'preserves raw percentage %s without parsing it into a command',
    (completion_percentage) => {
      const form = {
        status: '',
        completion_percentage,
        reason: '  Unfinished note\nNext line  ',
      };
      expect(decodeMilestoneDraft(form)).toEqual(form);
    },
  );

  it('stores only editable values, keeping source identity outside raw state', () => {
    expect(milestoneDraftForm(initial)).toEqual({
      status: 'in_progress',
      completion_percentage: '25.000000',
      reason: '',
    });
    expect(() =>
      decodeMilestoneDraft({ ...milestoneDraftForm(initial), id, version: 8 }),
    ).toThrow();
    expect(() =>
      decodeMilestoneDraft({
        ...milestoneDraftForm(initial),
        completion_percentage: 25,
      }),
    ).toThrow();
  });

  it('bounds raw values without claiming they are a valid submitted update', () => {
    const form = milestoneDraftForm(initial);
    expect(
      decodeMilestoneDraft({
        ...form,
        reason: 'x'.repeat(10000),
        completion_percentage: '1'.repeat(26),
      }).reason,
    ).toHaveLength(10000);
    expect(() =>
      decodeMilestoneDraft({ ...form, reason: 'x'.repeat(10001) }),
    ).toThrow();
    expect(() =>
      decodeMilestoneDraft({ ...form, completion_percentage: '1'.repeat(27) }),
    ).toThrow();
    expect(() =>
      decodeMilestoneDraft({ ...form, status: 'approved' }),
    ).toThrow();
  });
});

describe('milestone form binding', () => {
  it('requires the exact saved source and a current view grant', () => {
    expect(milestoneDraftScope(access, initial)).not.toBeNull();
    expect(milestoneDraftScope(undefined, initial)).toBeNull();
    expect(milestoneDraftScope(access, { ...initial, id: project })).toBeNull();
    expect(milestoneDraftScope(access, { ...initial, version: 8 })).toBeNull();
    expect(
      milestoneDraftScope(access, { ...initial, status: 'completed' }),
    ).toBeNull();
    expect(
      milestoneDraftScope(
        { ...access, permissions: { view: false, submit: true } },
        initial,
      ),
    ).toBeNull();
    expect(
      milestoneDraftScope(
        { ...access, sourceVersion: 0 },
        { ...initial, version: 0 },
      ),
    ).toBeNull();
    expect(
      milestoneDraftScope(
        { ...access, sourceVersion: Number.MAX_SAFE_INTEGER },
        { ...initial, version: Number.MAX_SAFE_INTEGER },
      ),
    ).toBeNull();
    expect(
      milestoneDraftScope(
        { ...access, sourceVersion: Number.MAX_SAFE_INTEGER - 1 },
        { ...initial, version: Number.MAX_SAFE_INTEGER - 1 },
      ),
    ).not.toBeNull();
    expect(
      milestoneDraftScope(
        {
          ...access,
          sourceStatus: 'approved' as MilestoneCommandAccess['sourceStatus'],
        },
        { ...initial, status: 'approved' },
      ),
    ).toBeNull();
    expect(
      milestoneDraftScope(
        { ...access, organizationId: 'other-company' },
        initial,
      ),
    ).toBeNull();
  });

  it('changes the mounted binding when organization, project, version or submit access changes', () => {
    const original = milestoneDraftScope(access, initial);
    expect(
      milestoneDraftScope({ ...access, organizationId: project }, initial),
    ).not.toBe(original);
    expect(milestoneDraftScope({ ...access, projectId: id }, initial)).not.toBe(
      original,
    );
    expect(
      milestoneDraftScope(
        { ...access, sourceVersion: 8 },
        { ...initial, version: 8 },
      ),
    ).not.toBe(original);
    const readOnly = milestoneDraftScope(
      { ...access, permissions: { view: true, submit: false } },
      initial,
    );
    expect(readOnly).not.toBeNull();
    expect(readOnly).not.toBe(original);
  });
});
