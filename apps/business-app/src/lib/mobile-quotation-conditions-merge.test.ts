import { beforeEach, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import { POST } from '../app/dashboard/quotations/[id]/conditions/route';
import {
  joinQuotationTerms,
  splitQuotationTerms,
} from '../app/dashboard/quotations/quotation-terms-format';

const db = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  commit: vi.fn(),
  allowed: vi.fn(),
  services: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: db.revalidate }));
vi.mock('../app/dashboard/commercial/service', () => ({
  commercialServices: db.services,
}));

const id = 'a77cd188-23db-47af-b9e5-2598bf29ebcb';
const org = 'b77cd188-23db-47af-b9e5-2598bf29ebcb';
const plan =
  '[STAGE_PAYMENT_PLAN]\nExisting milestone|100.00000000\n[/STAGE_PAYMENT_PLAN]';
const original = () => ({
  id,
  version: 7,
  status: 'draft',
  terms: joinQuotationTerms({
    inclusions: 'Current inclusions',
    exclusions: 'Current exclusions',
    warranty: 'Current warranty',
    additional: 'Current additional terms',
    paymentPlan: plan,
  }),
  customer_notes: 'Current customer note',
  internal_notes: 'Current private note',
  valid_until: '2027-01-31',
  discount: { kind: 'fixed', value: '10' },
});
const terms = () => ({
  kind: 'terms',
  validUntil: '2027-02-28',
  inclusions: 'Edited inclusions',
  exclusions: 'Edited exclusions',
  warranty: 'Edited warranty',
  additional: '',
  workProgramme: '',
  termination: '',
  disputeResolution: '',
  customerNotes: 'Edited customer note',
  internalNotes: 'Edited private note',
  discount: { kind: 'percentage', value: '5' },
});
const send = (payload: unknown, version = 7) =>
  POST(
    new Request('https://example.test/api/mobile/editor', {
      method: 'POST',
      headers: {
        origin: 'https://example.test',
        'content-type': 'application/json',
        'x-mobile-revision': String(version),
      },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ id }) },
  );

beforeEach(() => {
  vi.resetAllMocks();
  for (const call of [db.from, db.select, db.eq]) call.mockReturnValue(db);
  db.maybeSingle.mockResolvedValue({ data: original(), error: null });
  db.commit.mockResolvedValue(id);
  db.allowed.mockReturnValue(true);
  db.services.mockResolvedValue({
    org,
    client: db,
    commercial: { commit: db.commit },
    allowed: db.allowed,
  });
});

it('merges a captured Terms submission with the current server payment plan', async () => {
  const response = await send(terms());
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ id, version: 8 });
  expect(db.services).toHaveBeenCalledWith('quotation.edit', 'quotation');
  expect(db.eq).toHaveBeenCalledWith('organization_id', org);
  expect(db.eq).toHaveBeenCalledWith('id', id);
  const [organization, command] = db.commit.mock.calls[0]!;
  expect(organization).toBe(org);
  expect(command).toMatchObject({
    action: 'edit_revision',
    revision_id: id,
    version: 7,
    customer_notes: 'Edited customer note',
  });
  const saved = splitQuotationTerms(command.terms);
  expect(saved.inclusions).toBe('Edited inclusions');
  expect(saved.paymentPlan).toBe(plan);
});

it('merges a Payment submission without replacing current terms, notes, expiry or discount', async () => {
  const response = await send({
    kind: 'payments',
    stages: [{ name: 'New milestone', percent: '100' }],
  });
  expect(response.status).toBe(200);
  const command = db.commit.mock.calls[0]![1];
  const saved = splitQuotationTerms(command.terms);
  expect(saved.inclusions).toBe('Current inclusions');
  expect(saved.warranty).toBe('Current warranty');
  expect(saved.paymentPlan).toContain('New milestone|100.00000000');
  expect(saved.paymentPlan).not.toContain('Existing milestone');
  expect(command).toMatchObject({
    version: 7,
    customer_notes: 'Current customer note',
    internal_notes: 'Current private note',
    valid_until: '2027-01-31',
    discount: { kind: 'fixed', value: '10' },
  });
});

it('does not elevate discount capability through a captured Terms payload', async () => {
  db.allowed.mockReturnValue(false);
  expect((await send(terms())).status).toBe(200);
  expect(db.commit.mock.calls[0]![1].discount).toEqual({
    kind: 'fixed',
    value: '10',
  });
});

it('holds a second section at its original version after the first section has advanced the revision', async () => {
  db.maybeSingle.mockResolvedValue({
    data: { ...original(), version: 8 },
    error: null,
  });
  expect(
    (
      await send(
        {
          kind: 'payments',
          stages: [{ name: 'Retained milestone', percent: '100' }],
        },
        7,
      )
    ).status,
  ).toBe(409);
  expect(db.commit).not.toHaveBeenCalled();
  expect(db.revalidate).not.toHaveBeenCalled();
});

it('never commits a saved section to an issued revision', async () => {
  db.maybeSingle.mockResolvedValue({
    data: { ...original(), status: 'issued' },
    error: null,
  });
  expect((await send(terms())).status).toBe(409);
  expect(db.commit).not.toHaveBeenCalled();
});

it('keeps the database conflict authoritative if a concurrent writer wins after the fresh read', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    db.commit.mockRejectedValue(new DomainError('CONFLICT'));
    expect((await send(terms())).status).toBe(409);
    expect(db.commit).toHaveBeenCalledOnce();
    expect(db.revalidate).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
