import { describe, expect, it } from 'vitest';
import type { PhoneRow } from '../phone-editor';
import {
  createWorkflowDraftSession,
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

describe('workflow editor session', () => {
  it('checks current access again when a queued write runs', async () => {
    const session = createWorkflowDraftSession(true, undefined);
    let writes = 0;
    const pending = Promise.resolve().then(() => {
      session.requireAccess();
      writes += 1;
    });
    session.updateAccess(false, undefined);
    await expect(pending).rejects.toThrow('editing access');
    expect(writes).toBe(0);
    session.updateAccess(true, undefined);
    expect(() => session.requireAccess()).not.toThrow();
  });

  it('rejects stale or deleted revisions without partially restoring', () => {
    const session = createWorkflowDraftSession(true, undefined);
    session.retain('construction', 'r2');
    const incoming = new Map([
      ['interior', 'i1'],
      ['construction', 'r1'],
    ]);
    expect(() => session.checkRestore(incoming)).toThrow('changed');
    expect(session.revision('interior')).toBeUndefined();
    expect(() => session.checkRestore(new Map())).toThrow('changed');
    expect(session.revision('construction')).toBe('r2');
    incoming.set('construction', 'r2');
    session.checkRestore(incoming);
    expect(session.revision('interior')).toBe('i1');
  });
});

// Retained Settings keeps each industry's original revision across access changes.
it('updates current persistence authority without discarding original revision evidence', () => {
  const session = createWorkflowDraftSession(true, {
    construction: 'a'.repeat(64),
  });
  session.retain('construction', 'original revision');
  session.retain('interior', 'separate revision');
  expect(() => session.requireAccess()).not.toThrow();
  session.updateAccess(false, undefined);
  expect(() => session.requireAccess()).toThrow('editing access');
  expect(session.revision('construction')).toBe('original revision');
  session.updateAccess(true, { construction: 'b'.repeat(64) });
  expect(() => session.requireAccess()).not.toThrow();
  expect(session.revision('interior')).toBe('separate revision');
  expect(session.source('construction')).toBe('b'.repeat(64));
  expect(session.source('interior')).toBe('missing');
});
