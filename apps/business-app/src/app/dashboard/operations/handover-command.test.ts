import { describe, expect, it } from 'vitest';
import {
  handoverMatches,
  handoverSource,
  parseHandoverCommand,
} from './handover-command';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const id = '33333333-3333-4333-8333-333333333333';
const row = {
  id,
  organization_id: org,
  project_id: project,
  number: 'HO-1',
  version: 3,
  status: 'draft',
  checklist: [
    {
      key: 'keys',
      label: 'Keys delivered',
      required: true,
      result: 'not_checked',
    },
  ],
};
const permissions = { save: true, approve: true };
const save = {
  section: 'operation_handover',
  projectId: project,
  values: {
    action: 'handover_save',
    input: {
      id,
      version: 3,
      results: [{ key: 'keys', result: 'pass', note: 'Delivered' }],
    },
  },
};

describe('version-bound handover commands', () => {
  it('retains exact checklist scope and version', () => {
    const retained = handoverSource(row, org, project, permissions)!;
    expect(handoverMatches(parseHandoverCommand(save), retained)).toBe(true);
    expect(
      handoverMatches(
        parseHandoverCommand({
          ...save,
          values: {
            ...save.values,
            input: { ...save.values.input, version: 2 },
          },
        }),
        retained,
      ),
    ).toBe(false);
    expect(handoverSource(row, org, id, permissions)).toBeNull();
  });

  it('refuses substitute checklist keys and duplicate results', () => {
    const retained = handoverSource(row, org, project, permissions)!;
    expect(
      handoverMatches(
        parseHandoverCommand({
          ...save,
          values: {
            ...save.values,
            input: {
              ...save.values.input,
              results: [{ key: 'other', result: 'pass' }],
            },
          },
        }),
        retained,
      ),
    ).toBe(false);
    expect(() =>
      parseHandoverCommand({
        ...save,
        values: {
          ...save.values,
          input: {
            ...save.values.input,
            results: [
              ...save.values.input.results,
              ...save.values.input.results,
            ],
          },
        },
      }),
    ).toThrow();
  });

  it('cannot approve without permission and all required checks', () => {
    const approval = parseHandoverCommand({
      ...save,
      values: {
        action: 'handover_approve',
        input: {
          ...save.values.input,
          commercial_review: 'Reviewed',
          materials_review: 'Reconciled',
          results: [{ key: 'keys', result: 'not_checked' }],
        },
      },
    });
    expect(
      handoverMatches(
        approval,
        handoverSource(row, org, project, permissions)!,
      ),
    ).toBe(false);
    const denied = handoverSource(row, org, project, {
      save: true,
      approve: false,
    })!;
    expect(denied.actions).toEqual(['handover_save']);
    expect(handoverMatches(approval, denied)).toBe(false);
    const final = handoverSource(
      { ...row, status: 'approved' },
      org,
      project,
      permissions,
    )!;
    expect(final.actions).toEqual([]);
    expect(final.initial).toBeUndefined();
  });
});
