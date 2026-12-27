import { describe, expect, it, vi } from 'vitest';
import {
  openCompanySettingsSession,
  readCompanySettingsHistory,
} from './company-settings-session';
import { decodeCompanySettingsView } from './company-settings-native';
import {
  canEditCompanySettings,
  companySettingsIndex,
  selectCompanySettings,
} from './company-settings-model';
import { companySettingsCommandSchema } from './company-settings-schema';
import {
  settingsContext,
  settingsForms,
  settingsOrg,
  settingsOtherOrg,
  settingsSubmission,
  settingsTarget,
  settingsCommand,
} from './company-settings.test-fixtures';
import type {
  CompanySettingsBrandingForm,
  CompanySettingsForm,
  CompanySettingsView,
} from './company-settings-types';

vi.mock('../phone-editor', () => ({
  openCompanySettingsChannel: () => {
    throw Error('Dedicated settings storage is unavailable');
  },
  openCompanySettingsAttachmentChannel: () => {
    throw Error('Dedicated settings images are unavailable');
  },
}));
function nativeView(): CompanySettingsView {
  return {
    supported: true,
    organizationId: settingsOrg,
    key: 'branding',
    token: 'a'.repeat(64),
    target: settingsTarget('branding'),
    currentTarget: settingsTarget('branding'),
    values: structuredClone(settingsForms.branding),
    currentValues: structuredClone(settingsForms.branding),
    currentValuesHash: 'b'.repeat(64),
    attachments: {},
    status: 'draft',
    conflict: false,
    message: '',
    canSave: true,
    canSubmit: true,
    canStartCurrent: false,
    canStartFresh: false,
    submissionId: null,
    receipt: null,
  };
}
function native(initial = nativeView()) {
  const view = structuredClone(initial);
  let ticket = 1;
  let lost: string | null = null;
  const exchange = vi.fn(async (request: Record<string, unknown>) => {
    expect(request.organizationId).toBe(settingsOrg);
    expect(request.key).toBe('branding');
    if (
      ['save', 'submit', 'start', 'startFresh', 'checkReceipt'].includes(
        String(request.action),
      )
    ) {
      expect(request.token).toBe(view.token);
      view.token = String(++ticket).padStart(64, '0');
    }
    if (request.action === 'save') {
      view.values = structuredClone(request.values) as CompanySettingsForm;
      view.canSubmit = companySettingsCommandSchema.safeParse({
        ...settingsCommand('branding'),
        values: view.values,
      }).success;
    } else if (request.action === 'submit') {
      Object.assign(view, {
        status: 'pending',
        submissionId: request.submission,
        canSave: false,
        canSubmit: false,
      });
    } else if (request.action === 'start' || request.action === 'startFresh') {
      Object.assign(view, {
        target: view.currentTarget,
        values: structuredClone(request.values),
        status: 'draft',
        conflict: false,
        canSave: true,
        canSubmit: true,
        canStartCurrent: false,
        canStartFresh: false,
        submissionId: null,
        receipt: null,
        attachments: {},
      });
    }
    if (lost === request.action) {
      lost = null;
      throw Error('Original native reply was lost');
    }
    return {
      ...structuredClone(view),
      ...(request.action === 'checkReceipt' ? { receiptRequested: true } : {}),
    };
  });
  return {
    view,
    exchange,
    lose: (action: string) => {
      lost = action;
    },
  };
}
describe('retained settings session', () => {
  it('keeps unfinished text verbatim without turning local save into submission', async () => {
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    const raw = {
      ...settingsForms.branding,
      validityDays: '1e',
      defaultTerms: '  unfinished\n',
    };
    await session.save(raw);
    expect(session.view.values).toEqual(raw);
    expect(session.view.canSubmit).toBe(false);
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'save']);
    await expect(session.submit()).rejects.toThrow('Save complete');
    expect(channel.exchange).toHaveBeenCalledTimes(2);
  });
  it('pins each queued raw edit even when caller changes its object while waiting', async () => {
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    const first = { ...settingsForms.branding, defaultTerms: 'A' },
      second = { ...settingsForms.branding, defaultTerms: 'B' };
    const a = session.save(first),
      b = session.save(second),
      c = session.save(first);
    first.defaultTerms = 'caller changed';
    second.defaultTerms = 'caller changed';
    await Promise.all([a, b, c]);
    expect(
      channel.exchange.mock.calls
        .slice(1)
        .map(
          ([request]) =>
            (request.values as CompanySettingsBrandingForm).defaultTerms,
        ),
    ).toEqual(['A', 'B', 'A']);
    expect(
      (session.view.values as CompanySettingsBrandingForm).defaultTerms,
    ).toBe('A');
  });
  it('holds after lost raw-save acknowledgment and restores the retained original on explicit reopen', async () => {
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    channel.lose('save');
    const raw = { ...settingsForms.branding, prefix: '  QX  ' };
    await expect(session.save(raw)).rejects.toThrow('reply was lost');
    await expect(session.save({ ...raw, prefix: 'other' })).rejects.toThrow(
      'await review',
    );
    expect(channel.exchange).toHaveBeenCalledTimes(2);
    expect(
      (await openCompanySettingsSession(settingsOrg, 'branding', channel)).view
        .values,
    ).toEqual(raw);
  });
  it('never assigns a second submission after a lost queue acknowledgment', async () => {
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    channel.lose('submit');
    await expect(session.submit()).rejects.toThrow('reply was lost');
    const original = channel.view.submissionId;
    expect(original).toMatch(/^[0-9a-f-]{36}$/);
    await expect(session.submit()).rejects.toThrow('await review');
    const reopened = await openCompanySettingsSession(
      settingsOrg,
      'branding',
      channel,
    );
    expect(reopened.view.status).toBe('pending');
    expect(reopened.view.submissionId).toBe(original);
    await expect(
      reopened.save({ ...settingsForms.branding, prefix: 'changed' }),
    ).rejects.toThrow('await review');
    expect(
      channel.exchange.mock.calls.filter(
        ([request]) => request.action === 'submit',
      ),
    ).toHaveLength(1);
  });
  it('rejects a substituted native company or altered original source', async () => {
    const changed = nativeView();
    changed.organizationId = settingsOtherOrg;
    await expect(
      openCompanySettingsSession(settingsOrg, 'branding', {
        exchange: async () => changed,
      }),
    ).rejects.toThrow('could not be confirmed');
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    const original = channel.exchange.getMockImplementation()!;
    channel.exchange.mockImplementation(async (request) => {
      const reply = await original(request);
      reply.target = { ...reply.target, version: 99 };
      return reply;
    });
    await expect(
      session.save({ ...settingsForms.branding, prefix: 'Z' }),
    ).rejects.toThrow('could not be confirmed');
  });
  it('binds an indexed source hash without requiring every image-bearing settings body', () => {
    const context = settingsContext();
    const metadata = context.sources.map((source) => ({
      target: source.target,
      submit: source.submit,
      blockers: source.blockers,
      valuesHash: 'b'.repeat(64),
    }));
    const index = companySettingsIndex({
      organizationId: settingsOrg,
      access: {
        schemaVersion: 1,
        complete: true,
        submit: true,
        readSections: context.read_sections,
      },
      sources: [],
      sourceIndex: metadata,
      templates: context.templates,
      reason: null,
    });
    const selected = selectCompanySettings(index, settingsOrg, 'branding');
    expect(selected?.values).toBeNull();
    expect(selected?.valuesHash).toBe('b'.repeat(64));
    const decoded = decodeCompanySettingsView(nativeView(), {
      organizationId: settingsOrg,
      key: 'branding',
    });
    expect(canEditCompanySettings(decoded, selected)).toBe(true);
    expect(
      canEditCompanySettings(
        { ...decoded, currentValuesHash: 'c'.repeat(64) },
        selected,
      ),
    ).toBe(false);
    expect(
      canEditCompanySettings({ ...decoded, currentValuesHash: null }, selected),
    ).toBe(false);
  });
  it('keeps full-body legacy responses readable without inventing an index hash', () => {
    const legacy: Partial<CompanySettingsView> = nativeView();
    delete legacy.currentValuesHash;
    expect(
      decodeCompanySettingsView(legacy, {
        organizationId: settingsOrg,
        key: 'branding',
      }).currentValuesHash,
    ).toBeNull();
  });
  it('preserves unconfirmed original settings after their source disappears and requests only a receipt read', async () => {
    const view = nativeView();
    Object.assign(view, {
      status: 'review',
      currentTarget: null,
      currentValues: null,
      currentValuesHash: null,
      canSave: false,
      canSubmit: false,
      conflict: true,
      submissionId: settingsSubmission,
    });
    const channel = native(view),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    await session.checkReceipt();
    expect(session.view.values).toEqual(settingsForms.branding);
    expect(
      channel.exchange.mock.calls.map(([request]) => request.action),
    ).toEqual(['read', 'checkReceipt']);
    await expect(session.startFresh()).rejects.toThrow(
      'Review the current settings',
    );
  });
  it('requires an acknowledged current source before archiving a raw copy for a fresh draft', async () => {
    const view = nativeView();
    view.currentTarget!.version++;
    view.currentValues = { ...settingsForms.branding, prefix: 'NEW' };
    Object.assign(view, {
      conflict: true,
      canSave: false,
      canSubmit: false,
      canStartFresh: true,
    });
    const channel = native(view),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    await session.startFresh();
    expect((session.view.values as CompanySettingsBrandingForm).prefix).toBe(
      'NEW',
    );
    expect(channel.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'startFresh',
      target: view.currentTarget,
      values: view.currentValues,
    });
    expect(channel.exchange.mock.calls[1]![0].restart).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });
  it('retains attachment originals and refuses changing image fields through ordinary text save', async () => {
    const channel = native(),
      session = await openCompanySettingsSession(
        settingsOrg,
        'branding',
        channel,
      );
    await expect(
      session.save({
        ...settingsForms.branding,
        logoDataUri: 'data:image/png;base64,YQ==',
      }),
    ).rejects.toThrow('retained original image controls');
    expect(channel.exchange).toHaveBeenCalledOnce();
  });
  it('keeps original history scoped to the requested source with exact unfinished text', async () => {
    const raw = { ...settingsForms.branding, validityDays: ' 2e ' };
    const page = {
      supported: true,
      organizationId: settingsOrg,
      key: 'branding',
      history: {
        items: [
          {
            id: 'a'.repeat(64),
            status: 'draft',
            target: settingsTarget('branding'),
            values: raw,
            attachments: {},
          },
        ],
        next: null,
      },
    };
    expect(
      (
        await readCompanySettingsHistory(settingsOrg, 'branding', '', {
          exchange: async () => page,
        })
      ).items[0]?.values,
    ).toEqual(raw);
    page.organizationId = settingsOtherOrg;
    await expect(
      readCompanySettingsHistory(settingsOrg, 'branding', '', {
        exchange: async () => page,
      }),
    ).rejects.toThrow('could not be confirmed');
  });
});

