import { describe, expect, it } from 'vitest';
import {
  companySettingsCommandSchema,
  companySettingsOriginalSchema,
  companySettingsRawFormSchema,
  companySettingsDatabaseReceiptSchema,
  companySettingsFormSchemas,
  companySettingsJsonbBytes,
  companySettingsSourceSchema,
  prepareCompanySettingsValues,
} from './company-settings-schema';
import { COMPANY_SETTINGS_SECTIONS } from './company-settings-types';
import {
  settingsCommand,
  settingsDatabaseReceipt,
  settingsForms,
  settingsOtherOrg,
  settingsSource,
} from './company-settings.test-fixtures';
describe('retained company settings protocol', () => {
  it.each(COMPANY_SETTINGS_SECTIONS)(
    'retains the exact original %s raw form',
    (section) => {
      const command = settingsCommand(section);
      expect(companySettingsCommandSchema.parse(command)).toEqual(command);
      expect(
        companySettingsDatabaseReceiptSchema.parse(
          settingsDatabaseReceipt(section),
        ),
      ).toEqual(settingsDatabaseReceipt(section));
      expect(companySettingsFormSchemas[section].parse(command.values)).toEqual(
        command.values,
      );
    },
  );
  it('normalizes only the separate company writer payload', () => {
    const original = structuredClone(settingsForms.company);
    expect(prepareCompanySettingsValues('company', original)).toMatchObject({
      tradeName: 'Example Company',
      pan: 'ABCDE1234F',
      bankIfsc: 'ABCD0123456',
      bankAccount: '00123456',
    });
    expect(original).toEqual(settingsForms.company);
  });
  it('keeps invalid drafts while submission refuses invalid bank details', () => {
    const values = {
      ...settingsForms.company,
      bankAccount: 'unfinished account',
    };
    expect(companySettingsFormSchemas.company.parse(values)).toEqual(values);
    expect(
      companySettingsCommandSchema.safeParse({
        ...settingsCommand('company'),
        values,
      }).success,
    ).toBe(false);
  });
  it.each(['http://example.test', 'javascript:alert(1)', 'https://'])(
    'rejects malformed website %s',
    (website) => {
      expect(() =>
        prepareCompanySettingsValues('company', {
          ...settingsForms.company,
          website,
        }),
      ).toThrow();
    },
  );
  it.each(['1.5', '1e2', '-1', '', '366'])(
    'retains but refuses invalid workflow days %s',
    (days) => {
      const values = structuredClone(settingsForms.workflow);
      values.rows[0]!.days = days;
      expect(
        companySettingsFormSchemas.workflow.safeParse(values).success,
      ).toBe(true);
      expect(() => prepareCompanySettingsValues('workflow', values)).toThrow();
    },
  );
  it('prepares ordered check/QC rows without changing raw leading zeros or text', () => {
    const values = structuredClone(settingsForms.workflow);
    expect(prepareCompanySettingsValues('workflow', values)).toMatchObject([
      {
        name: 'Site preparation',
        days: 7,
        items: [{ title: 'Alignment', days: 1 }, { kind: 'qc' }],
      },
    ]);
    expect(values).toEqual(settingsForms.workflow);
  });
  it('keeps early QC ordering and item identifier validation', () => {
    const values = structuredClone(settingsForms.workflow);
    values.rows[0]!.items.reverse();
    expect(() => prepareCompanySettingsValues('workflow', values)).toThrow();
    values.rows[0]!.items.reverse();
    values.rows[0]!.items[0]!.id = 'bad id';
    expect(() => prepareCompanySettingsValues('workflow', values)).toThrow();
  });
  it('retains inactive custom fields in preset mode', () => {
    const values = {
      ...settingsForms.invoice_template,
      blankRows: 'unfinished',
      accent: 'unfinished',
    };
    expect(prepareCompanySettingsValues('invoice_template', values)).toEqual({
      templateId: values.templateId,
      style: null,
    });
    expect(() =>
      prepareCompanySettingsValues('invoice_template', {
        ...values,
        mode: 'custom',
      }),
    ).toThrow();
  });
  it('requires explicit confirmation before applying saved branding to a draft', () => {
    expect(
      companySettingsFormSchemas.draft_branding.parse({ apply: false }),
    ).toEqual({ apply: false });
    expect(() =>
      prepareCompanySettingsValues('draft_branding', { apply: false }),
    ).toThrow();
  });
  it.each([
    'data:image/svg+xml;base64,AAAA',
    'https://example.test/logo.png',
    'data:image/jpeg;base64,',
  ])('rejects invalid branding input %s', (logoDataUri) => {
    expect(() =>
      prepareCompanySettingsValues('branding', {
        ...settingsForms.branding,
        logoDataUri,
      }),
    ).toThrow();
  });
  it('rejects NUL and unpaired surrogate text before PostgreSQL serialization', () => {
    for (const tradeName of ['abc\0def', '\ud800'])
      expect(() =>
        prepareCompanySettingsValues('company', {
          ...settingsForms.company,
          tradeName,
        }),
      ).toThrow();
  });
  it('counts canonical JSONB bytes including Unicode and nesting', () => {
    const value = { rows: [{ title: '🏗', values: ['a', 'b'] }], enabled: true };
    expect(companySettingsJsonbBytes(value)).toBe(
      new TextEncoder().encode(
        '{"rows": [{"title": "🏗", "values": ["a", "b"]}], "enabled": true}',
      ).length,
    );
  });
  it.each(COMPANY_SETTINGS_SECTIONS)(
    'rejects a substituted %s acknowledgment',
    (section) => {
      const receipt = settingsDatabaseReceipt(section);
      receipt.result.recordId = settingsOtherOrg;
      expect(
        companySettingsDatabaseReceiptSchema.safeParse(receipt).success,
      ).toBe(false);
    },
  );
  it.each([0, -1, 2147483647, 1.5])(
    'refuses unwritable source version %s',
    (version) => {
      const command = settingsCommand('company');
      command.target.version = version;
      expect(companySettingsCommandSchema.safeParse(command).success).toBe(
        false,
      );
    },
  );
  it('allows final source version for read-only history, never submission', () => {
    const source = settingsSource('company');
    source.target.version = 2147483647;
    source.submit = false;
    expect(companySettingsSourceSchema.safeParse(source).success).toBe(true);
    expect(
      companySettingsSourceSchema.safeParse({ ...source, submit: true })
        .success,
    ).toBe(false);
  });
  it('rejects cross-company targets and undeclared commands', () => {
    const command = settingsCommand('billing');
    command.target.recordId = settingsOtherOrg;
    expect(companySettingsCommandSchema.safeParse(command).success).toBe(false);
    expect(
      companySettingsCommandSchema.safeParse({
        ...settingsCommand('company'),
        reset: true,
      }).success,
    ).toBe(false);
  });
});

