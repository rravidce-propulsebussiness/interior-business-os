import { describe, expect, it } from 'vitest';
import {
  parseUniversalLeadCreateBody,
  prepareUniversalLeadCreate,
  prepareRawUniversalLeadCreate,
  universalLeadCreateCatalogSchema,
  universalLeadCreateConfirmedSchema,
  universalLeadCreateRequestSchema,
} from './universal-lead-create';
import {
  decodeUniversalLeadCreateAdmission,
  sameUniversalLeadCreateAdmissionIdentity,
  universalLeadCreateExpected,
  universalLeadCreateOrigin,
} from './universal-lead-create-admission';
import {
  leadCreateAdmissionFixture,
  leadCreateAdmissionRequest,
  leadCreateBody,
  leadCreateCatalog,
  leadCreateIds as ids,
  leadCreateRaw,
  leadCreateScope,
} from './universal-lead-create.test-support';

const set = (value: unknown, path: string, next: unknown) => {
  const cloned = structuredClone(value) as Record<string, unknown>;
  const parts = path.split('.');
  let target = cloned;
  for (const part of parts.slice(0, -1))
    target = target[part] as Record<string, unknown>;
  target[parts.at(-1)!] = next;
  return cloned;
};
describe('distinct lead create contract', () => {
  it.each(['construction', 'interior'] as const)(
    'shares the existing %s mapper without mutating raw capture',
    (service) => {
      const raw = leadCreateRaw(service),
        copy = structuredClone(raw);
      const body = prepareUniversalLeadCreate(raw, leadCreateCatalog());
      expect(raw).toEqual(copy);
      expect(raw.name).toBe('  New customer  ');
      expect(body.name).toBe('New customer');
      expect(body.notes).toBe('Exact raw note\n保留🙂');
      expect(body).not.toHaveProperty('id');
      expect(body).not.toHaveProperty('version');
      expect(body).not.toHaveProperty('assigned_to');
      expect(body.branch_id).toBeNull();
      expect(parseUniversalLeadCreateBody(JSON.stringify(body))).toEqual(body);
    },
  );
  it('retains lexical original identity without rebuilding accepted canonical values', () => {
    const body = leadCreateBody();
    const lexical = JSON.stringify(body, null, 3).replace(
      'New customer',
      'New \\u0063ustomer',
    );
    const original = {
      scope: leadCreateScope,
      id: ids.submission,
      operation: 'lead_create',
      body: lexical,
    };
    const admission = leadCreateAdmissionFixture();
    const request = universalLeadCreateRequestSchema.parse({
      version: 1,
      original,
      origin: universalLeadCreateOrigin(admission),
      expected: universalLeadCreateExpected(admission),
    });
    expect(request.original.body).toBe(lexical);
    const result = universalLeadCreateConfirmedSchema.parse({
      version: 1,
      outcome: 'confirmed',
      original,
      origin: request.origin,
      receipt: {
        operation: 'lead_create',
        submissionId: ids.submission,
        draftId: ids.draft,
        leadId: ids.lead,
        leadNumber: 'LEAD-2026-000001',
        committedVersion: 1,
      },
    });
    expect(result.original.body).toBe(lexical);
  });
  it.each([
    ['id', ids.lead],
    ['version', 1],
    ['assigned_to', null],
    ['branch_id', ids.org],
    ['name', ' New customer'],
    ['notes', ' trailing '],
    ['company_name', 'unexpected'],
    ['priority', 'urgent'],
    ['service_type', 'other'],
    ['project_size', 'invented'],
    ['site_address.city', 'Other'],
    ['site_address.country_code', 'US'],
    ['requirements.plot_area_sq_yards', '0'],
    ['requirements.floors', 'invented'],
    ['requirements.service', 'interior'],
    ['requirements.built_up_area_sq_ft', ''],
  ])('rejects noncanonical create input at %s', (path, next) => {
    expect(() =>
      parseUniversalLeadCreateBody(
        JSON.stringify(set(leadCreateBody(), path, next)),
      ),
    ).toThrow();
  });
  it('rejects omitted defaults and invalid Unicode', () => {
    const body = leadCreateBody();
    delete (body as Partial<typeof body>).priority;
    expect(() => parseUniversalLeadCreateBody(JSON.stringify(body))).toThrow();
    expect(() =>
      parseUniversalLeadCreateBody(
        JSON.stringify({ ...leadCreateBody(), notes: '\u0000' }),
      ),
    ).toThrow();
    expect(() =>
      parseUniversalLeadCreateBody(
        JSON.stringify({ ...leadCreateBody(), notes: '\ud800' }),
      ),
    ).toThrow();
  });
  it.each(['root', 'address', 'requirements'] as const)(
    'rejects duplicate decoded object keys at %s',
    (location) => {
      const original = JSON.stringify(leadCreateBody());
      const duplicate =
        location === 'root'
          ? original.replace('"name":', '"n\\u0061me":"other","name":')
          : location === 'address'
            ? original.replace('"line1":', '"line1":"other","line1":')
            : original.replace(
                '"service":"construction"',
                '"service":"interior","service":"construction"',
              );
      expect(() => parseUniversalLeadCreateBody(duplicate)).toThrow(
        'Duplicate',
      );
    },
  );
  it('validates every applicable required definition beyond the legacy first page', () => {
    const catalog = leadCreateCatalog();
    catalog.requirementFields = Array.from({ length: 30 }, (_, index) => ({
      id: `${(index + 1).toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`,
      version: 1,
      name: `Question ${index}`,
      key: `question_${index}`,
      active: true as const,
      sortOrder: index,
      required: index === 29,
      industryId: null,
      service: null,
      fieldType: 'text' as const,
      options: [],
    }));
    expect(() => prepareUniversalLeadCreate(leadCreateRaw(), catalog)).toThrow(
      'required',
    );
    expect(
      prepareUniversalLeadCreate(
        {
          ...leadCreateRaw(),
          extraRequirements: { question_29: 'Exact answer' },
        },
        catalog,
      ).requirements.question_29,
    ).toBe('Exact answer');
  });
  it.each([
    ['complete', false],
    ['sources', []],
    ['stages', []],
    ['services', []],
    ['sources.0.key', 'propulse_marketplace'],
    ['services.0.industryKey', 'invented'],
    ['services.0.service', 'interior'],
    ['stages.0.outcome', 'won'],
  ])('refuses incomplete or widened catalog %s', (path, value) => {
    expect(
      universalLeadCreateCatalogSchema.safeParse(
        set(leadCreateCatalog(), path, value),
      ).success,
    ).toBe(false);
  });
  it('rejects source/industry drift and custom answers outside current configuration', () => {
    expect(() =>
      prepareUniversalLeadCreate(
        { ...leadCreateRaw(), sourceId: ids.lead },
        leadCreateCatalog(),
      ),
    ).toThrow();
    expect(() =>
      prepareUniversalLeadCreate(
        { ...leadCreateRaw(), extraRequirements: { invented: 'x' } },
        leadCreateCatalog(),
      ),
    ).toThrow();
  });
  it('converts custom number/boolean strings only at explicit enqueue and retains both service subforms', () => {
    const catalog = leadCreateCatalog();
    catalog.requirementFields = [
      {
        id: ids.field,
        version: 1,
        name: 'Width',
        key: 'width',
        active: true,
        sortOrder: 1,
        required: true,
        industryId: null,
        service: null,
        fieldType: 'number',
        options: [],
      },
      {
        id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        version: 1,
        name: 'Visited',
        key: 'visited',
        active: true,
        sortOrder: 2,
        required: true,
        industryId: null,
        service: null,
        fieldType: 'boolean',
        options: [],
      },
    ];
    const { extraRequirements, ...raw } = leadCreateRaw();
    expect(extraRequirements).toEqual({});
    const capture = {
      ...raw,
      interior: {
        propertyType: '',
        bhk: 'unfinished raw',
        scope: '',
        selectedWork: [],
        style: '  keep inactive service  ',
        budget: '',
        timeline: '',
      },
      customAnswers: {
        width: ' 001.50 ',
        visited: ' no ',
        old_hidden: ' keep raw ',
      },
    };
    const original = structuredClone(capture);
    const body = prepareRawUniversalLeadCreate(capture, catalog);
    expect(body.requirements.width).toBe(1.5);
    expect(body.requirements.visited).toBe(false);
    expect(body.requirements).not.toHaveProperty('old_hidden');
    expect(capture).toEqual(original);
    expect(() =>
      prepareRawUniversalLeadCreate(
        {
          ...capture,
          customAnswers: {
            ...capture.customAnswers,
            width: 'unfinished number',
          },
        },
        catalog,
      ),
    ).toThrow();
  });
});

