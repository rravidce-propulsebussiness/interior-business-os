export const COMPANY_SETTINGS_SECTIONS = [
  'company',
  'branding',
  'billing',
  'invoice_template',
  'workflow',
  'draft_branding',
] as const;
export type CompanySettingsSection = (typeof COMPANY_SETTINGS_SECTIONS)[number];
export const COMPANY_SETTINGS_MAX_VERSION = 2147483646;
export const COMPANY_SETTINGS_MAX_SOURCES = 320;
export const COMPANY_SETTINGS_MAX_TEMPLATES = 250;
export const COMPANY_SETTINGS_MAX_WORKFLOWS = 64;
export const COMPANY_SETTINGS_MAX_DRAFTS = 250;
export const COMPANY_SETTINGS_MAX_RAW_BYTES = 600000;
export type CompanySettingsAccess = {
  schemaVersion: 1;
  complete: boolean;
  submit: boolean;
  readSections: CompanySettingsSection[];
};
export type CompanySettingsTarget = {
  section: CompanySettingsSection;
  key: string;
  recordId: string;
  title: string;
  context: string;
  version: number;
};
export type CompanySettingsCompanyForm = {
  tradeName: string;
  businessType: string;
  pan: string;
  cin: string;
  phone: string;
  email: string;
  website: string;
  address: string;
  city: string;
  state: string;
  pin: string;
  categories: string[];
  bankHolder: string;
  bankAccount: string;
  bankIfsc: string;
  bankName: string;
  bankBranch: string;
};
export type CompanySettingsBrandingForm = {
  prefix: string;
  validityDays: string;
  defaultTerms: string;
  defaultCustomerNotes: string;
  showQuantity: boolean;
  showUnitRate: boolean;
  showSpecifications: boolean;
  accent: string;
  logoDataUri: string;
  coverImageDataUri: string;
  detailImageDataUri: string;
  materialsImageDataUri: string;
};
export type CompanySettingsBillingForm = {
  legalName: string;
  address: string;
  stateCode: string;
  gstin: string;
  authorizedSignatory: string;
};
export type CompanySettingsInvoiceForm = {
  templateId: string;
  mode: 'preset' | 'custom';
  layout: string;
  accent: string;
  subtitle: string;
  footer: string;
  showUnit: boolean;
  showDiscount: boolean;
  blankRows: string;
};
export type CompanySettingsWorkflowItem = {
  id: string;
  kind: string;
  title: string;
  days: string;
  guideText: string;
  guideVideoUrl: string;
};
export type CompanySettingsWorkflowRow = {
  id: string;
  name: string;
  description: string;
  percent: string | null;
  repeatsPerFloor: boolean;
  days: string;
  items: CompanySettingsWorkflowItem[];
};
export type CompanySettingsWorkflowForm = {
  industryKey: string;
  rows: CompanySettingsWorkflowRow[];
};
export type CompanySettingsDraftBrandingForm = { apply: boolean };
export type CompanySettingsForms = {
  company: CompanySettingsCompanyForm;
  branding: CompanySettingsBrandingForm;
  billing: CompanySettingsBillingForm;
  invoice_template: CompanySettingsInvoiceForm;
  workflow: CompanySettingsWorkflowForm;
  draft_branding: CompanySettingsDraftBrandingForm;
};
export type CompanySettingsForm = CompanySettingsForms[CompanySettingsSection];
export type CompanySettingsSource = {
  target: CompanySettingsTarget;
  values: CompanySettingsForm;
  submit: boolean;
  blockers: string[];
};
export type CompanySettingsSourceIndex = {
  target: CompanySettingsTarget;
  submit: boolean;
  blockers: string[];
  valuesHash: string;
};
export type CompanySettingsTemplate = {
  id: string;
  name: string;
  config: {
    layout: 'modern' | 'classic' | 'minimal';
    accent: string;
    subtitle: string;
    footer: string;
    showUnit: boolean;
    showDiscount: boolean;
    blankRows: number;
    customFields: { label: string; value: string }[];
  };
};
export type CompanySettingsCommand = {
  operation: 'settings_save';
  organizationId: string;
  target: CompanySettingsTarget;
  values: CompanySettingsForm;
};
export type CompanySettingsResult = {
  saved: true;
  recordId: string;
  version: number;
};
export type CompanySettingsReceipt = CompanySettingsCommand & {
  ok: true;
  submissionId: string;
  result: CompanySettingsResult;
};
export const COMPANY_SETTINGS_IMAGE_FIELDS = [
  'logoDataUri',
  'coverImageDataUri',
  'detailImageDataUri',
  'materialsImageDataUri',
] as const;
export type CompanySettingsImageField =
  (typeof COMPANY_SETTINGS_IMAGE_FIELDS)[number];
export type CompanySettingsAttachment = {
  key: string;
  name: string;
  mime: 'image/png' | 'image/jpeg';
  byteSize: number;
  sha256: string;
  bytes: number;
  complete: boolean;
  preparedHash: string | null;
};
export type CompanySettingsAttachments = Partial<
  Record<CompanySettingsImageField, CompanySettingsAttachment>
>;
export type CompanySettingsView = {
  supported: true;
  organizationId: string;
  key: string;
  token: string;
  target: CompanySettingsTarget;
  currentTarget: CompanySettingsTarget | null;
  values: CompanySettingsForm | null;
  currentValues: CompanySettingsForm | null;
  currentValuesHash: string | null;
  attachments: CompanySettingsAttachments;
  status: 'draft' | 'pending' | 'sending' | 'review' | 'done';
  conflict: boolean;
  message: string;
  canSave: boolean;
  canSubmit: boolean;
  canStartCurrent: boolean;
  canStartFresh: boolean;
  submissionId: string | null;
  receipt: CompanySettingsReceipt | null;
};
