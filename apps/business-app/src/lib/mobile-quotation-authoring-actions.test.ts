import { beforeEach, expect, it, vi } from 'vitest';
import { DomainError } from '@business-os/shared';
import { parseCustomBrandQuote } from '@business-os/core/custom-brand-quote';
import {
  calculateSftEstimate,
  encodeSftEstimate,
  parseSftEstimate,
} from '@business-os/core/sft-quotation';

const mock = vi.hoisted(() => ({
  service: vi.fn(),
  permission: vi.fn(),
  allowed: vi.fn(),
  commit: vi.fn(),
  preview: vi.fn(),
  packages: vi.fn(),
  constructionPackages: vi.fn(),
  rates: vi.fn(),
  revalidate: vi.fn(),
  snapshot: vi.fn(),
  industry: 'interior',
  revision: {} as Record<string, unknown>,
  revisionError: null as { code: string } | null,
  missingRevision: false,
  existing: [] as Array<{ id: string; description?: string }>,
  missingProject: false,
  queries: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mock.revalidate }));
vi.mock('../app/dashboard/commercial/service', () => ({
  commercialServices: mock.service,
}));
vi.mock('@business-os/database/construction-rates', () => ({
  createConstructionRatesRepository: () => ({
    preview: mock.preview,
    list: mock.rates,
  }),
}));
vi.mock('@business-os/database/construction-packages', () => ({
  createConstructionPackagesRepository: () => ({
    list: mock.constructionPackages,
  }),
}));
vi.mock('@business-os/database/quotation-packages', () => ({
  createQuotationPackagesRepository: () => ({ list: mock.packages }),
}));
vi.mock('../app/dashboard/pricing/construction/package-pdf-snapshot', () => ({
  snapshotConstructionPackagePdf: mock.snapshot,
}));

import {
  saveCustomBrandQuote,
  saveFloorwiseSftEstimate,
} from '../app/dashboard/quotations/construction-actions';
import { addInteriorStudioLine } from '../app/dashboard/quotations/interior-actions';
import { applyIndustryQuotationPackage } from '../app/dashboard/quotations/industry-package-actions';

