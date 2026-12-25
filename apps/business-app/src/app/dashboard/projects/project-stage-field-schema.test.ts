import { describe, it, expect } from 'vitest';
import {
  projectStageFieldCommandSchema,
  projectStageFieldPayload,
  projectStageFieldReceiptSchema,
  projectStageFieldSourceSchema,
  projectStageFieldTargetSchema,
  projectStageFieldJsonbSize,
  newProjectStageFieldForm,
} from './project-stage-field-schema';
import {
  form,
  target,
  photo,
  upload,
  projectId,
  receipt,
  source,
  other,
} from './project-stage-field.test-fixtures';
const command = (values = form(), original = target) => ({
  operation: 'stage_field',
  projectId,
  target: original,
  values,
});
describe('retained field action contract', () => {
  it('keeps every irrelevant raw field and performs only the selected canonical action', () => {
    const raw = form();
    expect(projectStageFieldCommandSchema.parse(command(raw)).values).toEqual(
      raw,
    );
    expect(projectStageFieldPayload(target, raw)).toEqual({
      note: 'Original work note',
    });
  });
  it.each(['pause', 'start', 'resume', 'reopen'] as const)(
    'does not validate unused measurements for %s',
    (action) =>
      expect(
        projectStageFieldCommandSchema.safeParse(
          command({ ...form(), action, photo: upload }),
        ).success,
      ).toBe(true),
  );
  it('preserves an unused upload choice but never adds it to the pause payload', () =>
    expect(
      projectStageFieldPayload(target, { ...form(), photo: upload }),
    ).toEqual({ note: 'Original work note' }));
  it('separates checklist activity and real work at the same index', () => {
    const activity = { ...target, kind: 'activity' as const };
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({ ...form(), action: 'done' }, activity),
      ).success,
    ).toBe(true);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({ ...form(), action: 'done' }),
      ).success,
    ).toBe(false);
    expect(
      projectStageFieldCommandSchema.safeParse(command(form(), activity))
        .success,
    ).toBe(false);
  });
  it('requires explicit check photo rather than silently reusing a previous result', () => {
    const check = {
      ...target,
      kind: 'check' as const,
      status: 'passed' as const,
      recordId: other,
      photo,
    };
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({ ...form(), action: 'done', photo: null }, check),
      ).success,
    ).toBe(false);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command(
          { ...form(), action: 'done', photo: { kind: 'existing', ...photo } },
          check,
        ),
      ).success,
    ).toBe(true);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({ ...form(), action: 'failed', photo: null }, check),
      ).success,
    ).toBe(true);
  });
  it('requires complete work evidence and permits only the bound existing fallback', () => {
    const complete = {
      ...newProjectStageFieldForm(),
      action: 'complete' as const,
    };
    expect(
      projectStageFieldCommandSchema.safeParse(command(complete)).success,
    ).toBe(false);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command(complete, { ...target, photo }),
      ).success,
    ).toBe(true);
  });
  it.each(['NUL\u0000', 'unpaired\ud800'])(
    'retains invalid raw text but refuses its PostgreSQL command (%s)',
    (note) => {
      expect(() =>
        projectStageFieldPayload(target, { ...form(), reason: note }),
      ).toThrow('retained text');
    },
  );
  it('matches ECMAScript trim including NBSP and BOM without rewriting raw receipt', () => {
    const raw = { ...form(), note: '\uFEFF\u00a0🙂\u00a0\uFEFF' };
    expect(projectStageFieldPayload(target, raw)).toEqual({ note: '🙂' });
    expect(projectStageFieldCommandSchema.parse(command(raw)).values.note).toBe(
      raw.note,
    );
  });
  it('uses code-point action bounds and the independent canonical 8 KB payload limit', () => {
    const exact = 'a'.repeat(1500) + '🙂'.repeat(500);
    expect(
      projectStageFieldPayload(target, { ...form(), note: exact }),
    ).toEqual({ note: exact });
    expect(() =>
      projectStageFieldPayload(target, { ...form(), note: exact + 'a' }),
    ).toThrow();
    const rows = Array.from({ length: 20 }, (_, i) => ({
      label: '界'.repeat(79) + i,
      value: '1234567.123',
      unit: 'mm',
    }));
    expect(() =>
      projectStageFieldPayload(target, {
        ...form(),
        action: 'measure',
        note: '界'.repeat(1900),
        measurements: rows,
      }),
    ).toThrow();
    expect(projectStageFieldJsonbSize({ x: '界', a: [1, 2] })).toBe(
      new TextEncoder().encode('{"x": "界", "a": [1, 2]}').length,
    );
  });
  it.each(['1e3', '1.1234', '10000000', '-', ' '])(
    'rejects incomplete measurement %s only for measure',
    (value) =>
      expect(
        projectStageFieldCommandSchema.safeParse(
          command({
            ...form(),
            action: 'measure',
            measurements: [{ label: 'Depth', value, unit: 'mm' }],
          }),
        ).success,
      ).toBe(false),
  );
  it('filters blank measurement rows but preserves their raw original', () => {
    const raw = {
      ...form(),
      action: 'measure' as const,
      measurements: [
        { label: ' invalid ', value: ' ', unit: 'invalid' },
        { label: ' Depth ', value: ' -1.230 ', unit: 'mm' },
      ],
    };
    expect(projectStageFieldPayload(target, raw)).toEqual({
      note: 'Original work note',
      measurements: [{ label: 'Depth', value: '-1.230', unit: 'mm' }],
    });
    expect(
      projectStageFieldCommandSchema.parse(command(raw)).values.measurements,
    ).toEqual(raw.measurements);
  });
  it('does not truncate crew or fabricate approved changes', () => {
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({
          ...form(),
          action: 'assign',
          userId: other,
          crew: 'x'.repeat(121),
        }),
      ).success,
    ).toBe(false);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command({
          ...form(),
          action: 'skip',
          reason: 'Approved scope removal',
          changeOrderId: '',
        }),
      ).success,
    ).toBe(false);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command(
          {
            ...form(),
            action: 'skip',
            reason: 'Approved scope removal',
            changeOrderId: '',
          },
          { ...target, index: 1000 },
        ),
      ).success,
    ).toBe(true);
  });
  it('supports final read versions but never writes at the overflow boundary', () => {
    expect(
      projectStageFieldTargetSchema.safeParse({
        ...target,
        version: 2147483647,
      }).success,
    ).toBe(true);
    expect(
      projectStageFieldCommandSchema.safeParse(
        command(form(), { ...target, version: 2147483601 }),
      ).success,
    ).toBe(false);
  });
  it('source grants require a blank action and exact permitted writer', () => {
    expect(projectStageFieldSourceSchema.safeParse(source()).success).toBe(
      true,
    );
    expect(
      projectStageFieldSourceSchema.safeParse({
        ...source(),
        actions: ['failed'],
      }).success,
    ).toBe(false);
    expect(
      projectStageFieldSourceSchema.safeParse({
        ...source(),
        currentValues: form(),
      }).success,
    ).toBe(false);
  });
  it('requires exact resulting status, index, writer and original evidence', () => {
    expect(projectStageFieldReceiptSchema.safeParse(receipt()).success).toBe(
      true,
    );
    for (const patch of [
      { status: 'completed' },
      { kind: 'activity' },
      { index: 1 },
      { resultIndex: 1 },
      { photoId: photo.mediaId },
      { recordId: other },
    ])
      expect(
        projectStageFieldReceiptSchema.safeParse({ ...receipt(), ...patch })
          .success,
      ).toBe(false);
  });
});

it('matches the canonical measurement label minimum and maximum in code points', () => {
  for (const label of ['😀😀', '😀'.repeat(80)]) {
    const raw = {
      ...form(),
      action: 'measure' as const,
      measurements: [{ label, value: '1', unit: 'mm' }],
    };
    expect(projectStageFieldPayload(target, raw)).toMatchObject({
      measurements: [{ label, value: '1', unit: 'mm' }],
    });
    expect(projectStageFieldCommandSchema.parse(command(raw)).values).toEqual(
      raw,
    );
  }
  for (const label of ['a', '😀', '😀'.repeat(80) + 'a'])
    expect(() =>
      projectStageFieldPayload(target, {
        ...form(),
        action: 'measure',
        measurements: [{ label, value: '1', unit: 'mm' }],
      }),
    ).toThrow();
});
