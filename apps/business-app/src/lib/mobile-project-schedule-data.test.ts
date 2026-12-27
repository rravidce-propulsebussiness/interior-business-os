import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ services: vi.fn(), rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({ pageServices: mock.services }));
import {
  coherentProjectSchedulePlans,
  loadProjectScheduleContext,
  parseProjectScheduleContext,
} from '../app/dashboard/projects/project-schedule-data';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const stage = '33333333-3333-4333-8333-333333333333';
const otherStage = '44444444-4444-4444-8444-444444444444';
const row = (overrides: Record<string, unknown> = {}) => ({
  stage_id: stage,
  kind: 'work',
  index: 0,
  title: 'Foundation layout',
  version: 3,
  planned_start: '2026-12-22',
  planned_finish: '2026-12-27',
  note: '  Keep the access lane clear.  ',
  ...overrides,
});
const context = (
  sources = [row()],
  overrides: Record<string, unknown> = {},
) => ({
  organization_id: org,
  project_id: project,
  complete: true,
  can_submit: true,
  sources,
  ...overrides,
});
const parse = (value: unknown) =>
  parseProjectScheduleContext(value, org, project);
const stages = () => [
  { id: stage, activities: ['Foundation layout'], inspectionTopics: [] },
];

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({ client: { rpc: mock.rpc } });
  mock.rpc.mockResolvedValue({ data: context(), error: null });
});