describe('finite capture-specific create admission', () => {
  it.each(['command', 'receipt-recovery'] as const)(
    'binds exact %s scope and keeps parent read capability unchanged',
    (purpose) => {
      const fixture = leadCreateAdmissionFixture(purpose);
      expect(
        decodeUniversalLeadCreateAdmission(
          fixture,
          leadCreateAdmissionRequest(purpose),
        ),
      ).toEqual(fixture);
      expect(fixture.authority.readAuthority.capabilities[0].projection).toBe(
        'lead-root-v1',
      );
      if (purpose === 'receipt-recovery') {
        expect(fixture.catalog).toBeNull();
        expect(() => universalLeadCreateOrigin(fixture)).toThrow();
      }
    },
  );
  it.each([
    ['requestId', ids.lead],
    ['scope.userId', ids.lead],
    ['authority.scope.organizationId', ids.lead],
    ['authority.target.draftId', ids.lead],
    ['authority.target.branchId', ids.org],
    ['authority.target.assignedTo', ids.user],
    ['authority.capabilities.0.scope.kind', 'organization'],
    ['authority.capabilities.0.scope.id', ids.lead],
    [
      'authority.capabilities.0.actions',
      ['draft:read', 'draft:write', 'draft:recover', 'command:create'],
    ],
    ['authority.expiresAt', '2026-12-25T12:05:00.001Z'],
    ['authority.observedAt', '2026-12-25T11:59:59.999Z'],
    ['authority.createEnrollment.reviewedUntil', '2026-12-25T12:04:59.999Z'],
    ['authority.readAuthority.expiresAt', '2026-12-25T12:04:59.999Z'],
    [
      'authority.readAuthority.context.grants.1.scope',
      { kind: 'branch', branchId: ids.org },
    ],
    ['authority.readAuthority.context.grants.1.permission', 'lead.manage'],
    ['authority.readAuthority.context.entitlements', []],
    ['catalog.complete', false],
  ])('fails closed on %s', (path, next) => {
    expect(() =>
      decodeUniversalLeadCreateAdmission(
        set(leadCreateAdmissionFixture(), path, next),
        leadCreateAdmissionRequest(),
      ),
    ).toThrow();
  });
  it('identity ignores mere observation time but catches catalog and enrollment changes', () => {
    const before = leadCreateAdmissionFixture();
    const after = structuredClone(before);
    after.authority.observedAt = after.authority.readAuthority.observedAt =
      '2026-12-25T12:00:01.000Z';
    expect(sameUniversalLeadCreateAdmissionIdentity(before, after)).toBe(true);
    after.authority.catalogEpoch = 'f'.repeat(64);
    expect(sameUniversalLeadCreateAdmissionIdentity(before, after)).toBe(false);
  });
  it.each(['draft-directory', 'receipt-directory'] as const)(
    'keeps %s metadata discovery separate from target access and delivery',
    (purpose) => {
      const value = leadCreateAdmissionFixture(purpose),
        request = leadCreateAdmissionRequest(purpose);
      const decoded = decodeUniversalLeadCreateAdmission(value, request);
      expect(decoded.catalog).toBeNull();
      expect(decoded.authority).not.toHaveProperty('target');
      expect(request).not.toHaveProperty('draftId');
      expect(decoded.authority.capabilities[0].scope).toEqual({
        kind: 'organization',
      });
      expect(decoded.authority.capabilities[0].actions).toEqual([
        purpose === 'draft-directory' ? 'draft:discover' : 'receipt:discover',
      ]);
      expect(() => universalLeadCreateOrigin(decoded)).toThrow();
      expect(() => universalLeadCreateExpected(decoded)).toThrow();
      expect(() =>
        decodeUniversalLeadCreateAdmission(value, {
          ...request,
          draftId: ids.draft,
        } as typeof request),
      ).toThrow();
      expect(() =>
        decodeUniversalLeadCreateAdmission(
          set(value, 'authority.target', {
            draftId: ids.draft,
            branchId: null,
            assignedTo: null,
          }),
          request,
        ),
      ).toThrow();
      expect(() =>
        decodeUniversalLeadCreateAdmission(
          set(value, 'authority.capabilities.0.actions', ['draft:read']),
          request,
        ),
      ).toThrow();
    },
  );
  it('receipt directory needs no create grant but draft directory does', () => {
    const recovery = leadCreateAdmissionFixture('receipt-directory');
    expect(
      recovery.authority.readAuthority.context.grants.some(
        (grant) => grant.permission === 'lead.create',
      ),
    ).toBe(false);
    expect(
      decodeUniversalLeadCreateAdmission(
        recovery,
        leadCreateAdmissionRequest('receipt-directory'),
      ),
    ).toEqual(recovery);
    const draft = leadCreateAdmissionFixture('draft-directory');
    draft.authority.readAuthority.context.grants =
      recovery.authority.readAuthority.context.grants;
    expect(() =>
      decodeUniversalLeadCreateAdmission(
        draft,
        leadCreateAdmissionRequest('draft-directory'),
      ),
    ).toThrow();
  });
});