it('keeps historic code-point sources and receipts readable while new raw preparations use UTF-16 units', () => {
  const historical = {
    ...settingsForms.branding,
    defaultTerms: '😀'.repeat(9000),
  };
  const command = { ...settingsCommand('branding'), values: historical };
  const source = { ...settingsSource('branding'), values: historical };
  const receipt = {
    ...settingsDatabaseReceipt('branding'),
    values: historical,
  };
  expect(historical.defaultTerms.length).toBe(18000);
  expect(companySettingsOriginalSchema.parse(command)).toEqual(command);
  expect(companySettingsSourceSchema.parse(source)).toEqual(source);
  expect(companySettingsDatabaseReceiptSchema.parse(receipt)).toEqual(receipt);
  expect(companySettingsCommandSchema.safeParse(command).success).toBe(false);
  expect(companySettingsRawFormSchema.safeParse(historical).success).toBe(
    false,
  );
  expect(() => prepareCompanySettingsValues('branding', historical)).toThrow();
  expect(prepareCompanySettingsValues('branding', historical, true)).toEqual(
    historical,
  );
  const exact = { ...historical, defaultTerms: '😀'.repeat(8000) };
  expect(companySettingsRawFormSchema.parse(exact)).toEqual(exact);
  expect(
    companySettingsCommandSchema.parse({ ...command, values: exact }).values,
  ).toEqual(exact);
  expect(
    companySettingsRawFormSchema.safeParse({
      ...exact,
      defaultTerms: exact.defaultTerms + 'a',
    }).success,
  ).toBe(false);
});
it('keeps workflow name and guide semantics in code points after preserving exact raw strings', () => {
  const raw = structuredClone(settingsForms.workflow);
  raw.rows[0]!.name = '😀'.repeat(100);
  raw.rows[0]!.description = '😀'.repeat(300);
  raw.rows[0]!.items[0]!.title = '😀'.repeat(180);
  raw.rows[0]!.items[0]!.guideText = '😀'.repeat(1800);
  expect(prepareCompanySettingsValues('workflow', raw)).toMatchObject([
    {
      name: raw.rows[0]!.name,
      description: raw.rows[0]!.description,
      items: [
        {
          title: raw.rows[0]!.items[0]!.title,
          guideText: raw.rows[0]!.items[0]!.guideText,
        },
        {},
      ],
    },
  ]);
  const over = structuredClone(raw);
  over.rows[0]!.name += 'a';
  expect(() => prepareCompanySettingsValues('workflow', over)).toThrow();
  expect(raw.rows[0]!.name).toBe('😀'.repeat(100));
});

it('keeps an already attempted workflow original below a corrected minimum readable without permitting a new command', () => {
  const input = settingsCommand('workflow');
  const values = structuredClone(settingsForms.workflow);
  values.rows[0]!.name = '😀';
  const original = { ...input, values };
  expect(companySettingsOriginalSchema.parse(original)).toEqual(original);
  expect(companySettingsCommandSchema.safeParse(original).success).toBe(false);
  expect(values.rows[0]!.name).toBe('😀');
});
