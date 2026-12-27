import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  services: vi.fn(),
  authenticate: vi.fn(),
  context: vi.fn(),
  rpc: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('@business-os/auth/server', () => ({
  activeOrganization: mock.context,
  serverServices: mock.services,
}));
import { deliverProjectGate } from '../app/api/mobile/editor/project-gate';
import { PROJECT_GATE_KINDS } from '../app/dashboard/projects/project-gate-types';

const org = '11111111-1111-4111-8111-111111111111';
const project = '22222222-2222-4222-8222-222222222222';
const submission = '33333333-3333-4333-8333-333333333333';
const entry = '44444444-4444-4444-8444-444444444444';
const values = {
  kind: 'labour',
  description: '  Four workers entered the site  ',
  notes: '  Keep this note\n保留  ',
};
const command = (patch: Record<string, unknown> = {}) => ({
  operation: 'gate_add',
  projectId: project,
  target: {},
  values: { ...values },
  ...patch,
});
const accepted = { id: entry, action: 'gate_add' };
const result = {
  ok: true,
  operation: 'gate_add',
  projectId: project,
  entryId: entry,
  submissionId: submission,
};
const args = (kind = 'labour') => ({
  p_org: org,
  p_project: project,
  p_kind: kind,
  p_description: values.description,
  p_notes: values.notes,
  p_submission: submission,
});

beforeEach(() => {
  vi.resetAllMocks();
  mock.services.mockResolvedValue({
    authorization: { requireAuthenticatedUser: mock.authenticate },
    client: { rpc: mock.rpc },
  });
  mock.authenticate.mockResolvedValue({ id: 'user' });
  mock.context.mockResolvedValue({ userId: 'user', organizationId: org });
  mock.rpc.mockResolvedValue({ data: { ...accepted }, error: null });
});

