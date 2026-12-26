import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({ client: { rpc: mocks.rpc } }),
}));
import {
  parseOperationRequestContext,
  loadOperationRequestContext,
} from './operation-request-data';
import {
  requestPayload,
  requestOrg,
  requestProject,
  requestId,
} from './operation-request.test-fixtures';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.rpc.mockResolvedValue({ data: requestPayload(), error: null });
});
describe('complete material request context', () => {
  it('retains complete current sources and choice identities with a separate read grant', async () => {
    const result = await loadOperationRequestContext(
      requestOrg,
      requestProject,
    );
    expect(result.access).toEqual({
      schemaVersion: 1,
      complete: true,
      view: true,
      submit: true,
    });
    expect(result.sources).toEqual(requestPayload().sources);
    expect(result.choices).toEqual(requestPayload().choices);
    expect(mocks.rpc).toHaveBeenCalledWith('operation_request_context', {
      p_org: requestOrg,
      p_project: requestProject,
    });
  });
  it('accepts an explicitly incomplete closed context and rejects any partial editable inventory', () => {
    const incomplete = {
      ...requestPayload(),
      complete: false,
      can_submit: false,
      creation: null,
      sources: [],
      choices: { stores: [], sites: [], materials: [] },
      reason: 'Too many choices',
    };
    expect(
      parseOperationRequestContext(incomplete, requestOrg, requestProject)
        .access,
    ).toEqual({ schemaVersion: 1, complete: false, view: true, submit: false });
    for (const change of [
      { can_submit: true },
      { creation: requestPayload().creation },
      { sources: requestPayload().sources },
      { choices: requestPayload().choices },
      { reason: null },
    ])
      expect(() =>
        parseOperationRequestContext(
          { ...incomplete, ...change },
          requestOrg,
          requestProject,
        ),
      ).toThrow();
  });
  it('accepts readable sources after loss of every write action', () => {
    const d = requestPayload();
    d.can_submit = false;
    d.creation.actions = [];
    d.sources[0]!.actions = [];
    expect(
      parseOperationRequestContext(d, requestOrg, requestProject).access,
    ).toEqual({ schemaVersion: 1, complete: true, view: true, submit: false });
  });
  it('requires the exact company project complete item sets and unique choice inventories', () => {
    for (const changed of [
      { ...requestPayload(), organization_id: requestId },
      { ...requestPayload(), project_id: requestId },
      {
        ...requestPayload(),
        sources: [...requestPayload().sources, ...requestPayload().sources],
      },
      {
        ...requestPayload(),
        choices: {
          ...requestPayload().choices,
          materials: [
            ...requestPayload().choices.materials,
            ...requestPayload().choices.materials,
          ],
        },
      },
      {
        ...requestPayload(),
        choices: {
          ...requestPayload().choices,
          sites: [
            { ...requestPayload().choices.sites[0], projectId: requestId },
          ],
        },
      },
      {
        ...requestPayload(),
        sources: [{ ...requestPayload().sources[0], items: [] }],
      },
      {
        ...requestPayload(),
        choices: { ...requestPayload().choices, stores: [] },
      },
      { ...requestPayload(), can_submit: false },
      { ...requestPayload(), reason: 'partial' },
    ])
      expect(() =>
        parseOperationRequestContext(changed, requestOrg, requestProject),
      ).toThrow();
  });
  it('treats read revocation as unavailable and preserves transient failures as failures', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } });
    expect(
      (await loadOperationRequestContext(requestOrg, requestProject)).access,
    ).toEqual({
      schemaVersion: 1,
      complete: false,
      view: false,
      submit: false,
    });
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '08006' } });
    await expect(
      loadOperationRequestContext(requestOrg, requestProject),
    ).rejects.toThrow();
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    await expect(
      loadOperationRequestContext(requestOrg, requestProject),
    ).rejects.toThrow();
  });
});
