'use client';
import type {
  CompanySettingsForm,
  CompanySettingsTarget,
  CompanySettingsTemplate,
  CompanySettingsCompanyForm,
  CompanySettingsInvoiceForm,
  CompanySettingsWorkflowForm,
} from './company-settings-types';
import { companyCategoryOptions } from './company-categories';
import { CompanySettingsWorkflowFields } from './company-settings-workflow-fields';
export function CompanySettingsFields({
  target,
  values,
  templates = [],
  disabled = false,
  readOnly = false,
  change,
}: {
  target: CompanySettingsTarget;
  values: CompanySettingsForm;
  templates?: readonly CompanySettingsTemplate[];
  disabled?: boolean;
  readOnly?: boolean;
  change?: (values: CompanySettingsForm) => void;
}) {
  const patch = (key: string, value: string | boolean) =>
    change?.({ ...values, [key]: value } as CompanySettingsForm);
  const text = (key: string, label: string, area = false, small = false) => {
    const value = String(
      (values as unknown as Record<string, unknown>)[key] ?? '',
    );
    return (
      <label key={key}>
        {label}
        {area ? (
          <textarea
            value={value}
            maxLength={16000}
            onChange={(event) => patch(key, event.target.value)}
          />
        ) : (
          <input
            type="text"
            value={value}
            maxLength={small ? 128 : 16000}
            onChange={(event) => patch(key, event.target.value)}
          />
        )}
      </label>
    );
  };
  const check = (key: string, label: string) => (
    <label key={key}>
      <input
        type="checkbox"
        checked={(values as unknown as Record<string, unknown>)[key] === true}
        onChange={(event) => patch(key, event.target.checked)}
      />
      {label}
    </label>
  );
  if (target.section === 'workflow')
    return (
      <CompanySettingsWorkflowFields
        values={values as CompanySettingsWorkflowForm}
        fresh={target.key === 'workflow:__new__'}
        disabled={disabled}
        readOnly={readOnly}
        change={change}
      />
    );
  return (
    <fieldset disabled={disabled || readOnly} className="pv2-form-fields">
      <legend>{target.title}</legend>
      {target.section === 'company' && (
        <>
          {text('tradeName', 'Trade name / display name')}
          {text('businessType', 'Business type')}
          {text('pan', 'PAN number', false, true)}
          {text('cin', 'CIN (optional)', false, true)}
          {text('phone', 'Phone number')}
          {text('email', 'Email address')}
          {text('website', 'Website (optional)')}
          {text('address', 'Company address', true)}
          {text('city', 'City')}
          {text('state', 'State')}
          {text('pin', 'PIN code', false, true)}
          <fieldset>
            <legend>Company categories</legend>
            {[
              ...new Set([
                ...companyCategoryOptions,
                ...(values as CompanySettingsCompanyForm).categories,
              ]),
            ].map((category) => (
              <label key={category}>
                <input
                  type="checkbox"
                  checked={(
                    values as CompanySettingsCompanyForm
                  ).categories.includes(category)}
                  onChange={(event) => {
                    const before = values as CompanySettingsCompanyForm;
                    change?.({
                      ...before,
                      categories: event.target.checked
                        ? [...before.categories, category]
                        : before.categories.filter(
                            (value) => value !== category,
                          ),
                    });
                  }}
                />
                {category}
              </label>
            ))}
          </fieldset>
          <fieldset>
            <legend>Company bank details</legend>
            {text('bankHolder', 'Account holder name')}
            {text('bankAccount', 'Account number', false, true)}
            {text('bankIfsc', 'IFSC code', false, true)}
            {text('bankName', 'Bank name')}
            {text('bankBranch', 'Branch')}
          </fieldset>
        </>
      )}
      {target.section === 'branding' && (
        <>
          {text('prefix', 'Quotation prefix', false, true)}
          {text('validityDays', 'Quotation validity in days', false, true)}
          {text('defaultTerms', 'Default quotation terms', true)}
          {text('defaultCustomerNotes', 'Default customer notes', true)}
          {check('showQuantity', 'Show quantity')}
          {check('showUnitRate', 'Show unit rate')}
          {check('showSpecifications', 'Show specifications')}
          {text('accent', 'Accent colour', false, true)}
          <p>
            Company name, address, contact and GST identity come from the saved
            company and billing sections.
          </p>
        </>
      )}
      {target.section === 'billing' && (
        <>
          {text('legalName', 'Legal company name')}
          {text('address', 'Billing address', true)}
          {text('stateCode', 'GST state code', false, true)}
          {text('gstin', 'GSTIN (optional)', false, true)}
          {text('authorizedSignatory', 'Authorized signatory')}
        </>
      )}
      {target.section === 'invoice_template' && (
        <>
          <label>
            Invoice template
            <select
              value={(values as CompanySettingsInvoiceForm).templateId}
              onChange={(event) => patch('templateId', event.target.value)}
            >
              {!templates.some(
                (template) =>
                  template.id ===
                  (values as CompanySettingsInvoiceForm).templateId,
              ) && (
                <option
                  value={(values as CompanySettingsInvoiceForm).templateId}
                >
                  {(values as CompanySettingsInvoiceForm).templateId
                    ? 'Saved template is unavailable'
                    : 'Choose an invoice template'}
                </option>
              )}
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Appearance
            <select
              value={(values as CompanySettingsInvoiceForm).mode}
              onChange={(event) => patch('mode', event.target.value)}
            >
              <option value="preset">Use selected template</option>
              <option value="custom">Custom company appearance</option>
            </select>
          </label>
          {(values as CompanySettingsInvoiceForm).mode === 'custom' && (
            <>
              <label>
                Invoice layout
                <select
                  value={(values as CompanySettingsInvoiceForm).layout}
                  onChange={(event) => patch('layout', event.target.value)}
                >
                  {!['modern', 'classic', 'minimal'].includes(
                    (values as CompanySettingsInvoiceForm).layout,
                  ) && (
                    <option
                      value={(values as CompanySettingsInvoiceForm).layout}
                    >
                      Choose a layout
                    </option>
                  )}
                  {['modern', 'classic', 'minimal'].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
              {text('accent', 'Invoice accent colour', false, true)}
              {text('subtitle', 'Invoice subtitle')}
              {text('footer', 'Invoice footer', true)}
              {check('showUnit', 'Show unit')}
              {check('showDiscount', 'Show discount')}
              {text('blankRows', 'Minimum item rows', false, true)}
            </>
          )}
          <p>
            Issued invoices keep their saved appearance. This selection applies
            through the existing invoice creation rules.
          </p>
        </>
      )}
      {target.section === 'draft_branding' && (
        <>
          {check(
            'apply',
            'Apply the current saved company branding to this draft quotation',
          )}
          <p>
            Review this exact draft before queueing. Issued and signed
            quotations keep their frozen branding.
          </p>
        </>
      )}
    </fieldset>
  );
}