const id = '11111111-1111-4111-8111-111111111111';
const org = '22222222-2222-4222-8222-222222222222';
const projectId = '33333333-3333-4333-8333-333333333333';
const industryId = '44444444-4444-4444-8444-444444444444';
const optionId = '55555555-5555-4555-8555-555555555555';
const lineId = '66666666-6666-4666-8666-666666666666';
const entry = () => ({
  revisionId: id,
  version: 7,
  room: 'Kitchen',
  item: 'Base cabinet',
  length: '8.25',
  width: '7.50',
  rate: '900',
  plywood: 'BWP',
  finish: 'Laminate',
  hardware: 'Soft close',
  door: 'Shaker',
  remarks: 'Saved without clearing other form fields',
});
const companyPackage = () => ({
  id: optionId,
  industryKey: 'interior',
  name: 'Complete interior',
  code: 'INT-1',
  description: 'Company specifications',
  pricingBasis: 'per_sqft',
  basePrice: '1200',
  currency: 'INR',
  status: 'active',
  version: 4,
});
const packageInput = () => ({
  revisionId: id,
  version: 7,
  packageId: optionId,
  quantity: '12.5',
});
const customInput = () => ({ ids: [optionId], areaSqft: '1250' });
const currentPrice = () => ({
  options: [
    {
      id: optionId,
      category: 'Cement',
      name: 'Current company brand',
      specification: 'Current specification',
      ratePerSqft: '150',
      unitPrice: '300',
      consumptionPerSqft: '0.5',
      priceUnit: 'bag',
      isDefault: true,
      status: 'active',
      version: 3,
    },
  ],
  areaSqft: '1250',
  ratePerSqft: '150',
  total: '187500',
});
beforeEach(() => {
  vi.resetAllMocks();
  mock.industry = 'interior';
  mock.revision = {
    id,
    version: 7,
    status: 'draft',
    currency: 'INR',
    project_id: projectId,
  };
  mock.existing = [];
  mock.revisionError = null;
  mock.missingRevision = false;
  mock.missingProject = false;
  mock.queries = [];
  mock.commit.mockResolvedValue(id);
  mock.preview.mockResolvedValue(currentPrice());
  mock.packages.mockResolvedValue([companyPackage()]);
  mock.constructionPackages.mockResolvedValue([]);
  mock.rates.mockResolvedValue([]);
  mock.permission.mockResolvedValue({});
  mock.allowed.mockReturnValue(true);
  mock.service.mockResolvedValue({
    org,
    allowed: mock.allowed,
    authorization: { requirePermission: mock.permission },
    repository: {
      industries: async () => [{ id: industryId, key: mock.industry }],
    },
    commercial: { saveManualLine: mock.commit },
    client: {
      from(table: string) {
        const query = { table, filters: [] as Array<[string, unknown]> };
        mock.queries.push(query);
        const execute = async () => ({
          data:
            table === 'quotation_revisions'
              ? mock.missingRevision
                ? null
                : { ...mock.revision }
              : table === 'projects'
                ? mock.missingProject
                  ? null
                  : { industry_id: industryId }
                : table === 'quotation_items'
                  ? [...mock.existing]
                  : null,
          error: table === 'quotation_revisions' ? mock.revisionError : null,
        });
        const builder = {
          select: () => builder,
          eq(field: string, value: unknown) {
            query.filters.push([field, value]);
            return builder;
          },
          or: () => builder,
          limit: () => builder,
          maybeSingle: execute,
          then(
            resolve: (value: unknown) => unknown,
            reject?: (error: unknown) => unknown,
          ) {
            return execute().then(resolve, reject);
          },
        };
        return builder;
      },
    },
  });
});

it('reuses the exact Custom Quote line with current company pricing and a transaction-bound receipt', async () => {
  mock.industry = 'construction';
  mock.existing = [{ id: lineId }];
  const result = await saveCustomBrandQuote(id, 7, customInput());
  expect(result).toMatchObject({ ok: true, id, version: 8, total: '187500' });
  expect(mock.preview).toHaveBeenCalledExactlyOnceWith(org, [optionId], '1250');
  expect(mock.commit).toHaveBeenCalledOnce();
  const [savedOrg, savedId, version, payload] = mock.commit.mock.calls[0]!;
  expect([savedOrg, savedId, version]).toEqual([org, id, 7]);
  expect(payload).toMatchObject({ id: lineId, quantity: '1250', rate: '150' });
  expect(parseCustomBrandQuote(payload.description)).toMatchObject({
    total: '187500',
    selections: [
      { id: optionId, name: 'Current company brand', unitPrice: '300' },
    ],
  });
  expect(
    mock.queries.filter((query) => query.table === 'quotation_revisions'),
  ).toHaveLength(1);
  for (const query of mock.queries)
    expect(query.filters).toContainEqual(['organization_id', org]);
});
it('computes interior area canonically and confirms the exact submitted revision without a price-read permission', async () => {
  mock.revision.currency = 'USD';
  mock.allowed.mockReturnValue(false);
  const result = await addInteriorStudioLine(entry());
  expect(result).toMatchObject({ ok: true, id, version: 8 });
  expect(mock.permission).toHaveBeenCalledExactlyOnceWith(
    org,
    'quotation.override_rate',
    { moduleKey: 'quotation' },
  );
  expect(mock.commit).toHaveBeenCalledExactlyOnceWith(
    org,
    id,
    7,
    expect.objectContaining({
      quantity: '61.88',
      rate: '900',
      name: 'Kitchen — Base cabinet',
      description: expect.stringContaining('8.25 ft × 7.50 ft = 61.88 sq ft'),
    }),
  );
  expect(mock.preview).not.toHaveBeenCalled();
  expect(mock.packages).not.toHaveBeenCalled();
});
it('rejects a rounded zero-area line before the transaction', async () => {
  expect(
    await addInteriorStudioLine({ ...entry(), length: '0.01', width: '0.01' }),
  ).toMatchObject({ ok: false, status: 422 });
  expect(mock.commit).not.toHaveBeenCalled();
});
it('uses the current authorized company package snapshot and original revision version', async () => {
  const result = await applyIndustryQuotationPackage(packageInput());
  expect(result).toMatchObject({ ok: true, id, version: 8 });
  expect(mock.packages).toHaveBeenCalledExactlyOnceWith(org);
  expect(mock.commit).toHaveBeenCalledExactlyOnceWith(
    org,
    id,
    7,
    expect.objectContaining({
      name: 'Complete interior',
      quantity: '12.5',
      unit: 'sq ft',
      rate: '1200',
      description: expect.stringContaining('Package version: 4'),
    }),
  );
});

