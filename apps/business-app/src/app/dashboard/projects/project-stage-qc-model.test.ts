import { describe, expect, it } from 'vitest';
import {
  canEditProjectStageQc,
  canSubmitProjectStageQc,
  projectStageQcCommand,
  projectStageQcIndex,
  sameProjectStageQcEvidence,
  sameProjectStageQcForm,
  sameProjectStageQcTarget,
  selectProjectStageQc,
} from './project-stage-qc-model';
import {
  doneView,
  form,
  nativeView,
  other,
  photo,
  projectId,
  provider,
  target,
  upload,
} from './project-stage-qc.test-fixtures';
const select = () =>
  selectProjectStageQc(
    projectStageQcIndex(provider()),
    projectId,
    target.stageId,
    target.index,
  )!;

describe('exact current QC sources and photo authority', () => {
  it('selects the exact project, stage and index without editing caller inventories', () => {
    const input = provider();
    const original = structuredClone(input);
    const inventory = projectStageQcIndex(input);
    expect(
      selectProjectStageQc(inventory, projectId, target.stageId, 0)?.target,
    ).toEqual(target);
    expect(
      selectProjectStageQc(inventory, other, target.stageId, 0),
    ).toBeNull();
    expect(selectProjectStageQc(inventory, projectId, other, 0)).toBeNull();
    expect(
      selectProjectStageQc(inventory, projectId, target.stageId, 1),
    ).toBeNull();
    expect(input).toEqual(original);
  });
  it.each([
    {
      access: { schemaVersion: 1, complete: false, submit: true, upload: true },
    },
    {
      access: { schemaVersion: 1, complete: true, submit: false, upload: true },
    },
    { sources: [provider().sources[0], provider().sources[0]] },
    {
      sources: [
        provider().sources[0],
        { ...provider().sources[0], index: 1, version: target.version + 1 },
      ],
    },
    { sources: [{ ...provider().sources[0], fieldStatus: 'recheck' }] },
    { photos: [photo, photo] },
    { photos: [{ ...photo, sha256: 'unverified' }] },
    { reason: 'Inspection photo identity is incomplete.' },
  ])('holds an incomplete or incoherent authority snapshot %#', (patch) => {
    const inventory = projectStageQcIndex({
      ...provider(),
      ...patch,
    } as Parameters<typeof projectStageQcIndex>[0]);
    expect(inventory.access).toBeNull();
    expect(inventory.message).not.toBe('');
    expect(
      selectProjectStageQc(inventory, projectId, target.stageId, 0),
    ).toBeNull();
  });
  it('keeps revoked-write project identity read-only and never supplies inferred role grants', () => {
    const input = provider();
    input.access.submit = false;
    input.access.upload = false;
    input.sources = [];
    input.photos = [];
    expect(projectStageQcIndex(input).access).toEqual(input.access);
    expect(canEditProjectStageQc(doneView(), null)).toBe(false);
  });
  it.each([
    'stageId',
    'stageTitle',
    'index',
    'title',
    'fieldCheckId',
    'fieldStatus',
    'fieldActor',
    'context',
    'version',
    'status',
  ] as const)('binds the original target %s', (field) => {
    expect(
      sameProjectStageQcTarget(target, {
        ...target,
        [field]:
          typeof target[field] === 'number'
            ? Number(target[field]) + 1
            : String(target[field]) + 'changed',
      }),
    ).toBe(false);
  });
  it.each([
    'mediaId',
    'generation',
    'version',
    'filename',
    'mime',
    'byteSize',
    'sha256',
  ] as const)(
    'binds existing photo %s without substituting the latest asset',
    (field) => {
      expect(
        sameProjectStageQcEvidence(
          { kind: 'existing', ...photo },
          {
            kind: 'existing',
            ...photo,
            [field]:
              typeof photo[field] === 'number'
                ? Number(photo[field]) + 1
                : String(photo[field]) + 'changed',
          },
        ),
      ).toBe(false);
    },
  );
  it('derives only a canonical submission copy while raw notes and incomplete choices stay unchanged', () => {
    const raw = form();
    const original = structuredClone(raw);
    expect(projectStageQcCommand(projectId, target, raw)?.values.notes).toBe(
      'Exact original remarks',
    );
    expect(raw).toEqual(original);
    for (const patch of [
      { decision: '' },
      { onsite: false },
      { photo: null },
      { notes: 'x'.repeat(2001) },
      { notes: '\u0000raw' },
    ])
      expect(
        projectStageQcCommand(projectId, target, {
          ...raw,
          ...patch,
        } as ReturnType<typeof form>),
      ).toBeNull();
  });
  it('requires the acknowledged raw form, current allowed decision and exact current evidence', () => {
    const view = nativeView();
    const selection = select();
    expect(canSubmitProjectStageQc(view, selection, form())).toBe(true);
    expect(
      canSubmitProjectStageQc(view, selection, {
        ...form(),
        notes: 'Different visible text',
      }),
    ).toBe(false);
    selection.decisions = ['failed'];
    expect(canSubmitProjectStageQc(view, selection, form())).toBe(false);
    view.photos = [{ ...photo, version: 4 }];
    expect(canSubmitProjectStageQc(view, select(), form())).toBe(false);
    expect(
      sameProjectStageQcForm(form(), {
        ...form(),
        notes: 'Exact original remarks',
      }),
    ).toBe(false);
  });
  it('requires complete isolated upload bytes and an independent current upload grant', () => {
    const view = nativeView();
    const selection = select();
    const values = { ...form(), photo: upload };
    view.values = values;
    view.attachment = {
      key: other,
      name: upload.filename,
      photo: upload,
      bytes: upload.byteSize,
      complete: false,
    };
    expect(canSubmitProjectStageQc(view, selection, values)).toBe(false);
    view.attachment.complete = true;
    expect(canSubmitProjectStageQc(view, selection, values)).toBe(true);
    selection.upload = false;
    expect(canSubmitProjectStageQc(view, selection, values)).toBe(false);
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'does not edit a %s original despite misleading grants',
    (status) => {
      expect(canEditProjectStageQc({ ...nativeView(), status }, select())).toBe(
        false,
      );
      expect(
        canSubmitProjectStageQc({ ...nativeView(), status }, select(), form()),
      ).toBe(false);
    },
  );
});
