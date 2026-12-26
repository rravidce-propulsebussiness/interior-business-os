'use client';
import { useState } from 'react';
import { CompanySettingsLegacyWorkflows } from './company-settings-legacy-workflows';
import {
  CompanySettingsProvider,
  useCompanySettingsIndex,
} from './company-settings-context';
import { CompanySettingsEditor } from './company-settings-editor';
import {
  CompanySettingsSavedChoices,
  companySettingsLink,
} from './company-settings-saved';
import { companySettingsSectionForKey } from './company-settings-schema';
import { companySettingsSectionTab } from './company-settings-review';
import type {
  CompanySettingsAccess,
  CompanySettingsSection,
  CompanySettingsSource,
  CompanySettingsSourceIndex,
  CompanySettingsTemplate,
} from './company-settings-types';
const sectionLabels: Record<CompanySettingsSection, string> = {
  company: 'Company and bank details',
  branding: 'Quotation branding',
  billing: 'Billing identity',
  invoice_template: 'Invoice template',
  workflow: 'Industry workflow',
  draft_branding: 'Draft quotation branding',
};
export type CompanySettingsWorkspaceProps = {
  organizationId: string;
  companySettingsAccess?: CompanySettingsAccess | undefined;
  companySettingsSources?: readonly CompanySettingsSource[] | undefined;
  companySettingsTemplates?: readonly CompanySettingsTemplate[] | undefined;
  companySettingsSourceIndex?:
    readonly CompanySettingsSourceIndex[] | undefined;
  companySettingsReason?: string | null | undefined;
  tab?: string | undefined;
};
export function CompanySettingsWorkspace(props: CompanySettingsWorkspaceProps) {
  return (
    <CompanySettingsProvider
      organizationId={props.organizationId}
      access={props.companySettingsAccess}
      sources={props.companySettingsSources}
      sourceIndex={props.companySettingsSourceIndex}
      templates={props.companySettingsTemplates}
      reason={props.companySettingsReason}
    >
      <Workspace organizationId={props.organizationId} tab={props.tab} />
    </CompanySettingsProvider>
  );
}
function Workspace({
  organizationId,
  tab,
}: {
  organizationId: string;
  tab?: string | undefined;
}) {
  const index = useCompanySettingsIndex(),
    [opened, setOpened] = useState<string[]>([]);
  if (!index?.access?.complete || index.organizationId !== organizationId)
    return (
      <section className="us-card">
        <h3>Saved company settings</h3>
        <p role="status">
          {index?.message ||
            'Sync complete company settings and current section access before editing.'}
        </p>
      </section>
    );
  const sections = index.access.readSections.filter(
    (section) =>
      tab === undefined || companySettingsSectionTab(section) === tab,
  );
  const sources = Array.from(index.sources.values()).filter((source) =>
    sections.includes(source.target.section),
  );
  const open = (key: string) => {
    const section = companySettingsSectionForKey(key);
    if (section && sections.includes(section))
      setOpened((prior) => (prior.includes(key) ? prior : [...prior, key]));
  };
  if (tab === undefined)
    return (
      <section className="us-card" aria-label="Company settings recovery">
        <h3>Saved company settings</h3>
        <p>
          Review current settings or recover exact phone copies and their
          original receipts.
        </p>
        <nav aria-label="Readable settings sections">
          {sections.map((section) => (
            <p key={section}>
              <a href={companySettingsLink(section)}>
                {sectionLabels[section]}
              </a>
            </p>
          ))}
        </nav>
        <CompanySettingsSavedChoices
          organizationId={organizationId}
          readSections={index.access.readSections}
        />
      </section>
    );
  const anchor =
    tab === 'branding'
      ? 'brand-identity'
      : tab === 'payments'
        ? 'company-payment-stages'
        : undefined;
  return (
    <section
      className="us-card"
      aria-label="Company settings editor"
      id={anchor}
    >
      <h3>
        {tab === 'company'
          ? 'Company details'
          : tab === 'branding'
            ? 'Quotation branding'
            : tab === 'invoice'
              ? 'Billing and invoice appearance'
              : 'Industry workflow defaults'}
      </h3>
      <p>
        Edits stay on this phone. Queue a complete reviewed change explicitly;
        its original inputs remain fixed until the server confirms the exact
        receipt.
      </p>
      {!sections.length && (
        <p role="status">
          Current access does not include this settings section. Saved copies
          remain retained.
        </p>
      )}
      {tab === 'branding' && <span id="quotation-template-settings" />}
      <nav aria-label="Current editable settings sources">
        {sources.map((source) => (
          <p key={source.target.key}>
            <button type="button" onClick={() => open(source.target.key)}>
              {source.target.title}
            </button>
            {!source.submit && <span> · Current access permits review</span>}
            {source.blockers.length > 0 && (
              <span> · {source.blockers.join(' ')}</span>
            )}
          </p>
        ))}
      </nav>
      <CompanySettingsSavedChoices
        organizationId={organizationId}
        readSections={sections}
        open={open}
      />
      {tab === 'payments' && <CompanySettingsLegacyWorkflows />}
      {opened.map((key) => {
        const section = companySettingsSectionForKey(key);
        return section && sections.includes(section) ? (
          <article key={organizationId + ':' + key} className="us-card">
            <h3>
              {index.sources.get(key)?.target.title ?? sectionLabels[section]}
            </h3>
            <CompanySettingsEditor
              organizationId={organizationId}
              sourceKey={key}
            />
          </article>
        ) : null;
      })}
    </section>
  );
}