const actions = ['custom', 'line', 'package'] as const;
function save(kind: (typeof actions)[number]) {
  if (kind === 'custom') {
    mock.industry = 'construction';
    return saveCustomBrandQuote(id, 7, customInput());
  }
  return kind === 'line'
    ? addInteriorStudioLine(entry())
    : applyIndustryQuotationPackage(packageInput());
}
it.each(actions)(
  'rejects stale %s inputs before a transaction and keeps the original version on a transaction conflict',
  async (kind) => {
    mock.revision.version = 8;
    expect(await save(kind)).toMatchObject({ ok: false, status: 409 });
    expect(mock.commit).not.toHaveBeenCalled();
    mock.revision.version = 7;
    mock.commit.mockRejectedValue(new DomainError('CONFLICT'));
    expect(await save(kind)).toMatchObject({ ok: false, status: 409 });
    expect(mock.commit).toHaveBeenCalledOnce();
    expect(mock.commit.mock.calls[0]![2]).toBe(7);
  },
);
it.each(actions)(
  'does not confirm %s when the commit returns another revision or the response is lost',
  async (kind) => {
    mock.commit.mockResolvedValue(lineId);
    expect(await save(kind)).toMatchObject({ ok: false, status: 503 });
    expect(mock.revalidate).not.toHaveBeenCalled();
    mock.commit.mockRejectedValue(new Error('Receipt unavailable'));
    expect(await save(kind)).toMatchObject({ ok: false, status: 503 });
    expect(mock.commit).toHaveBeenCalledTimes(2);
  },
);
it.each(actions)(
  'requires the existing override permission for %s',
  async (kind) => {
    mock.permission.mockRejectedValue(new DomainError('FORBIDDEN'));
    expect(await save(kind)).toMatchObject({ ok: false, status: 403 });
    expect(mock.commit).not.toHaveBeenCalled();
  },
);
it('requires pricing access for a company package without restricting manual interior authoring', async () => {
  mock.allowed.mockReturnValue(false);
  expect(await applyIndustryQuotationPackage(packageInput())).toMatchObject({
    ok: false,
    status: 403,
  });
  expect(mock.packages).not.toHaveBeenCalled();
  expect(mock.commit).not.toHaveBeenCalled();
});
it.each([
  { status: 'inactive' },
  { industryKey: 'construction' },
  { industryKey: 'landscaping' },
  { currency: 'USD' },
  { id: lineId },
])(
  'rejects an inactive or unrelated package reference before pricing a line',
  async (change) => {
    mock.packages.mockResolvedValue([{ ...companyPackage(), ...change }]);
    expect(await applyIndustryQuotationPackage(packageInput())).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(mock.commit).not.toHaveBeenCalled();
  },
);
it.each([
  { pricingBasis: 'fixed', quantity: '2' },
  { pricingBasis: 'per_bhk', quantity: '1.5' },
  { pricingBasis: 'per_bhk', quantity: '21' },
  { pricingBasis: 'per_unit', quantity: '1001' },
])(
  'retains the authoritative package quantity rule for $pricingBasis',
  async ({ pricingBasis, quantity }) => {
    mock.packages.mockResolvedValue([{ ...companyPackage(), pricingBasis }]);
    expect(
      await applyIndustryQuotationPackage({ ...packageInput(), quantity }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(mock.commit).not.toHaveBeenCalled();
  },
);
it('keeps manual interior and custom construction in their supported project industries', async () => {
  expect(await saveCustomBrandQuote(id, 7, customInput())).toMatchObject({
    ok: false,
    status: 403,
  });
  mock.industry = 'construction';
  expect(await addInteriorStudioLine(entry())).toMatchObject({
    ok: false,
    status: 403,
  });
  expect(mock.commit).not.toHaveBeenCalled();
});
it('does not replace any line when the custom selection is incomplete or matches multiple saved aggregate lines', async () => {
  mock.industry = 'construction';
  mock.preview.mockResolvedValue({ ...currentPrice(), options: [] });
  expect(await saveCustomBrandQuote(id, 7, customInput())).toMatchObject({
    ok: false,
    status: 422,
  });
  mock.preview.mockResolvedValue(currentPrice());
  mock.existing = [{ id: lineId }, { id: optionId }];
  expect(await saveCustomBrandQuote(id, 7, customInput())).toMatchObject({
    ok: false,
    status: 422,
  });
  expect(mock.commit).not.toHaveBeenCalled();
});

it('does not substitute a different brand when a price reader returns a mismatched selection', async () => {
  mock.industry = 'construction';
  const price = currentPrice();
  mock.preview.mockResolvedValue({
    ...price,
    options: [{ ...price.options[0], id: lineId }],
  });
  expect(await saveCustomBrandQuote(id, 7, customInput())).toMatchObject({
    ok: false,
    status: 422,
  });
  expect(mock.commit).not.toHaveBeenCalled();
});
it.each(['line', 'package'] as const)(
  'distinguishes unavailable %s scope and a database failure from a stale draft',
  async (kind) => {
    mock.missingRevision = true;
    expect(await save(kind)).toMatchObject({ ok: false, status: 403 });
    mock.missingRevision = false;
    mock.revisionError = { code: '08006' };
    expect(await save(kind)).toMatchObject({ ok: false, status: 503 });
    expect(mock.commit).not.toHaveBeenCalled();
  },
);

const heightSpecification = (height: string) => ({
  title: 'Plinth and floor-to-floor heights',
  description:
    'Plinth up to 2 ft; floor-to-floor finished height ' + height + ' ft.',
});
const heightPackage = () => ({
  id: optionId,
  code: 'PREMIUM',
  name: 'Premium',
  description: 'Company construction package',
  ratePerSqft: '1000',
  status: 'active',
  specSections: [heightSpecification('14')],
});
const heightInput = () => ({
  rows: [
    {
      kind: 'floor',
      name: 'Ground Floor',
      lengthFeet: '20',
      widthFeet: '30',
      heightFeet: '',
      ratePerSqft: '1000',
    },
    {
      kind: 'floor',
      name: 'First Floor',
      lengthFeet: '20',
      widthFeet: '30',
      heightFeet: '12',
      ratePerSqft: '1000',
    },
  ],
  materialIds: [],
  packageId: optionId,
  sections: [heightSpecification('10')],
});
const storedHeightQuote = (
  height: string | undefined,
  sections = [heightSpecification('10')],
) =>
  encodeSftEstimate(
    calculateSftEstimate(
      {
        ...heightInput(),
        sections,
        ...(height !== undefined ? { packageFloorHeightFeet: height } : {}),
      },
      [],
      {
        id: optionId,
        code: 'PREMIUM',
        name: 'Premium',
        description: 'Company construction package',
        ratePerSqft: '1000',
      },
    ),
  );

it.each([
  { label: 'explicit clear', height: '', expected: '' },
  { label: 'numeric snapshot', height: '10', expected: '10' },
  { label: 'legacy written snapshot', height: undefined, expected: '10' },
])(
  'keeps the saved $label when a live package changes and an older client omits the field',
  async ({ height, expected }) => {
    mock.industry = 'construction';
    mock.constructionPackages.mockResolvedValue([heightPackage()]);
    mock.existing = [
      { id: lineId, description: storedHeightQuote(height) },
    ];
    const result = await saveFloorwiseSftEstimate(id, 7, {
      ...heightInput(),
      sections: [],
    });
    expect(result.id).toBe(id);
    expect(mock.commit).toHaveBeenCalledOnce();
    const [, , , payload] = mock.commit.mock.calls[0]!;
    const saved = parseSftEstimate(payload.description)!;
    expect(saved.packageFloorHeightFeet).toBe(expected);
    expect(saved.rows.map((row) => row.heightFeet)).toEqual([
      expected,
      '12',
    ]);
    expect(saved.total).toBe('1200000.00');
    expect(mock.permission).toHaveBeenCalledWith(
      org,
      'quotation.override_rate',
      { moduleKey: 'quotation' },
    );
    for (const query of mock.queries)
      expect(query.filters).toContainEqual(['organization_id', org]);
  },
);

it('preserves ambiguity as an explicit unset snapshot without adopting a later live height', async () => {
  mock.industry = 'construction';
  mock.constructionPackages.mockResolvedValue([heightPackage()]);
  mock.existing = [
    {
      id: lineId,
      description: storedHeightQuote(undefined, [
        heightSpecification('10'),
        heightSpecification('11'),
      ]),
    },
  ];
  const result = await saveFloorwiseSftEstimate(id, 7, {
    ...heightInput(),
    sections: [],
  });
  expect(result.id).toBe(id);
  const saved = parseSftEstimate(mock.commit.mock.calls[0]![3].description)!;
  expect(saved.packageFloorHeightFeet).toBe('');
  expect(saved.rows.map((row) => row.heightFeet)).toEqual(['', '12']);
});

it('honors an explicit submitted clear without changing a user-entered row height', async () => {
  mock.industry = 'construction';
  mock.constructionPackages.mockResolvedValue([heightPackage()]);
  mock.existing = [
    { id: lineId, description: storedHeightQuote('10') },
  ];
  const result = await saveFloorwiseSftEstimate(id, 7, {
    ...heightInput(),
    packageFloorHeightFeet: '',
  });
  expect(result.id).toBe(id);
  const saved = parseSftEstimate(mock.commit.mock.calls[0]![3].description)!;
  expect(saved.packageFloorHeightFeet).toBe('');
  expect(saved.rows.map((row) => row.heightFeet)).toEqual(['', '12']);
});

it('resolves a deliberately changed exact package without carrying the old package clear', async () => {
  mock.industry = 'construction';
  const changed = {
    ...heightPackage(),
    id: industryId,
    code: 'CHANGED',
    name: 'Changed package',
  };
  mock.constructionPackages.mockResolvedValue([heightPackage(), changed]);
  mock.existing = [
    { id: lineId, description: storedHeightQuote('') },
  ];
  const result = await saveFloorwiseSftEstimate(id, 7, {
    ...heightInput(),
    packageId: changed.id,
    sections: [],
  });
  expect(result.id).toBe(id);
  const saved = parseSftEstimate(mock.commit.mock.calls[0]![3].description)!;
  expect(saved.package?.id).toBe(changed.id);
  expect(saved.packageFloorHeightFeet).toBe('14');
  expect(saved.rows.map((row) => row.heightFeet)).toEqual(['14', '12']);
});

it('rejects an invalid submitted package height before committing a quotation', async () => {
  mock.industry = 'construction';
  const result = await saveFloorwiseSftEstimate(id, 7, {
    ...heightInput(),
    packageFloorHeightFeet: '0',
  });
  expect(result.code).toBe('VALIDATION_FAILED');
  expect(mock.commit).not.toHaveBeenCalled();
});
