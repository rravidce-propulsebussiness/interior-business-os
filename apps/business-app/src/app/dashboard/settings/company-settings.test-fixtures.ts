import type {
  CompanySettingsForms,
  CompanySettingsSection,
  CompanySettingsSource,
  CompanySettingsTemplate,
} from './company-settings-types';
export const settingsOrg = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const settingsOtherOrg = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
export const settingsSubmission = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const settingsBrand = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const settingsRevision = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const settingsTemplate = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
export const settingsForms: CompanySettingsForms = {
  company: {
    tradeName: '  Example Company  ',
    businessType: 'Contractor',
    pan: 'abcde1234f',
    cin: '',
    phone: '9000000000',
    email: 'office@example.test',
    website: 'https://example.test',
    address: '  Main Road  ',
    city: 'Mysuru',
    state: 'Karnataka',
    pin: '570001',
    categories: ['Residential Construction'],
    bankHolder: 'Example Company',
    bankAccount: '00123456',
    bankIfsc: 'abcd0123456',
    bankName: 'Example Bank',
    bankBranch: 'City',
  },
  branding: {
    prefix: 'Q',
    validityDays: '030',
    defaultTerms: '  Original terms  ',
    defaultCustomerNotes: '',
    showQuantity: true,
    showUnitRate: true,
    showSpecifications: false,
    accent: '#112233',
    logoDataUri: '',
    coverImageDataUri: '',
    detailImageDataUri: '',
    materialsImageDataUri: '',
  },
  billing: {
    legalName: '  Example Company  ',
    address: '  42 Main Road  ',
    stateCode: '29',
    gstin: '29abcde1234f1z5',
    authorizedSignatory: '  Manager  ',
  },
  invoice_template: {
    templateId: settingsTemplate,
    mode: 'preset',
    layout: 'modern',
    accent: '#112233',
    subtitle: '',
    footer: '',
    showUnit: true,
    showDiscount: false,
    blankRows: '1',
  },
  workflow: {
    industryKey: 'construction',
    rows: [
      {
        id: 'site-preparation',
        name: '  Site preparation  ',
        description: '',
        percent: null,
        repeatsPerFloor: false,
        days: '007',
        items: [
          {
            id: 'field_check',
            kind: 'check',
            title: '  Alignment  ',
            days: '001',
            guideText: '',
            guideVideoUrl: '',
          },
          {
            id: 'qc_check',
            kind: 'qc',
            title: 'QC Alignment',
            days: '0',
            guideText: '',
            guideVideoUrl: '',
          },
        ],
      },
    ],
  },
  draft_branding: { apply: true },
};
export function settingsTarget(section: CompanySettingsSection) {
  return {
    section,
    key:
      section === 'workflow'
        ? 'workflow:construction'
        : section === 'draft_branding'
          ? 'draft_branding:' + settingsRevision
          : section,
    recordId:
      section === 'branding'
        ? settingsBrand
        : section === 'draft_branding'
          ? settingsRevision
          : settingsOrg,
    title: 'Settings ' + section,
    context: '11111111-1111-4111-8111-111111111111:' + '0'.repeat(32),
    version: 7,
  };
}
export function settingsCommand(section: CompanySettingsSection) {
  return {
    operation: 'settings_save' as const,
    organizationId: settingsOrg,
    target: settingsTarget(section),
    values: structuredClone(settingsForms[section]),
  };
}
export function settingsDatabaseReceipt(section: CompanySettingsSection) {
  const command = settingsCommand(section);
  return {
    organization_id: settingsOrg,
    submission_id: settingsSubmission,
    target: command.target,
    values: command.values,
    result: {
      saved: true as const,
      recordId:
        section === 'invoice_template'
          ? settingsTemplate
          : command.target.recordId,
      version: 8,
    },
  };
}
export function settingsSource(
  section: CompanySettingsSection,
): CompanySettingsSource {
  return {
    target: settingsTarget(section),
    values: structuredClone(settingsForms[section]),
    submit: true,
    blockers: [],
  };
}
export const settingsTemplateChoice: CompanySettingsTemplate = {
  id: settingsTemplate,
  name: 'Standard invoice',
  config: {
    layout: 'modern',
    accent: '#112233',
    subtitle: '',
    footer: '',
    showUnit: true,
    showDiscount: false,
    blankRows: 1,
    customFields: [],
  },
};
export function settingsContext() {
  const sections = [
    'company',
    'branding',
    'billing',
    'invoice_template',
    'workflow',
    'draft_branding',
  ] as const;
  const interior = settingsSource('workflow');
  interior.target.key = 'workflow:interior';
  interior.values = { ...settingsForms.workflow, industryKey: 'interior' };
  const newIndustry = settingsSource('workflow');
  newIndustry.target.key = 'workflow:__new__';
  newIndustry.values = { ...settingsForms.workflow, industryKey: '' };
  return {
    organization_id: settingsOrg,
    complete: true,
    can_submit: true,
    read_sections: [...sections],
    sources: [...sections.map(settingsSource), interior, newIndustry],
    templates: [structuredClone(settingsTemplateChoice)],
    reason: null,
  };
}
