import { describe, it, expect } from 'vitest';
import { companySettingsFormSchemas } from './settings/company-settings-schema';
import {
  decodeProtectedOriginalHistory,
  decodeProtectedOriginalPage,
  decodeProtectedOriginalView,
  protectedOriginalCurrentLink,
  sameProtectedOriginal,
} from './protected-original-model';
import {
  archive,
  attachment,
  fixtureKinds,
  historyReply,
  listReply,
  originalDone,
  originalReview,
  originalView,
} from './protected-original.test-fixtures';

describe('protected original identity and immutable evidence', () => {
  it.each(fixtureKinds)(
    'keeps exact %s preparation without importing current authority',
    (kind) => {
      const view = originalView(kind);
      if (view.values && 'amount' in view.values) view.values.amount = ' 1e ';
      if (view.values && 'received_quantity' in view.values)
        view.values.received_quantity = '00.';
      if (view.values && 'bankAccount' in view.values)
        view.values.bankAccount = ' 00017\n';
      expect(decodeProtectedOriginalView(view, view.ref)).toEqual(view);
    },
  );
  it.each(fixtureKinds)(
    'accepts only the exact original %s receipt without a current date policy',
    (kind) => {
      const value = originalDone(kind);
      expect(decodeProtectedOriginalView(value, value.ref)).toEqual(value);
      const wrong = structuredClone(value);
      wrong.submissionId = '99999999-9999-4999-8999-999999999999';
      expect(() => decodeProtectedOriginalView(wrong, value.ref)).toThrow();
    },
  );
  it.each(['canSave', 'canSubmit', 'canCancel'] as const)(
    'rejects elevated %s controls',
    (field) => {
      const value = originalView();
      expect(() =>
        decodeProtectedOriginalView({ ...value, [field]: true }, value.ref),
      ).toThrow();
    },
  );
  it('rejects foreign provenance, source keys and receipt values', () => {
    const value = originalDone();
    for (const changed of [
      { ...value, ref: { ...value.ref, sourceMenu: 'f'.repeat(64) } },
      {
        ...value,
        ref: {
          ...value.ref,
          organizationId: '99999999-9999-4999-8999-999999999999',
        },
      },
      { ...value, target: { ...value.target, key: 'billing' } },
      {
        ...value,
        values: { ...value.values, tradeName: 'Different original' },
      },
      {
        ...value,
        receipt: {
          ...value.receipt,
          organizationId: '99999999-9999-4999-8999-999999999999',
        },
      },
      { ...value, currentTarget: value.target },
      { ...value, url: 'https://other.test' },
    ])
      expect(() => decodeProtectedOriginalView(changed, value.ref)).toThrow();
  });
  it('rejects family and record substitution even when the replacement independently parses', () => {
    const material = originalView('material'),
      cash = originalView('cash'),
      permission = originalView('permission');
    expect(() =>
      decodeProtectedOriginalView(
        { ...material, target: cash.target, values: cash.values },
        material.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...cash,
          target: {
            ...cash.target,
            materialId: '99999999-9999-4999-8999-999999999999',
          },
        },
        cash.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        {
          ...permission,
          ref: {
            ...permission.ref,
            recordId: '99999999-9999-4999-8999-999999999999',
          },
        },
        permission.ref,
      ),
    ).toThrow();
  });
  it('validates incomplete image manifests without claiming bytes or previews are available', () => {
    const value = originalView('branding');
    expect(decodeProtectedOriginalView(value, value.ref).attachments).toEqual({
      logoDataUri: attachment(),
    });
    for (const files of [
      { logoDataUri: { ...attachment(), bytes: 129 } },
      { logoDataUri: { ...attachment(), complete: true } },
      { logoDataUri: { ...attachment(), preparedHash: 'f'.repeat(64) } },
      { logoDataUri: { ...attachment(), mime: 'text/html' } },
      { logoDataUri: attachment(), coverImageDataUri: attachment() },
      { unknownImage: attachment() },
    ])
      expect(() =>
        decodeProtectedOriginalView(
          { ...value, attachments: files },
          value.ref,
        ),
      ).toThrow();
    const company = originalView(),
      cash = originalView('cash');
    expect(() =>
      decodeProtectedOriginalView(
        { ...company, attachments: value.attachments },
        company.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView({ ...cash, attachments: {} }, cash.ref),
    ).toThrow();
  });
  it('allows receipt checks only for attempted sending/review originals', () => {
    for (const status of ['draft', 'pending', 'done'] as const) {
      const value = status === 'draft' ? originalView() : originalDone();
      expect(() =>
        decodeProtectedOriginalView(
          {
            ...value,
            status,
            canCheckReceipt: true,
            ...(status === 'pending' ? { receipt: null } : {}),
          },
          value.ref,
        ),
      ).toThrow();
    }
    const review = originalReview();
    expect(
      decodeProtectedOriginalView(review, review.ref).canCheckReceipt,
    ).toBe(true);
    expect(
      decodeProtectedOriginalView(
        { ...review, canCheckReceipt: false },
        review.ref,
      ).canCheckReceipt,
    ).toBe(false);
    expect(() =>
      decodeProtectedOriginalView(
        { ...review, receiptRequested: true },
        review.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(review, review.ref, true),
    ).toThrow();
    expect(
      decodeProtectedOriginalView(
        { ...review, receiptRequested: true },
        review.ref,
        true,
      ).receiptRequested,
    ).toBe(true);
  });
  it('represents archive-only sources explicitly without inventing an empty current draft', () => {
    const value = {
      ...originalView(),
      status: 'history',
      target: null,
      values: null,
    };
    expect(decodeProtectedOriginalView(value, value.ref).status).toBe(
      'history',
    );
    expect(() =>
      decodeProtectedOriginalView({ ...value, hasHistory: false }, value.ref),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...value, values: originalView().values },
        value.ref,
      ),
    ).toThrow();
    expect(() =>
      decodeProtectedOriginalView(
        { ...value, canCheckReceipt: true },
        value.ref,
      ),
    ).toThrow();
  });
  it('keeps archived receipts and provenance exact, including cancelled submissions', () => {
    const value = originalView('cash'),
      done = originalDone('cash'),
      item = archive(done);
    const reply = historyReply(value, [item]);
    expect(decodeProtectedOriginalHistory(reply, value.ref).items).toEqual([
      item,
    ]);
    const cancelled = { ...item, status: 'cancelled', receipt: null };
    expect(
      decodeProtectedOriginalHistory(
        { ...reply, history: { items: [cancelled], nextCursor: null } },
        value.ref,
      ).items[0]?.status,
    ).toBe('cancelled');
    for (const changed of [
      { ...reply, ref: { ...value.ref, sourceMenu: 'f'.repeat(64) } },
      { ...reply, history: { items: [item, item], nextCursor: null } },
      {
        ...reply,
        history: { items: [{ ...item, receipt: null }], nextCursor: null },
      },
      {
        ...reply,
        history: { items: [{ ...item, submissionId: null }], nextCursor: null },
      },
    ])
      expect(() =>
        decodeProtectedOriginalHistory(changed, value.ref),
      ).toThrow();
  });
  it('accepts opaque pagination but rejects duplicate identities and overlarge pages/cursors', () => {
    const reply = listReply(originalView(), 'inventory:current:4');
    expect(decodeProtectedOriginalPage(reply).nextCursor).toBe(
      'inventory:current:4',
    );
    for (const saved of [
      { ...reply.saved, items: [reply.saved.items[0], reply.saved.items[0]] },
      { ...reply.saved, nextCursor: 'x'.repeat(201) },
      { ...reply.saved, nextCursor: '' },
      { ...reply.saved, items: Array(5).fill(reply.saved.items[0]) },
    ])
      expect(() => decodeProtectedOriginalPage({ ...reply, saved })).toThrow();
  });
  it('permits an exact receipt outcome and rejects edits or status rollback in the same original', () => {
    const review = originalReview(),
      done = originalDone();
    expect(sameProtectedOriginal(review, done)).toBe(true);
    expect(sameProtectedOriginal(done, review)).toBe(false);
    expect(
      sameProtectedOriginal(review, {
        ...done,
        target: { ...done.target!, version: 99 },
      }),
    ).toBe(false);
    expect(
      sameProtectedOriginal(review, {
        ...done,
        values: {
          ...companySettingsFormSchemas.company.parse(done.values),
          tradeName: 'changed',
        },
      }),
    ).toBe(false);
  });
  it('builds current navigation solely from validated known identities', () => {
    expect(protectedOriginalCurrentLink(originalView().ref)).toBe(
      '/dashboard/settings?tab=company',
    );
    expect(
      protectedOriginalCurrentLink(originalView('permission').ref),
    ).toMatch(/^\/dashboard\/projects\/[a-f0-9-]+\/team$/);
    expect(protectedOriginalCurrentLink(originalView('cash').ref)).toMatch(
      /^\/dashboard\/projects\/[a-f0-9-]+\/procurement$/,
    );
    expect(() =>
      protectedOriginalCurrentLink({
        ...originalView('material').ref,
        projectId: '//evil.test',
      } as never),
    ).toThrow();
  });
});