describe('authoritative project planning sources', () => {
  it('reads only the current project RPC and preserves exact saved dates, note and integer version', async () => {
    expect(await loadProjectScheduleContext(org, project)).toEqual({
      access: { schemaVersion: 1, complete: true, submit: true },
      sources: [
        {
          id: `${stage}:work:0`,
          stageId: stage,
          kind: 'work',
          index: 0,
          title: 'Foundation layout',
          version: 3,
          plannedStart: '2026-12-22',
          plannedFinish: '2026-12-27',
          note: '  Keep the access lane clear.  ',
        },
      ],
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_stage_item_schedule_context',
      {
        p_org: org,
        p_project: project,
      },
    );
  });

  it('represents only explicit absence as version zero and leaves its baseline calculation to the existing UI', () => {
    const result = parse(
      context([
        row({
          version: 0,
          planned_start: null,
          planned_finish: null,
          note: '',
        }),
      ]),
    );
    expect(result.sources[0]).toMatchObject({
      version: 0,
      plannedStart: null,
      plannedFinish: null,
      note: '',
    });
    expect(coherentProjectSchedulePlans(stages(), [], result)).toEqual([]);
  });

  it('retains read-only eligibility and the maximum stored integer without inventing a next version', () => {
    expect(
      parse(context([row({ version: 2147483647 })], { can_submit: false })),
    ).toMatchObject({
      access: { complete: true, submit: false },
      sources: [{ version: 2147483647 }],
    });
  });

  it('canonicalizes ordering without changing values so independent reads can be compared', () => {
    const work = row();
    const check = row({ kind: 'check', title: 'Check footing dimensions' });
    expect(parse(context([work, check]))).toEqual(
      parse(context([check, work])),
    );
  });

  it.each([
    ['missing source list', { sources: undefined }],
    ['incomplete inventory', { complete: false }],
    ['untyped permission', { can_submit: 'true' }],
    ['foreign company', { organization_id: stage }],
    ['foreign project', { project_id: stage }],
    ['extra grant flag', { can_administer: true }],
  ])('does not authorize %s', (_name, override) => {
    expect(() => parse(context(undefined, override))).toThrow(
      'could not be confirmed',
    );
  });

  it.each([
    ['missing version', { version: undefined }],
    ['string version', { version: '3' }],
    ['fractional version', { version: 3.5 }],
    ['overflow version', { version: 2147483648 }],
    ['negative index', { index: -1 }],
    ['ineligible index', { index: 50 }],
    ['ungranted kind', { kind: 'material' }],
    ['changed title shape', { title: ' Foundation layout ' }],
    ['short title', { title: 'A' }],
    ['impossible date', { planned_start: '2026-02-30' }],
    ['reverse dates', { planned_finish: '2026-12-21' }],
    ['missing saved start', { planned_start: null }],
    ['missing saved finish', { planned_finish: null }],
    ['missing note', { note: undefined }],
    ['oversized note', { note: 'a'.repeat(501) }],
    ['false absence', { version: 0 }],
    ['extra source permission', { submit: true }],
  ])('holds %s instead of manufacturing a source', (_name, override) => {
    expect(() => parse(context([row(override)]))).toThrow(
      'could not be confirmed',
    );
  });

  it('requires an empty note as well as null dates for explicit absence', () => {
    expect(() =>
      parse(
        context([
          row({ version: 0, planned_start: null, planned_finish: null }),
        ]),
      ),
    ).toThrow();
  });

  it('rejects duplicate identities even when the duplicate has another version or title', () => {
    expect(() =>
      parse(context([row(), row({ version: 4, title: 'Changed layout' })])),
    ).toThrow();
  });

  it('rejects the complete oversized inventory instead of silently truncating it', () => {
    expect(() =>
      parse(context(Array.from({ length: 12000 }, () => row()))),
    ).toThrow();
  });

  it('disables typed planning on explicit access denial without converting it to an empty complete grant', async () => {
    mock.rpc.mockResolvedValue({ data: context(), error: { code: '42501' } });
    expect(await loadProjectScheduleContext(org, project)).toEqual({
      access: { schemaVersion: 1, complete: false, submit: false },
      sources: [],
    });
  });

  it.each(['22023', '57014', 'PGRST202'])(
    'fails the module refresh on source error %s',
    async (code) => {
      mock.rpc.mockResolvedValue({ data: context([]), error: { code } });
      await expect(loadProjectScheduleContext(org, project)).rejects.toThrow(
        'could not be confirmed',
      );
    },
  );

  it('does not retry a failed transport or grant an absence', async () => {
    mock.rpc.mockRejectedValue(new Error('Transport unavailable'));
    await expect(loadProjectScheduleContext(org, project)).rejects.toThrow(
      'Transport unavailable',
    );
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid scope before querying', async () => {
    await expect(
      loadProjectScheduleContext('other', project),
    ).rejects.toThrow();
    await expect(loadProjectScheduleContext(org, 'other')).rejects.toThrow();
    expect(mock.services).not.toHaveBeenCalled();
  });
});

describe('coherent displayed project schedules', () => {
  it('replaces stale rich rows from the exact source and preserves unrelated historical rows', () => {
    const stale = {
      stageId: stage,
      kind: 'work' as const,
      index: 0,
      title: 'Old layout',
      plannedStart: '2026-11-01',
      plannedFinish: '2026-11-02',
      note: '',
      version: 1,
    };
    const history = {
      ...stale,
      stageId: otherStage,
      kind: 'material' as const,
    };
    expect(
      coherentProjectSchedulePlans(
        stages(),
        [stale, history],
        parse(context()),
      ),
    ).toEqual([
      history,
      {
        stageId: stage,
        kind: 'work',
        index: 0,
        title: 'Foundation layout',
        plannedStart: '2026-12-22',
        plannedFinish: '2026-12-27',
        note: '  Keep the access lane clear.  ',
        version: 3,
      },
    ]);
  });

  it('fills a rich read fallback from saved sources without presenting baseline dates as saved data', () => {
    expect(
      coherentProjectSchedulePlans(stages(), [], parse(context())),
    ).toMatchObject([
      { version: 3, plannedStart: '2026-12-22', plannedFinish: '2026-12-27' },
    ]);
  });

  it('does not use stale rich rows when the context explicitly proves no saved row', () => {
    const stale = {
      stageId: stage,
      kind: 'work' as const,
      index: 0,
      title: 'Foundation layout',
      plannedStart: '2026-11-01',
      plannedFinish: '2026-11-02',
      note: 'stale',
      version: 3,
    };
    expect(
      coherentProjectSchedulePlans(
        stages(),
        [stale],
        parse(
          context([
            row({
              version: 0,
              planned_start: null,
              planned_finish: null,
              note: '',
            }),
          ]),
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    ['missing stage body', []],
    ['renamed item', [{ ...stages()[0]!, activities: ['Renamed layout'] }]],
    [
      'new item missing from source inventory',
      [{ ...stages()[0]!, activities: ['Foundation layout', 'New item'] }],
    ],
    ['removed item', [{ ...stages()[0]!, activities: [] }]],
    ['duplicate stage', [...stages(), ...stages()]],
    ['foreign stage', [{ ...stages()[0]!, id: otherStage }]],
  ])('does not combine sources with %s', (_name, value) => {
    expect(() =>
      coherentProjectSchedulePlans(value, [], parse(context())),
    ).toThrow();
  });

  it('requires every eligible work/check item through index 49, without granting index 50', () => {
    const activities = Array.from(
      { length: 51 },
      (_, index) => `Work item ${index}`,
    );
    const source = parse(
      context(
        activities.slice(0, 50).map((title, index) => row({ title, index })),
      ),
    );
    expect(
      coherentProjectSchedulePlans(
        [{ id: stage, activities, inspectionTopics: [] }],
        [],
        source,
      ),
    ).toHaveLength(50);
    expect(() =>
      coherentProjectSchedulePlans(
        [{ id: stage, activities, inspectionTopics: ['Check item'] }],
        [],
        source,
      ),
    ).toThrow();
  });
});
