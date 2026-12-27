import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhoneRow } from '../phone-editor';
import { CompanySettingsPanel } from './company-settings-editor';
import { CompanySettingsFields } from './company-settings-fields';
import { CompanySettingsWorkspace } from './company-settings-workspace';
import {
  CompanySettingsLegacyWorkflows,
  retainedSettingsWorkflow,
} from './company-settings-legacy-workflows';
import { ConstructionPaymentDefaults } from './construction-payment-defaults';
import { CompanySettingsCancellationPanel } from './company-settings-cancellation-review';
import {
  CompanySettingsRetainedRow,
  CompanySettingsSavedChoices,
} from './company-settings-saved';
import {
  companySettingsIndex,
  selectCompanySettings,
} from './company-settings-model';
import {
  settingsContext,
  settingsForms,
  settingsOrg,
  settingsOtherOrg,
  settingsSubmission,
  settingsTarget,
} from './company-settings.test-fixtures';
const mock = vi.hoisted(() => ({
  open: vi.fn(),
  saved: vi.fn(),
  rows: vi.fn(),
  publish: vi.fn(),
}));
vi.mock('./payment-default-actions', () => ({
  saveConstructionPaymentDefaults: mock.publish,
}));
vi.mock('../phone-editor', async (original) => ({
  ...(await original<object>()),
  phoneRows: mock.rows,
}));
vi.mock('./company-settings-session', async (original) => ({
  ...(await original<object>()),
  openCompanySettingsSession: mock.open,
  openCompanySettingsSaved: mock.saved,
}));
beforeEach(() => vi.clearAllMocks());
function workspace(): ComponentProps<typeof CompanySettingsWorkspace> {
  const context = settingsContext();
  return {
    organizationId: settingsOrg,
    companySettingsAccess: {
      schemaVersion: 1,
      complete: true,
      submit: true,
      readSections: context.read_sections,
    },
    companySettingsSources: [],
    companySettingsSourceIndex: context.sources.map(
      ({ target, submit, blockers }) => ({
        target,
        submit,
        blockers,
        valuesHash: 'b'.repeat(64),
      }),
    ),
    companySettingsTemplates: context.templates,
    tab: 'branding',
  };
}
function panel(): ComponentProps<typeof CompanySettingsPanel> {
  const props = workspace();
  return {
    state: {
      view: {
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
      },
      form: structuredClone(settingsForms.branding),
      busy: false,
      pendingWrites: 0,
      failed: false,
      changed: false,
      message: '',
      copies: [],
      historyLoaded: false,
      next: null,
    },
    selection: selectCompanySettings(
      companySettingsIndex({
        organizationId: settingsOrg,
        access: props.companySettingsAccess,
        sources: props.companySettingsSources,
        sourceIndex: props.companySettingsSourceIndex,
        templates: props.companySettingsTemplates,
      }),
      settingsOrg,
      'branding',
    ),
    controls: {
      change: vi.fn(),
      submit: vi.fn(),
      review: vi.fn(),
      start: vi.fn(),
      checkReceipt: vi.fn(),
      history: vi.fn(),
      importImage: vi.fn(),
      prepareImage: vi.fn(),
      clearImage: vi.fn(),
    },
  };
}
const renderPanel = (props = panel()) =>
  renderToStaticMarkup(createElement(CompanySettingsPanel, props));