it('reopens historical astral Settings values exactly while refusing a new raw save beyond the native unit budget', async () => {
  const view = nativeView();
  const values = { ...settingsForms.branding, defaultTerms: '😀'.repeat(9000) };
  view.values = values;
  view.currentValues = structuredClone(values);
  view.canSubmit = false;
  const channel = native(view);
  const session = await openCompanySettingsSession(
    settingsOrg,
    'branding',
    channel,
  );
  expect(session.view.values).toEqual(values);
  await expect(session.save(values)).rejects.toThrow('phone text limit');
  expect(
    channel.exchange.mock.calls.map(([request]) => request.action),
  ).toEqual(['read']);
  expect(session.view.values).toEqual(values);
});
it('decodes an exact completed historical Settings original without reclassifying it as a new preparation', () => {
  const view = nativeView();
  const values = { ...settingsForms.branding, defaultTerms: '😀'.repeat(9000) };
  view.values = values;
  view.currentValues = structuredClone(values);
  view.status = 'done';
  view.canSave = false;
  view.canSubmit = false;
  view.submissionId = settingsSubmission;
  view.receipt = {
    ...settingsCommand('branding'),
    values,
    ok: true,
    submissionId: settingsSubmission,
    result: {
      saved: true,
      recordId: view.target.recordId,
      version: view.target.version + 1,
    },
  };
  expect(
    decodeCompanySettingsView(view, {
      organizationId: settingsOrg,
      key: 'branding',
    }),
  ).toEqual(view);
});
