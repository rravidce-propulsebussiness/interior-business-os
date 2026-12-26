import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectStageFieldCommand } from '../app/dashboard/projects/project-stage-field-types';
import { newProjectStageFieldForm } from '../app/dashboard/projects/project-stage-field-schema';

const mock = vi.hoisted(() => ({ submit: vi.fn(), lookup: vi.fn() }));
vi.mock('../app/dashboard/projects/[id]/site/field-actions', () => ({
  submitProjectStageField: mock.submit,
  lookupProjectStageField: mock.lookup,
}));
import { deliverProjectField } from '../app/api/mobile/editor/project-field';

const projectId = '11111111-1111-4111-8111-111111111111';
const stageId = '22222222-2222-4222-8222-222222222222';
const submissionId = '33333333-3333-4333-8333-333333333333';
const mediaId = '44444444-4444-4444-8444-444444444444';
const photo = {
  mediaId,
  generation: mediaId,
  version: 1,
  filename: 'original.png',
  mime: 'image/png' as const,
  byteSize: 4,
  sha256: 'a'.repeat(64),
};
const upload = {
  kind: 'upload' as const,
  filename: photo.filename,
  mime: photo.mime,
  byteSize: photo.byteSize,
  sha256: photo.sha256,
};
const file = new File(['abcd'], 'original.png', { type: 'image/png' });
function command(): ProjectStageFieldCommand {
  return {
    operation: 'stage_field',
    projectId,
    target: {
      stageId,
      stageTitle: 'Foundation works',
      kind: 'work',
      index: 0,
      title: 'Cast foundation footing',
      context: stageId + ':' + 'a'.repeat(32),
      version: 4,
      stageStatus: 'in_progress',
      status: 'in_progress',
      recordId: null,
      actorId: null,
      assigneeId: null,
      photo: null,
    },
    values: {
      ...newProjectStageFieldForm(),
      action: 'pause',
      note: '  exact observations\n',
      measurements: [
        { label: 'Unfinished measurement', value: '1e', unit: 'mm' },
      ],
      photo: upload,
    },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.submit.mockResolvedValue({
    ok: false,
    message: 'Original command awaiting confirmation.',
  });
  mock.lookup.mockResolvedValue({
    ok: false,
    message: 'Original receipt not found.',
  });
});

describe('field transport dispatch preserves raw action-specific evidence', () => {
  it.each([
    'start',
    'pause',
    'resume',
    'assign',
    'skip',
    'add_optional',
  ] as const)(
    'retains an unrelated photo choice without uploading it for %s',
    async (action) => {
      const input = command();
      input.values.action = action;
      if (action === 'skip') {
        input.target.index = 1001;
        input.values.reason = '  Optional work is no longer required.  ';
      }
      if (action === 'add_optional') {
        input.values.reason = '  Additional agreed site work is needed.  ';
        input.values.title = '  Optional site protection  ';
      }
      const original = structuredClone(input);
      expect(await deliverProjectField(input, submissionId)).toEqual({
        ok: false,
        message: 'Original command awaiting confirmation.',
      });
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(
        original,
        submissionId,
        null,
      );
      expect(input).toEqual(original);
      expect(mock.lookup).not.toHaveBeenCalled();
    },
  );
  it('rejects attached bytes for an action that does not consume the raw photo choice', async () => {
    expect((await deliverProjectField(command(), submissionId, file)).ok).toBe(
      false,
    );
    expect(mock.submit).not.toHaveBeenCalled();
    expect(mock.lookup).not.toHaveBeenCalled();
  });
  it('requires the selected upload only for canonical work completion', async () => {
    const input = command();
    input.values.action = 'complete';
    input.values.measurements = [];
    expect((await deliverProjectField(input, submissionId)).ok).toBe(false);
    expect(mock.submit).not.toHaveBeenCalled();
    await deliverProjectField(input, submissionId, file);
    expect(mock.submit).toHaveBeenCalledExactlyOnceWith(
      input,
      submissionId,
      file,
    );
  });
  it('uses an exactly bound earlier work photograph without invented upload bytes', async () => {
    const input = command();
    input.values.action = 'complete';
    input.values.measurements = [];
    input.target.photo = photo;
    input.values.photo = null;
    await deliverProjectField(input, submissionId);
    expect(mock.submit).toHaveBeenCalledExactlyOnceWith(
      input,
      submissionId,
      null,
    );
  });
  it.each(['activity', 'check'] as const)(
    'keeps %s on its distinct canonical identity',
    async (kind) => {
      const input = command();
      input.target.kind = kind;
      input.target.status = 'pending';
      input.values.action = 'done';
      input.values.photo = { kind: 'existing', ...photo };
      await deliverProjectField(input, submissionId);
      expect(mock.submit).toHaveBeenCalledExactlyOnceWith(
        input,
        submissionId,
        null,
      );
      expect(mock.submit.mock.calls[0]?.[0].target.kind).toBe(kind);
    },
  );
  it('does not substitute the legacy done action for work completion', async () => {
    const input = command();
    input.values.action = 'done';
    expect((await deliverProjectField(input, submissionId)).ok).toBe(false);
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('looks up the original uploaded-photo command without requiring or sending its file again', async () => {
    const input = command();
    input.values.action = 'complete';
    input.values.measurements = [];
    expect(await deliverProjectField(input, submissionId, null, true)).toEqual({
      ok: false,
      message: 'Original receipt not found.',
    });
    expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('holds lookup failure without converting it to a second mutation', async () => {
    mock.lookup.mockRejectedValue(new Error('Response lost'));
    const input = command();
    expect(
      (await deliverProjectField(input, submissionId, null, true)).ok,
    ).toBe(false);
    expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(input, submissionId);
    expect(mock.submit).not.toHaveBeenCalled();
  });
  it('refuses a lookup attachment, malformed identity and unknown receipt-only flag', async () => {
    const input = command();
    expect(
      (await deliverProjectField(input, submissionId, file, true)).ok,
    ).toBe(false);
    expect((await deliverProjectField(input, 'another')).ok).toBe(false);
    expect(
      (await deliverProjectField({ ...input, receiptOnly: true }, submissionId))
        .ok,
    ).toBe(false);
    expect(mock.lookup).not.toHaveBeenCalled();
    expect(mock.submit).not.toHaveBeenCalled();
  });
});

it('routes an old one-emoji field label only through exact read-only receipt lookup', async () => {
  const c = command();
  c.values.action = 'measure';
  c.values.measurements = [{ label: '😀', value: '1', unit: 'mm' }];
  expect((await deliverProjectField(c, submissionId)).ok).toBe(false);
  expect(mock.submit).not.toHaveBeenCalled();
  expect(mock.lookup).not.toHaveBeenCalled();
  await deliverProjectField(c, submissionId, null, true);
  expect(mock.lookup).toHaveBeenCalledExactlyOnceWith(c, submissionId);
  expect(mock.submit).not.toHaveBeenCalled();
});