describe('Settings retained render routing', () => {
  it('opens only current tab sources from native metadata and makes no storage calls on render', () => {
    const html = renderToStaticMarkup(
      createElement(CompanySettingsWorkspace, workspace()),
    );
    expect(html).toContain('Current editable settings sources');
    expect(html).toContain('Settings branding');
    expect(html).toContain('Settings draft_branding');
    expect(html).not.toContain('Settings company');
    expect(html).not.toContain('Quotation prefix');
    expect(mock.open).not.toHaveBeenCalled();
    expect(mock.saved).not.toHaveBeenCalled();
  });
  it('holds source inventories belonging to another company', () => {
    const html = renderToStaticMarkup(
      createElement(CompanySettingsWorkspace, {
        ...workspace(),
        organizationId: settingsOtherOrg,
      }),
    );
    expect(html).toContain('Sync complete company settings');
    expect(html).not.toContain('Current editable settings sources');
  });
  it('shows exact incomplete numeric text with text controls', () => {
    const props = panel();
    props.state.form = {
      ...settingsForms.branding,
      validityDays: '1e',
      defaultTerms: '  unfinished\n',
    };
    props.state.view = {
      ...props.state.view!,
      values: props.state.form,
      canSubmit: false,
    };
    const html = renderPanel(props);
    expect(html).toContain('value="1e"');
    expect(html).toContain('  unfinished\n');
    expect(html).not.toContain('type="number"');
    expect(html).toMatch(/disabled=""[^>]*>Queue saved settings/);
  });
  it.each(['busy', 'pendingWrites', 'failed', 'changed'] as const)(
    'blocks queueing while %s is unresolved',
    (key) => {
      const props = panel();
      Object.assign(props.state, { [key]: key === 'pendingWrites' ? 1 : true });
      expect(renderPanel(props)).toMatch(
        /disabled=""[^>]*>Queue saved settings/,
      );
    },
  );
  it('displays retained bank and workflow strings without normalizing read-only history', () => {
    const company = renderToStaticMarkup(
      createElement(CompanySettingsFields, {
        target: settingsTarget('company'),
        values: settingsForms.company,
        readOnly: true,
      }),
    );
    expect(company).toContain('value="00123456"');
    expect(company).toContain('value="  Example Company  "');
    expect(company).toContain('<fieldset disabled=""');
    const workflow = renderToStaticMarkup(
      createElement(CompanySettingsFields, {
        target: settingsTarget('workflow'),
        values: settingsForms.workflow,
        readOnly: true,
      }),
    );
    expect(workflow).toContain('007');
    expect(workflow).toContain('001');
    expect(workflow).not.toContain('type="number"');
  });
  it('routes new commands to their section and keeps earlier generic settings discoverable', () => {
    const row: PhoneRow = {
      key: settingsSubmission,
      kind: 'record',
      label: 'Settings',
      state: 'pending',
      input: {
        operation: 'settings_save',
        organizationId: settingsOrg,
        target: settingsTarget('workflow'),
        values: settingsForms.workflow,
      },
    };
    const current = renderToStaticMarkup(
      createElement(CompanySettingsRetainedRow, { row }),
    );
    expect(current).toContain(
      '/dashboard/settings?tab=payments#company-payment-stages',
    );
    expect(current).toContain('original receipt');
    const old = renderToStaticMarkup(
      createElement(CompanySettingsRetainedRow, {
        row: { ...row, kind: 'workflow', input: {} },
      }),
    );
    expect(old).toContain('Earlier settings remain retained');
    expect(old).not.toContain('Queue');
    renderToStaticMarkup(createElement(CompanySettingsSavedChoices));
    expect(mock.saved).not.toHaveBeenCalled();
  });
  it('retains earlier workflow raw preparation for read-only discovery without submission', () => {
    const row: PhoneRow = {
      key: settingsSubmission,
      kind: 'workflow',
      label: 'Earlier construction',
      state: 'draft',
      input: {
        localPreparation: true,
        industry: 'construction',
        rows: [
          {
            id: 'original-stage',
            name: '  unfinished stage  ',
            repeatsPerFloor: false,
            days: 1.5,
            items: [],
          },
        ],
      },
    };
    const snapshot = structuredClone(row),
      retained = retainedSettingsWorkflow(row);
    expect(retained?.rows[0]?.name).toBe('  unfinished stage  ');
    expect(retained?.rows[0]?.days).toBe(1.5);
    expect(row).toEqual(snapshot);
    expect(retainedSettingsWorkflow({ ...row, state: 'pending' })).toBeNull();
    expect(
      retainedSettingsWorkflow({
        ...row,
        input: { ...row.input, industry: 'constructor' },
      }),
    ).toBeNull();
    const html = renderToStaticMarkup(
      createElement(ConstructionPaymentDefaults, {
        canEdit: false,
        initial: { construction: retained!.rows },
        industries: [{ key: 'construction', name: 'Construction' }],
      }),
    );
    expect(html).toContain('unfinished stage');
    expect(html).not.toContain('>Save changes');
    expect(
      renderToStaticMarkup(createElement(CompanySettingsLegacyWorkflows)),
    ).toContain('Find earlier workflow preparation');
    expect(mock.rows).not.toHaveBeenCalled();
    expect(mock.publish).not.toHaveBeenCalled();
  });
  it('requires native never-dispatched proof before offering cancellation', () => {
    const props: ComponentProps<typeof CompanySettingsCancellationPanel> = {
      review: {
        supported: true,
        organizationId: settingsOrg,
        sourceKey: 'branding',
        key: settingsSubmission,
        target: settingsTarget('branding'),
        values: settingsForms.branding,
        attachments: {},
        status: 'review',
        token: 'a'.repeat(64),
        canCancel: false,
        reason: 'The original may have been sent.',
      },
      busy: false,
      unconfirmed: false,
      cancel: vi.fn(),
    };
    const held = renderToStaticMarkup(
      createElement(CompanySettingsCancellationPanel, props),
    );
    expect(held).toContain('The original may have been sent.');
    expect(held).toContain('  Original terms  ');
    expect(held).not.toContain('Cancel unsent settings change');
    props.review = { ...props.review, canCancel: true, status: 'pending' };
    props.unconfirmed = true;
    expect(
      renderToStaticMarkup(
        createElement(CompanySettingsCancellationPanel, props),
      ),
    ).toContain('Retry same settings cancellation');
    expect(props.cancel).not.toHaveBeenCalled();
  });
});
