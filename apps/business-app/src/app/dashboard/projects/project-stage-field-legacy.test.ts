import { beforeEach, describe, it, expect, vi } from 'vitest';
import {
  projectId,
  organizationId,
  target,
  photo,
  other,
  source,
} from './project-stage-field.test-fixtures';
const mock = vi.hoisted(() => ({
  services: vi.fn(),
  auth: vi.fn(),
  active: vi.fn(),
  rpc: vi.fn(),
  refresh: vi.fn(),
  evidence: vi.fn(),
  upload: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.refresh }));
vi.mock('@business-os/auth/server', () => ({
  serverServices: mock.services,
  pageServices: mock.services,
  activeOrganization: mock.active,
}));
vi.mock('./[id]/site/qc-evidence', () => ({
  verifyProjectStageQcEvidence: mock.evidence,
}));
vi.mock('./[id]/site/actions', () => ({ uploadProjectSiteMedia: mock.upload }));
import { updateWorkItem } from './[id]/site/work-item-actions';
import {
  saveProjectStageItem,
  passProjectStageChecks,
} from './[id]/site/stage-checklist-actions';
const input = {
  projectId,
  stageId: target.stageId,
  index: 0,
  title: target.title,
};
const form = (action = 'complete') => {
  const f = new FormData();
  f.set('action', action);
  f.set('decision', 'done');
  f.set('photo_id', photo.mediaId);
  f.set('note', '  Original exact note  ');
  return f;
};
beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    client: { rpc: mock.rpc },
    authorization: { requireAuthenticatedUser: mock.auth },
  });
  mock.auth.mockResolvedValue({ id: other });
  mock.active.mockResolvedValue({ organizationId });
  mock.rpc.mockResolvedValue({ error: null, data: {} });
  mock.evidence.mockResolvedValue(photo);
});
describe('hosted canonical field actions preserve evidence and acceptance', () => {
  it.each(['work', 'check'] as const)(
    'requires current trusted evidence before the legacy %s writer',
    async (kind) => {
      const result =
        kind === 'work'
          ? await updateWorkItem(input, form())
          : await saveProjectStageItem({ ...input, kind: 'check' }, form());
      expect(result.saved).toBe(true);
      expect(mock.evidence).toHaveBeenCalledWith(
        { rpc: mock.rpc },
        organizationId,
        projectId,
        other,
        photo.mediaId,
        ...(kind === 'work' ? [undefined] : []),
      );
      expect(mock.evidence.mock.invocationCallOrder[0]).toBeLessThan(
        mock.rpc.mock.invocationCallOrder[0]!,
      );
    },
  );
  it.each(['work', 'check'] as const)(
    'holds the %s action on uncertain evidence verification without deleting the referenced original',
    async (kind) => {
      mock.evidence.mockRejectedValue(Error('R2 lookup uncertain'));
      const result =
        kind === 'work'
          ? await updateWorkItem(input, form())
          : await saveProjectStageItem({ ...input, kind: 'check' }, form());
      expect(result.saved).toBe(false);
      expect(mock.rpc).not.toHaveBeenCalled();
      expect(mock.refresh).not.toHaveBeenCalled();
    },
  );
  it.each(['work', 'check'] as const)(
    'preserves accepted %s after cache refresh fails',
    async (kind) => {
      mock.refresh.mockImplementation(() => {
        throw Error('Refresh failed');
      });
      const result =
        kind === 'work'
          ? await updateWorkItem(input, form())
          : await saveProjectStageItem({ ...input, kind: 'check' }, form());
      expect(result.saved).toBe(true);
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    },
  );
  it('verifies only exact current bound work evidence before fallback completion', async () => {
    const f = form();
    f.delete('photo_id');
    mock.rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === 'project_stage_field_context'
          ? {
              organization_id: organizationId,
              project_id: projectId,
              complete: true,
              can_submit: true,
              can_upload: true,
              sources: [{ ...source(), photo }],
              photos: [photo],
              reason: null,
            }
          : {},
    }));
    expect((await updateWorkItem(input, f)).saved).toBe(true);
    expect(mock.evidence).toHaveBeenCalledWith(
      { rpc: mock.rpc },
      organizationId,
      projectId,
      other,
      photo.mediaId,
      photo,
    );
    expect(mock.rpc.mock.calls.map((c) => c[0])).toEqual([
      'project_stage_field_context',
      'project_work_item_command',
    ]);
  });
  it('does not silently reuse previous evidence to pass a check', async () => {
    const f = form();
    f.delete('photo_id');
    expect(
      (await saveProjectStageItem({ ...input, kind: 'check' }, f)).saved,
    ).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
    expect(mock.evidence).not.toHaveBeenCalled();
  });
  it('does not request evidence for pause', async () => {
    expect((await updateWorkItem(input, form('pause'))).saved).toBe(true);
    expect(mock.evidence).not.toHaveBeenCalled();
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('verifies each chosen batch photograph before the canonical all-or-nothing batch', async () => {
    const f = new FormData();
    f.set(
      'items',
      JSON.stringify([
        {
          index: 0,
          title: target.title,
          note: 'first',
          photo_id: photo.mediaId,
        },
        {
          index: 1,
          title: 'Second check',
          note: 'second',
          photo_id: photo.mediaId,
        },
      ]),
    );
    expect(
      (await passProjectStageChecks(projectId, target.stageId, f)).saved,
    ).toBe(true);
    expect(mock.evidence).toHaveBeenCalledTimes(1);
    expect(mock.rpc).toHaveBeenCalledWith(
      'project_stage_checklist_batch_command',
      expect.objectContaining({ p_finish: false }),
    );
  });
  it('holds the entire chosen batch on unverifiable evidence', async () => {
    const f = new FormData();
    f.set(
      'items',
      JSON.stringify([
        { index: 0, title: target.title, photo_id: photo.mediaId },
      ]),
    );
    mock.evidence.mockRejectedValue(Error('Read uncertain'));
    expect(
      (await passProjectStageChecks(projectId, target.stageId, f)).saved,
    ).toBe(false);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('preserves accepted batch evidence on refresh failure', async () => {
    const f = new FormData();
    f.set(
      'items',
      JSON.stringify([
        { index: 0, title: target.title, photo_id: photo.mediaId },
      ]),
    );
    mock.refresh.mockImplementation(() => {
      throw Error('Cache unavailable');
    });
    expect(
      (await passProjectStageChecks(projectId, target.stageId, f)).saved,
    ).toBe(true);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
});
