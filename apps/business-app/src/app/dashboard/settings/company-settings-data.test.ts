import { beforeEach, expect, it, vi } from 'vitest';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@business-os/auth/server', () => ({
  pageServices: async () => ({ client: { rpc } }),
}));
import {
  loadCompanySettingsContext,
  parseCompanySettingsContext,
} from './company-settings-data';
import {
  settingsContext,
  settingsOrg,
  settingsOtherOrg,
} from './company-settings.test-fixtures';
beforeEach(() => rpc.mockReset());
it('loads complete independently granted Settings sources through one read-only RPC', async () => {
  const value = settingsContext();
  rpc.mockResolvedValue({ data: value, error: null });
  expect(await loadCompanySettingsContext(settingsOrg)).toMatchObject({
    access: { complete: true, submit: true, readSections: value.read_sections },
    sources: value.sources,
  });
  expect(rpc).toHaveBeenCalledExactlyOnceWith('company_settings_context', {
    p_org: settingsOrg,
  });
});
it('fills only genuinely absent workflows from the existing shared defaults', () => {
  const value = settingsContext();
  value.sources.find(
    (source) => source.target.key === 'workflow:interior',
  )!.values = { industryKey: 'interior', rows: [] };
  const parsed = parseCompanySettingsContext(value, settingsOrg);
  expect(
    parsed.sources.find((source) => source.target.key === 'workflow:interior')
      ?.values,
  ).toHaveProperty('rows');
  expect(
    JSON.stringify(
      parsed.sources.find((source) => source.target.key === 'workflow:interior')
        ?.values,
    ),
  ).not.toBe('{"rows":[]}');
});
it('does not replace malformed saved workflows with defaults', () => {
  const value = settingsContext();
  value.sources.find((source) => source.target.section === 'workflow')!.values =
    { rows: [{ broken: true }] } as never;
  expect(() => parseCompanySettingsContext(value, settingsOrg)).toThrow();
});
it.each([
  'duplicate-source',
  'duplicate-grant',
  'missing-company',
  'hidden-bank-source',
  'wrong-org',
  'invented-submit',
  'duplicate-template',
] as const)('rejects incomplete or inconsistent context: %s', (fault) => {
  const value = settingsContext();
  if (fault === 'duplicate-source') value.sources.push(value.sources[0]!);
  if (fault === 'duplicate-grant') value.read_sections.push('company');
  if (fault === 'missing-company')
    value.sources = value.sources.filter(
      (source) => source.target.section !== 'company',
    );
  if (fault === 'hidden-bank-source')
    value.read_sections = value.read_sections.filter(
      (section) => section !== 'company',
    );
  if (fault === 'wrong-org') value.organization_id = settingsOtherOrg;
  if (fault === 'invented-submit')
    value.sources = value.sources.map((source) => ({
      ...source,
      submit: false,
    }));
  if (fault === 'duplicate-template') value.templates.push(value.templates[0]!);
  expect(() => parseCompanySettingsContext(value, settingsOrg)).toThrow();
});
it('keeps read grants for receipts when a draft source has disappeared', () => {
  const value = settingsContext();
  value.sources = value.sources.filter(
    (source) => source.target.section !== 'draft_branding',
  );
  expect(
    parseCompanySettingsContext(value, settingsOrg).access.readSections,
  ).toContain('draft_branding');
});
it('does not expose bank forms after losing their independent read grant', () => {
  const value = settingsContext();
  value.read_sections = value.read_sections.filter(
    (section) => section !== 'company',
  );
  value.sources = value.sources.filter(
    (source) => source.target.section !== 'company',
  );
  expect(
    parseCompanySettingsContext(value, settingsOrg).sources.some(
      (source) => source.target.section === 'company',
    ),
  ).toBe(false);
});
it('represents bounded inventory overflow as incomplete, never an empty authorized result', () => {
  expect(
    parseCompanySettingsContext(
      {
        organization_id: settingsOrg,
        complete: false,
        can_submit: false,
        read_sections: [],
        sources: [],
        templates: [],
        reason: 'Inventory exceeds the complete workspace bound.',
      },
      settingsOrg,
    ).access,
  ).toEqual({
    schemaVersion: 1,
    complete: false,
    submit: false,
    readSections: [],
  });
});
it.each(['42501', 'XX000'])(
  'handles denied vs unavailable context %s without invented grants',
  async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code } });
    if (code === '42501')
      expect((await loadCompanySettingsContext(settingsOrg)).access).toEqual({
        schemaVersion: 1,
        complete: false,
        submit: false,
        readSections: [],
      });
    else
      await expect(loadCompanySettingsContext(settingsOrg)).rejects.toThrow();
  },
);