describe('fixed protected gate-entry delivery', () => {
  it.each(PROJECT_GATE_KINDS)(
    'records %s with the original UUID and unchanged raw strings',
    async (kind) => {
      const input = command({ values: { ...values, kind } });
      const original = structuredClone(input);
      expect(await deliverProjectGate(input, submission)).toEqual(result);
      expect(input).toEqual(original);
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'project_site_gate_commit',
        args(kind),
      );
      expect(mock.authenticate).toHaveBeenCalledOnce();
      expect(mock.revalidate.mock.calls).toEqual([
        ['/dashboard/projects/' + project],
        ['/dashboard/projects/' + project + '/labour'],
        ['/dashboard/projects/' + project + '/site'],
      ]);
    },
  );

  it('looks up the same original request without invoking a mutation or reading the current register', async () => {
    expect(await deliverProjectGate(command(), submission, true)).toEqual(
      result,
    );
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_receipt_read',
      args(),
    );
    expect(Object.keys(result).sort()).toEqual([
      'entryId',
      'ok',
      'operation',
      'projectId',
      'submissionId',
    ]);
  });

  it('matches canonical space-only trim and Unicode character counts without rewriting the description', async () => {
    for (const description of ['  📦📦📦  ', ' \tA\n ']) {
      mock.rpc.mockClear();
      expect(
        await deliverProjectGate(
          command({ values: { ...values, description } }),
          submission,
        ),
      ).toEqual(result);
      expect(mock.rpc.mock.calls[0]?.[1]).toMatchObject({
        p_description: description,
      });
    }
    mock.services.mockClear();
    mock.rpc.mockClear();
    expect(
      await deliverProjectGate(
        command({ values: { ...values, description: '  📦📦  ' } }),
        submission,
      ),
    ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('leaves an unknown receipt held and never retries the create', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: null });
    expect(await deliverProjectGate(command(), submission, true)).toEqual({
      ok: false,
      message:
        'No receipt has been confirmed for this original gate entry. Its saved copy remains held.',
    });
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_receipt_read',
      args(),
    );
    expect(mock.revalidate).not.toHaveBeenCalled();
  });

  it.each([
    { description: '📦'.repeat(1500) },
    { notes: '📦'.repeat(3000) },
    { description: ' '.repeat(2000) + 'abc' + ' '.repeat(2000) },
  ])(
    'accepts canonical maximum and padded text without trimming its raw identity %#',
    async (patch) => {
      const input = command({ values: { ...values, ...patch } });
      expect(await deliverProjectGate(input, submission)).toEqual(result);
      expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
        'project_site_gate_commit',
        {
          ...args(),
          p_description: input.values.description,
          p_notes: input.values.notes,
        },
      );
    },
  );

  it('matches the exact 16000-byte jsonb boundary including escaped controls and literal slashes', async () => {
    const boundary = {
      kind: 'labour',
      description: 'abc',
      notes: '\u0001'.repeat(2657) + '/////',
    };
    expect(
      new TextEncoder().encode(JSON.stringify(boundary)).byteLength + 5,
    ).toBe(16000);
    expect(
      await deliverProjectGate(command({ values: boundary }), submission),
    ).toEqual(result);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      {
        ...args(),
        p_description: 'abc',
        p_notes: boundary.notes,
      },
    );
    mock.rpc.mockClear();
    mock.services.mockClear();
    for (const invalid of [
      { ...boundary, notes: boundary.notes + '/' },
      { ...values, notes: 'NUL\u0000cannot be a PostgreSQL text value' },
      { ...values, description: 'Unpaired ' + String.fromCharCode(0xd800) },
      { ...values, description: '📦'.repeat(1501) },
      { ...values, notes: '📦'.repeat(3001) },
    ])
      expect(
        await deliverProjectGate(command({ values: invalid }), submission),
      ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it.each([
    null,
    undefined,
    true,
    {},
    { id: entry },
    { id: entry, action: 'report_add' },
    { id: 'not-an-entry', action: 'gate_add' },
    { ...accepted, version: 1 },
    [accepted],
  ])(
    'does not manufacture acknowledgement from an invalid canonical result %#',
    async (data) => {
      for (const lookup of [false, true]) {
        mock.rpc.mockClear().mockResolvedValue({ data, error: null });
        expect(
          await deliverProjectGate(command(), submission, lookup),
        ).toMatchObject({ ok: false });
        expect(mock.rpc).toHaveBeenCalledTimes(1);
        expect(mock.rpc.mock.calls[0]?.[0]).toBe(
          lookup
            ? 'project_site_gate_receipt_read'
            : 'project_site_gate_commit',
        );
      }
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it.each(['42501', '40001', '22023', 'PGRST202'])(
    'holds %s failures without calling the legacy writer or another RPC',
    async (code) => {
      for (const lookup of [false, true]) {
        mock.rpc.mockClear().mockResolvedValue({
          data: accepted,
          error: { code, message: 'Original save unavailable' },
        });
        expect(await deliverProjectGate(command(), submission, lookup)).toEqual(
          { ok: false, message: 'Original save unavailable' },
        );
        expect(mock.rpc).toHaveBeenCalledTimes(1);
        expect(mock.rpc.mock.calls[0]?.[0]).toBe(
          lookup
            ? 'project_site_gate_receipt_read'
            : 'project_site_gate_commit',
        );
      }
      expect(mock.revalidate).not.toHaveBeenCalled();
    },
  );

  it.each([
    command({ operation: 'report_add' }),
    command({ projectId: 'bad' }),
    command({ target: { version: 1 } }),
    command({ target: [] }),
    command({ values: { ...values, kind: 'inspection' } }),
    command({ values: { ...values, description: ' a ' } }),
    command({ values: { ...values, description: 'a'.repeat(1501) } }),
    command({ values: { ...values, notes: 'a'.repeat(3001) } }),
    command({ values: { kind: 'labour', description: 'Workers arrived' } }),
    command({ values: { ...values, notes: null } }),
    command({ values: { ...values, file: 'unrelated-file' } }),
    command({ version: 1 }),
  ])(
    'rejects an invalid or unrelated input before any server action %#',
    async (input) => {
      expect(await deliverProjectGate(input, submission)).toMatchObject({
        ok: false,
      });
      expect(mock.services).not.toHaveBeenCalled();
      expect(mock.rpc).not.toHaveBeenCalled();
    },
  );

  it('requires a real submission identity before either fixed operation', async () => {
    for (const lookup of [false, true])
      expect(
        await deliverProjectGate(command(), 'another-copy', lookup),
      ).toMatchObject({ ok: false });
    expect(mock.services).not.toHaveBeenCalled();
  });

  it('requires authentication and a current organization before receipt inspection', async () => {
    mock.authenticate.mockRejectedValueOnce(new Error('Sign in'));
    expect(await deliverProjectGate(command(), submission, true)).toMatchObject(
      { ok: false, message: 'Sign in' },
    );
    expect(mock.context).not.toHaveBeenCalled();
    mock.context.mockResolvedValue(null);
    expect(await deliverProjectGate(command(), submission, true)).toMatchObject(
      { ok: false, message: 'Select an active company' },
    );
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('keeps an accepted receipt after a cache failure without a second create', async () => {
    mock.revalidate.mockImplementation(() => {
      throw new Error('Cache unavailable');
    });
    expect(await deliverProjectGate(command(), submission)).toEqual(result);
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith(
      'project_site_gate_commit',
      args(),
    );
  });

  it('does not retry a disconnected first send or receipt lookup', async () => {
    mock.rpc.mockRejectedValue(new Error('Response lost'));
    for (const lookup of [false, true]) {
      mock.rpc.mockClear();
      expect(
        await deliverProjectGate(command(), submission, lookup),
      ).toMatchObject({ ok: false, message: 'Response lost' });
      expect(mock.rpc).toHaveBeenCalledTimes(1);
    }
    expect(mock.revalidate).not.toHaveBeenCalled();
  });
});
