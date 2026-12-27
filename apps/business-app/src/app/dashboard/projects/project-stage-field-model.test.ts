import { describe, it, expect } from 'vitest';
import {
  projectStageFieldIndex,
  selectProjectStageField,
  canEditProjectStageField,
  canSubmitProjectStageField,
  projectStageFieldCommand,
} from './project-stage-field-model';
import {
  decodeProjectStageFieldView,
  projectStageFieldCopySchema,
} from './project-stage-field-native';
import {
  form,
  target,
  photo,
  upload,
  projectId,
  provider,
  nativeView,
  doneView,
  source,
  other,
} from './project-stage-field.test-fixtures';
const identity = {
  projectId,
  stageId: target.stageId,
  kind: target.kind,
  index: target.index,
};
const selection = () =>
  selectProjectStageField(
    projectStageFieldIndex(provider()),
    projectId,
    target.stageId,
    target.kind,
    target.index,
  )!;
describe('field source and native views fail closed', () => {
  it('distinguishes all three writers at one stage/index', () => {
    const value = provider();
    value.sources.push({
      ...source(),
      kind: 'activity',
      actions: ['done', 'reopen'],
    });
    const index = projectStageFieldIndex(value);
    expect(index.sources.size).toBe(2);
    expect(
      selectProjectStageField(
        index,
        projectId,
        target.stageId,
        'activity',
        target.index,
      )?.target.kind,
    ).toBe('activity');
  });
  it.each([
    { access: { ...provider().access, complete: false } },
    { sources: [source(), source()] },
    { access: { ...provider().access, submit: false } },
    { photos: [photo, photo] },
    { sources: [{ ...source(), photo }], photos: [] },
  ])('rejects partial/inconsistent inventory %j', (patch) =>
    expect(
      projectStageFieldIndex({ ...provider(), ...patch }).access,
    ).toBeNull(),
  );
  it('retains read-only access after every eligible field source disappears', () => {
    const index = projectStageFieldIndex({
      ...provider(),
      access: {
        schemaVersion: 1,
        complete: true,
        submit: false,
        upload: false,
      },
      sources: [],
      photos: [],
    });
    expect(index.access?.complete).toBe(true);
    expect(index.sources.size).toBe(0);
  });
  it('rejects source generation disagreements within one stage', () => {
    const first = source();
    expect(
      projectStageFieldIndex({
        ...provider(),
        sources: [
          first,
          {
            ...first,
            kind: 'activity',
            actions: ['done'],
            version: first.version + 1,
          },
        ],
      }).access,
    ).toBeNull();
  });
  it('saves/queues the same raw original with action-specific validation', () => {
    expect(canEditProjectStageField(nativeView(), selection())).toBe(true);
    expect(canSubmitProjectStageField(nativeView(), selection(), form())).toBe(
      true,
    );
    expect(
      canSubmitProjectStageField(nativeView(), selection(), {
        ...form(),
        note: 'changed',
      }),
    ).toBe(false);
  });
  it('holds changed source defaults even when a malformed reply reuses the target', () =>
    expect(
      canEditProjectStageField(
        {
          ...nativeView(),
          currentValues: { ...source().currentValues, crew: 'other' },
        },
        selection(),
      ),
    ).toBe(false));
  it('retains unused partial upload bytes in an immutable pause command', () => {
    const view = {
      ...nativeView(),
      values: { ...form(), photo: upload },
      status: 'pending' as const,
      canSave: false,
      canUpload: false,
      canSubmit: false,
      submissionId: other,
      attachment: {
        key: other,
        name: 'Original.png',
        photo: upload,
        bytes: 0,
        complete: false,
      },
    };
    expect(decodeProjectStageFieldView(view, identity).values?.photo).toEqual(
      upload,
    );
    expect(
      projectStageFieldCopySchema.safeParse({
        id: 'a'.repeat(64),
        target,
        values: view.values,
        status: 'cancelled',
        attachment: view.attachment,
      }).success,
    ).toBe(true);
    expect(() =>
      decodeProjectStageFieldView(
        {
          ...view,
          values: {
            ...form(),
            action: 'complete',
            measurements: [],
            photo: upload,
          },
        },
        identity,
      ),
    ).toThrow();
  });
  it('requires complete bytes only for a photo-consuming selected action', () => {
    const view = {
      ...nativeView(),
      values: { ...form(), photo: upload },
      attachment: {
        key: other,
        name: 'Original.png',
        photo: upload,
        bytes: 0,
        complete: false,
      },
    };
    expect(canSubmitProjectStageField(view, selection(), view.values)).toBe(
      true,
    );
    expect(
      canSubmitProjectStageField(
        {
          ...view,
          values: { ...view.values, action: 'complete', measurements: [] },
        },
        selection(),
        { ...view.values, action: 'complete', measurements: [] },
      ),
    ).toBe(false);
  });
  it('allows exact original receipt without current target and rejects every write flag', () => {
    expect(
      decodeProjectStageFieldView(doneView(), identity).receipt?.status,
    ).toBe('on_hold');
    for (const flag of [
      'canSave',
      'canSubmit',
      'canUpload',
      'canStartFresh',
      'canStartCurrent',
    ])
      expect(() =>
        decodeProjectStageFieldView({ ...doneView(), [flag]: true }, identity),
      ).toThrow();
  });
  it.each([
    { kind: 'activity' },
    { target: { ...target, kind: 'activity' } },
    { actions: ['failed'] },
    { token: 'not-native-proof' },
    { currentValues: form() },
    { receipt: { ...doneView().receipt, status: 'completed' } },
  ])('rejects forged/cross-writer reply %j', (patch) =>
    expect(() =>
      decodeProjectStageFieldView({ ...nativeView(), ...patch }, identity),
    ).toThrow(),
  );
  it('requires current exact identity for a bound work photo', () => {
    const bound = { ...target, photo };
    const values = {
      ...form(),
      action: 'complete' as const,
      measurements: [],
      photo: null,
    };
    expect(projectStageFieldCommand(projectId, bound, values)).not.toBeNull();
    const view = {
      ...nativeView(),
      target: bound,
      currentTarget: bound,
      values,
      photos: [],
    };
    expect(() => decodeProjectStageFieldView(view, identity)).toThrow();
  });
});
