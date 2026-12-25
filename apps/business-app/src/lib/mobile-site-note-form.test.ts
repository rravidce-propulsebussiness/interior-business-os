import { describe, expect, it } from 'vitest';
import {
  decodeSiteNoteDraft,
  siteNoteDraftForm,
  siteNoteDraftScope,
} from '../app/dashboard/operations/site-note-draft-form';
import {
  TASK_NOTE_STATUSES,
  type SiteNoteCommandAccess,
} from '../app/dashboard/operations/site-note-command-types';
import { operationDraftCodec } from '../app/dashboard/operations/operation-draft-codecs';
import type { MilestoneCommandAccess } from '../app/dashboard/operations/milestone-command-types';

const id = '75000000-0000-4000-8000-000000000001';
const projectId = '74000000-0000-4000-8000-000000000001';
const access: SiteNoteCommandAccess = {
  schemaVersion: 1,
  action: 'site_note',
  sourceEntity: 'project_tasks',
  sourceId: id,
  sourceVersion: 7,
  sourceStatus: 'in_progress',
  organizationId: '74000000-0000-4000-8000-000000000002',
  projectId,
  permissions: { view: true, submit: true },
};
const initial = { id, version: 7, note: '' };

describe('site-note unfinished values', () => {
  it.each(['', '   ', '  First note\nUnfinished next line  '])(
    'preserves exact raw text %j without claiming a submitted note',
    (note) => {
      expect(decodeSiteNoteDraft({ note })).toEqual({ note });
      expect(siteNoteDraftForm({ ...initial, note })).toEqual({ note });
    },
  );

  it('bounds text and excludes identity and task status from editable values', () => {
    expect(decodeSiteNoteDraft({ note: 'x'.repeat(10000) }).note).toHaveLength(
      10000,
    );
    expect(siteNoteDraftForm(initial)).toEqual({ note: '' });
    for (const value of [
      { note: 'x'.repeat(10001) },
      { note: 5 },
      { note: null },
      {},
      { note: '', id },
      { note: '', version: 8 },
      { note: '', status: 'done' },
    ])
      expect(() => decodeSiteNoteDraft(value)).toThrow(/needs review/);
  });
});

describe('site-note exact source binding', () => {
  it.each(TASK_NOTE_STATUSES)(
    'retains current independent submit permission for a %s task',
    (sourceStatus) => {
      expect(
        siteNoteDraftScope({ ...access, sourceStatus }, initial),
      ).not.toBeNull();
      const readOnly = {
        ...access,
        sourceStatus,
        permissions: { view: true, submit: false },
      };
      expect(siteNoteDraftScope(readOnly, initial)).not.toBeNull();
      expect(siteNoteDraftScope(readOnly, initial)).not.toBe(
        siteNoteDraftScope({ ...access, sourceStatus }, initial),
      );
    },
  );

  it('rejects wrong action/entity/source, malformed status/grant and unbound initial values', () => {
    expect(siteNoteDraftScope(undefined, initial)).toBeNull();
    const invalid: Partial<SiteNoteCommandAccess>[] = [
      { schemaVersion: 2 as 1 },
      { action: 'milestone_progress' as 'site_note' },
      { sourceEntity: 'project_milestones' as 'project_tasks' },
      { sourceId: 'wrong-task' },
      { projectId: 'wrong-project' },
      { organizationId: 'wrong-company' },
      { sourceStatus: 'completed' as SiteNoteCommandAccess['sourceStatus'] },
      { permissions: { view: false, submit: true } },
      { permissions: { view: true, submit: 'yes' as unknown as boolean } },
    ];
    for (const change of invalid)
      expect(siteNoteDraftScope({ ...access, ...change }, initial)).toBeNull();
    for (const change of [
      { id: projectId },
      { version: 8 },
      { note: 'Previous event text' },
    ])
      expect(siteNoteDraftScope(access, { ...initial, ...change })).toBeNull();
  });

  it('bounds versions so the exact next receipt remains representable', () => {
    for (const sourceVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER, Infinity])
      expect(
        siteNoteDraftScope(
          { ...access, sourceVersion },
          { ...initial, version: sourceVersion },
        ),
      ).toBeNull();
    expect(
      siteNoteDraftScope(
        { ...access, sourceVersion: Number.MAX_SAFE_INTEGER - 1 },
        { ...initial, version: Number.MAX_SAFE_INTEGER - 1 },
      ),
    ).not.toBeNull();
  });

  it('changes the retained binding for source, company, project, version, status or grant changes', () => {
    const original = siteNoteDraftScope(access, initial);
    for (const change of [
      { organizationId: projectId },
      { projectId: id },
      { sourceStatus: 'done' as const },
      { permissions: { view: true, submit: false } },
    ])
      expect(siteNoteDraftScope({ ...access, ...change }, initial)).not.toBe(
        original,
      );
    expect(
      siteNoteDraftScope(
        { ...access, sourceId: projectId },
        { ...initial, id: projectId },
      ),
    ).not.toBe(original);
    expect(
      siteNoteDraftScope(
        { ...access, sourceVersion: 8 },
        { ...initial, version: 8 },
      ),
    ).not.toBe(original);
  });
});

describe('fixed operation draft codecs', () => {
  it('does not expose a generic draft or submission codec', () => {
    for (const action of [
      '',
      'task_save',
      'milestone_progress_other',
      'site_note/other',
      '__proto__',
    ])
      expect(operationDraftCodec(action)).toBeNull();
  });

  it('keeps milestone and site-note state and source bindings distinct', () => {
    const milestone = operationDraftCodec('milestone_progress')!;
    const note = operationDraftCodec('site_note')!;
    const milestoneAccess: MilestoneCommandAccess = {
      ...access,
      action: 'milestone_progress',
      sourceEntity: 'project_milestones',
      sourceStatus: 'in_progress',
    };
    const milestoneInitial = {
      id,
      version: 7,
      status: 'in_progress',
      completion_percentage: '33.',
      reason: 'Keep raw',
    };
    expect(milestone.scope(milestoneAccess, milestoneInitial)).not.toBeNull();
    expect(note.scope(access, initial)).not.toBeNull();
    expect(milestone.scope(access, milestoneInitial)).toBeNull();
    expect(note.scope(milestoneAccess, initial)).toBeNull();
    expect(milestone.form(milestoneInitial)).toEqual({
      status: 'in_progress',
      completion_percentage: '33.',
      reason: 'Keep raw',
    });
    expect(() => milestone.decode({ note: 'Keep raw' })).toThrow();
    expect(() => note.decode(milestone.form(milestoneInitial))).toThrow();
    expect(note.decode({ note: '  Keep raw  ' })).toEqual({
      note: '  Keep raw  ',
    });
    expect(milestone.startLabel).toBe('Start from current milestone');
    expect(note.startLabel).toBe('Start a new site note');
  });
});
