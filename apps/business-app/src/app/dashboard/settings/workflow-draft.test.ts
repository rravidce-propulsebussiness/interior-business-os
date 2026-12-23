import { describe, expect, it } from 'vitest';
import type { PhoneRow } from '../phone-editor';
import {
  saveWorkflowPreparation,
  workflowDraftRevision,
} from './workflow-draft';

const stages = (days: number) => [
  {
    id: 'foundation',
    name: 'Foundation',
    repeatsPerFloor: false,
    days,
    items: [],
  },
];
const id = () => '11111111-1111-4111-8111-111111111111';

describe('workflow phone draft compare-and-set', () => {
  it('prevents a stale second editor from overwriting newer saved work', () => {
    const rows: PhoneRow[] = [];
    const first = saveWorkflowPreparation(
      rows,
      'construction',
      stages(5),
      undefined,
      'a'.repeat(64),
      id,
    );
    const second = saveWorkflowPreparation(
      rows,
      'construction',
      stages(6),
      first.revision,
      'b'.repeat(64),
      id,
    );
    const before = JSON.stringify(rows);
    expect(() =>
      saveWorkflowPreparation(
        rows,
        'construction',
        stages(7),
        first.revision,
        'b'.repeat(64),
        id,
      ),
    ).toThrow('another view');
    expect(JSON.stringify(rows)).toBe(before);
    expect(second.sourceVersion).toBe('a'.repeat(64));
  });

  it('does not overwrite an older draft when the local read is missing', () => {
    const rows: PhoneRow[] = [];
    saveWorkflowPreparation(
      rows,
      'interior',
      stages(5),
      undefined,
      'missing',
      id,
    );
    expect(() =>
      saveWorkflowPreparation(
        rows,
        'interior',
        stages(6),
        undefined,
        'missing',
        id,
      ),
    ).toThrow('another view');
    expect(rows).toHaveLength(1);
  });

  it('holds legacy unbound sources and refuses duplicate drafts', () => {
    const rows: PhoneRow[] = [
      {
        key: id(),
        label: 'Legacy',
        kind: 'workflow',
        state: 'draft',
        input: {
          industry: 'construction',
          localPreparation: true,
          rows: stages(5),
        },
      },
    ];
    const result = saveWorkflowPreparation(
      rows,
      'construction',
      stages(6),
      workflowDraftRevision(rows[0]!),
      'missing',
      id,
    );
    expect(result.sourceVersion).toBe('unbound');
    rows.push(structuredClone(rows[0]!));
    expect(() =>
      saveWorkflowPreparation(
        rows,
        'construction',
        stages(7),
        result.revision,
        'missing',
        id,
      ),
    ).toThrow('Multiple saved');
  });
});
