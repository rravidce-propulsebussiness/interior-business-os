import { describe, expect, it } from 'vitest';
import {
  currentWorkflowSource,
  retainedWorkflowSource,
  workflowSourceConflict,
} from './workflow-source';
import { workflowSettingsSnapshot } from './workflow-snapshot';

describe('workflow draft source binding', () => {
  it('distinguishes unknown legacy data from a confirmed missing industry', () => {
    expect(currentWorkflowSource(undefined, 'interior')).toBe('unbound');
    expect(currentWorkflowSource({}, 'interior')).toBe('missing');
    expect(retainedWorkflowSource(undefined)).toBe('unbound');
    expect(retainedWorkflowSource('invalid')).toBe('unbound');
    expect(workflowSourceConflict('unbound', 'missing')).toBe(true);
    expect(workflowSourceConflict(undefined, 'missing')).toBe(false);
    expect(workflowSourceConflict('missing', 'missing')).toBe(false);
  });

  it('uses shared defaults for the confirmed empty construction fallback', () => {
    const snapshot = workflowSettingsSnapshot({ construction: [] }, true);
    expect(snapshot?.initial).toEqual({});
    expect(snapshot?.sourceVersions).toEqual({});
    const source = currentWorkflowSource(
      snapshot?.sourceVersions,
      'construction',
    );
    expect(source).toBe('missing');
    expect(workflowSettingsSnapshot({ interior: [] }, true)).toBeNull();
  });

  it('detects changes to the original saved workflow', () => {
    const row = {
      id: 'foundation',
      name: 'Foundation',
      repeatsPerFloor: false,
      days: 7,
      items: [],
    };
    const a = workflowSettingsSnapshot({ construction: [row] }, true)!;
    const b = workflowSettingsSnapshot(
      { construction: [{ ...row, days: 8 }] },
      true,
    )!;
    const original = currentWorkflowSource(a.sourceVersions, 'construction');
    const changed = currentWorkflowSource(b.sourceVersions, 'construction');
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    expect(workflowSourceConflict(original, original)).toBe(false);
    expect(workflowSourceConflict(original, changed)).toBe(true);
    expect(workflowSourceConflict(original, 'missing')).toBe(true);
  });
});
