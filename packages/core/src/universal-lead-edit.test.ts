import { describe, expect, it } from 'vitest';
import {
  parseUniversalLeadEditBody,
  sameUniversalLeadEditOriginal,
  universalLeadEditBodySchema,
  universalLeadEditConfirmedSchema,
  universalLeadEditFieldsSchema,
  universalLeadEditRequestSchema,
  universalLeadEditResponseSchema,
} from './universal-lead-edit';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const leadId = '33333333-3333-4333-8333-333333333333';
const submissionId = '44444444-4444-4444-8444-444444444444';
const body = {
  leadId,
  baseVersion: 8,
  fields: {
    name: '  Retained name  ',
    phone: '+91 90000 00000',
    location: '  Bengaluru  ',
    notes: 'First\n保留\n  Last  ',
  },
};
const original = {
  scope: { userId, organizationId },
  id: submissionId,
  operation: 'lead_edit' as const,
  body: JSON.stringify(body, null, 2),
};
const confirmed = {
  version: 1,
  outcome: 'confirmed',
  original,
  receipt: {
    operation: 'lead_edit',
    submissionId,
    leadId,
    baseVersion: 8,
    committedVersion: 9,
  },
};

describe('fixed retained lead edit contract', () => {
  it('preserves raw field strings, JSON whitespace and original order', () => {
    expect(parseUniversalLeadEditBody(original.body)).toEqual(body);
    const parsed = universalLeadEditRequestSchema.parse({
      version: 1,
      original,
    });
    expect(parsed.original.body).toBe(original.body);
    expect(universalLeadEditConfirmedSchema.parse(confirmed)).toEqual(
      confirmed,
    );
    expect(body.fields.name).toBe('  Retained name  ');
  });

  it('treats lexical serialization and each scope/command identity as distinct', () => {
    expect(sameUniversalLeadEditOriginal(original, { ...original })).toBe(true);
    for (const changed of [
      { ...original, body: JSON.stringify(body) },
      {
        ...original,
        body: JSON.stringify({ fields: body.fields, baseVersion: 8, leadId }),
      },
      { ...original, id: leadId },
      { ...original, scope: { userId: leadId, organizationId } },
      { ...original, scope: { userId, organizationId: leadId } },
    ])
      expect(sameUniversalLeadEditOriginal(original, changed)).toBe(false);
  });

  it.each([
    0,
    -1,
    0.5,
    1.5,
    2147483647,
    Number.MAX_SAFE_INTEGER,
    NaN,
    Infinity,
  ])('rejects unsupported base version %s', (baseVersion) => {
    expect(
      universalLeadEditBodySchema.safeParse({ ...body, baseVersion }).success,
    ).toBe(false);
  });

  it.each([
    { ...body.fields, name: '' },
    { ...body.fields, name: '   ' },
    { ...body.fields, name: 'x'.repeat(121) },
    { ...body.fields, phone: '12' },
    { ...body.fields, phone: '1'.repeat(33) },
    { ...body.fields, location: 'x'.repeat(201) },
    { ...body.fields, notes: 'x'.repeat(2001) },
    { ...body.fields, notes: '\u0000' },
    { ...body.fields, notes: '\ud800' },
    { ...body.fields, notes: '\udc00' },
    { ...body.fields, assigned_to: userId },
    { ...body.fields, phone: 12345 },
  ])('rejects malformed or expanded four-field input (%j)', (fields) => {
    expect(universalLeadEditFieldsSchema.safeParse(fields).success).toBe(false);
  });

  it('counts Unicode scalars like PostgreSQL without normalizing text', () => {
    expect(
      universalLeadEditFieldsSchema.safeParse({
        ...body.fields,
        notes: '🙂'.repeat(2000),
      }).success,
    ).toBe(true);
    expect(
      universalLeadEditFieldsSchema.safeParse({
        ...body.fields,
        notes: '🙂'.repeat(2001),
      }).success,
    ).toBe(false);
    expect(
      universalLeadEditFieldsSchema.parse({ ...body.fields, notes: 'e\u0301' })
        .notes,
    ).toBe('e\u0301');
  });

  it.each(['', 'null', '[]', '{', ' '.repeat(32769) + original.body])(
    'rejects invalid retained JSON input',
    (input) => {
      expect(() => parseUniversalLeadEditBody(input)).toThrow();
    },
  );

  it.each([
    { ...body, extra: true },
    { ...body, leadId: 'bad' },
    { ...body, fields: { ...body.fields, notes: undefined } },
    { ...body, baseVersion: '8' },
  ])('rejects a changed body shape (%j)', (input) => {
    expect(universalLeadEditBodySchema.safeParse(input).success).toBe(false);
  });

  it.each([
    { ...confirmed, original: { ...original, body: '{' } },
    { ...confirmed, receipt: { ...confirmed.receipt, submissionId: leadId } },
    { ...confirmed, receipt: { ...confirmed.receipt, leadId: userId } },
    { ...confirmed, receipt: { ...confirmed.receipt, baseVersion: 7 } },
    { ...confirmed, receipt: { ...confirmed.receipt, committedVersion: 10 } },
    { ...confirmed, receipt: { ...confirmed.receipt, stateEqual: true } },
    { ...confirmed, original: { ...original, operation: 'lead_create' } },
  ])('rejects a confirmation that does not bind the original (%j)', (input) => {
    expect(universalLeadEditConfirmedSchema.safeParse(input).success).toBe(
      false,
    );
  });

  it('permits only an explicit null receipt for unknown; it grants no replay outcome', () => {
    const unknown = { version: 1, outcome: 'unknown', original, receipt: null };
    expect(universalLeadEditResponseSchema.parse(unknown)).toEqual(unknown);
    expect(
      universalLeadEditResponseSchema.safeParse({
        ...unknown,
        outcome: 'retry',
      }).success,
    ).toBe(false);
    expect(
      universalLeadEditResponseSchema.safeParse({
        ...unknown,
        receipt: confirmed.receipt,
      }).success,
    ).toBe(false);
  });
});
