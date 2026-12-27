import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  companySettingsRoute,
  requestCompanySettingsReview,
  sameCompanySettingsAuthority,
} from '../app/dashboard/settings/company-settings-review';
import {
  settingsOrg,
  settingsSource,
  settingsTarget,
} from '../app/dashboard/settings/company-settings.test-fixtures';
import type { CompanySettingsSection } from '../app/dashboard/settings/company-settings-types';
const root = 'https://local.test/dashboard/settings';
function page(path = '?tab=branding') {
  const events = new EventTarget(),
    location = { href: root + path };
  const dispatch = vi.fn((event: Event) => events.dispatchEvent(event));
  vi.stubGlobal('window', {
    location,
    setTimeout,
    clearTimeout,
    dispatchEvent: dispatch,
  });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  return {
    location,
    dispatch,
    fetch,
    listen: (
      handle: (
        event: CustomEvent<{
          url: string;
          organizationId: string;
          target: ReturnType<typeof settingsTarget>;
          complete: (value: boolean) => void;
        }>,
      ) => void,
    ) =>
      events.addEventListener('business-company-settings-review', (event) =>
        handle(event as Parameters<typeof handle>[0]),
      ),
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe('exact retained Settings routes and review', () => {
  it.each([
    ['company', '?tab=company'],
    ['branding', '?tab=branding'],
    ['branding', '?tab=branding#brand-identity'],
    ['branding', '?tab=branding#quotation-template-settings'],
    ['draft_branding', '?tab=branding'],
    ['billing', '?tab=invoice'],
    ['invoice_template', '?tab=invoice'],
    ['workflow', '?tab=payments'],
    ['workflow', '?tab=payments#company-payment-stages'],
    ['branding', ''],
  ] as [CompanySettingsSection, string][])(
    'reviews %s from its exact %s route without dispatching a write',
    async (section, path) => {
      const p = page(path),
        target = settingsTarget(section);
      p.listen((event) => {
        event.preventDefault();
        expect(event.detail.organizationId).toBe(settingsOrg);
        expect(event.detail.target).toEqual(target);
        expect(event.detail.target).not.toBe(target);
        event.detail.complete(true);
      });
      await expect(
        requestCompanySettingsReview(settingsOrg, target),
      ).resolves.toBe(true);
      expect(p.dispatch).toHaveBeenCalledOnce();
      expect(p.fetch).not.toHaveBeenCalled();
    },
  );
  it.each([
    '?tab=invoice',
    '?tab=team',
    '?tab=branding&tab=branding',
    '?tab=branding&company=other',
    '?tab=branding&',
    '?tab=branding#company-payment-stages',
    '?tab=branding#unknown',
    '/other?tab=branding',
    '?tab=branding#%62rand-identity',
  ])('holds a branding review from %s', async (path) => {
    const p = page(path);
    await expect(
      requestCompanySettingsReview(settingsOrg, settingsTarget('branding')),
    ).resolves.toBe(false);
    expect(p.dispatch).not.toHaveBeenCalled();
  });
  it.each(['?tab=documents', '?tab=preferences', '?tab=team'])(
    'retains the existing read-only %s route without granting a section editor',
    (path) => {
      expect(companySettingsRoute(new URL(root + path))).toBe(true);
      expect(companySettingsRoute(new URL(root + path), 'company')).toBe(false);
    },
  );
  it('rejects malformed identities and target generations before asking the bridge', async () => {
    const p = page();
    await expect(
      requestCompanySettingsReview('other', settingsTarget('branding')),
    ).resolves.toBe(false);
    await expect(
      requestCompanySettingsReview(settingsOrg, {
        ...settingsTarget('branding'),
        context: 'unknown',
      }),
    ).resolves.toBe(false);
    expect(p.dispatch).not.toHaveBeenCalled();
  });
  it('holds an unhandled or changed review without opening a network writer', async () => {
    const p = page();
    await expect(
      requestCompanySettingsReview(settingsOrg, settingsTarget('branding')),
    ).resolves.toBe(false);
    p.listen((event) => {
      event.preventDefault();
      event.detail.complete(false);
    });
    await expect(
      requestCompanySettingsReview(settingsOrg, settingsTarget('branding')),
    ).resolves.toBe(false);
    expect(p.fetch).not.toHaveBeenCalled();
  });
  it('refuses navigation during acknowledgment and ignores a later callback', async () => {
    const p = page();
    p.listen((event) => {
      event.preventDefault();
      p.location.href = root + '?tab=company';
      event.detail.complete(true);
      p.location.href = root + '?tab=branding';
      event.detail.complete(true);
    });
    await expect(
      requestCompanySettingsReview(settingsOrg, settingsTarget('branding')),
    ).resolves.toBe(false);
  });
  it('bounds a lost bridge reply and never upgrades a timed-out review', async () => {
    vi.useFakeTimers();
    const p = page();
    let complete: ((value: boolean) => void) | undefined;
    p.listen((event) => {
      event.preventDefault();
      complete = event.detail.complete;
    });
    const result = requestCompanySettingsReview(
      settingsOrg,
      settingsTarget('branding'),
    );
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBe(false);
    complete!(true);
    await expect(result).resolves.toBe(false);
  });
});
function authority() {
  return {
    module: 'settings',
    props: {
      organizationId: settingsOrg,
      sections: [
        {
          id: 'business',
          cards: [{ href: '/dashboard/settings?tab=branding#brand-identity' }],
        },
      ],
      companySettingsAccess: {
        schemaVersion: 1,
        complete: true,
        submit: true,
        readSections: ['company', 'branding'],
      },
      companySettingsSources: [
        settingsSource('company'),
        settingsSource('branding'),
      ],
    },
    shell: {
      navigation: [{ href: '/dashboard/settings' }],
      accountEmail: 'fixture@example.test',
      currentHref: '/dashboard/settings',
    },
  };
}
describe('Settings review preserves neighboring authority', () => {
  it('refreshes native metadata inventories while preserving independent neighboring grants', () => {
    const indexed = () => {
      const full = authority();
      return {
        ...full,
        props: {
          ...full.props,
          companySettingsSources: [],
          companySettingsSourceIndex: full.props.companySettingsSources.map(
            ({ target, submit, blockers }) => ({
              target,
              submit,
              blockers,
              valuesHash: 'a'.repeat(64),
            }),
          ),
        },
      };
    };
    const before = indexed(),
      after = indexed();
    after.props.companySettingsSourceIndex[1]!.target.version++;
    after.props.companySettingsSourceIndex[1]!.valuesHash = 'b'.repeat(64);
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(true);
    expect(
      sameCompanySettingsAuthority(
        authority(),
        after,
        settingsTarget('branding'),
      ),
    ).toBe(true);
    after.props.companySettingsSourceIndex[0]!.submit = false;
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(false);
  });
  it('rejects duplicate, incomplete or mixed native metadata source inventories', () => {
    const full = authority(),
      source = settingsSource('branding');
    const metadata = {
      target: source.target,
      submit: source.submit,
      blockers: [],
      valuesHash: 'a'.repeat(64),
    };
    const after = (sources: unknown[], index: unknown[]) => ({
      ...full,
      props: {
        ...full.props,
        companySettingsSources: sources,
        companySettingsSourceIndex: index,
      },
    });
    for (const value of [
      after(full.props.companySettingsSources, [metadata]),
      after([], [metadata, metadata]),
      after([], [{ ...metadata, valuesHash: 'missing' }]),
    ])
      expect(
        sameCompanySettingsAuthority(full, value, settingsTarget('branding')),
      ).toBe(false);
  });
  it('can add a new source under an existing readable section without changing older source grants', () => {
    const before = authority(),
      after = authority();
    before.props.companySettingsAccess.readSections.push('draft_branding');
    after.props.companySettingsAccess.readSections.push('draft_branding');
    after.props.companySettingsSources.push(settingsSource('draft_branding'));
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(true);
    after.props.companySettingsSources[0]!.submit = false;
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(false);
  });

  it('can refresh or revoke its own source without remounting another section', () => {
    const before = authority(),
      after = authority();
    after.props.companySettingsSources[1]!.submit = false;
    after.props.companySettingsSources[1]!.target.version++;
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(true);
    after.props.companySettingsSources.pop();
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(true);
  });
  it('can project newer values while each dirty form retains its source comparison', () => {
    const before = authority(),
      after = authority();
    after.props.companySettingsSources[0]!.target.version++;
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(true);
  });
  it.each([
    'organization',
    'actor',
    'navigation',
    'sectionLinks',
    'readSections',
    'incomplete',
    'otherSubmit',
    'otherRecord',
    'duplicate',
  ] as const)('locks a changed %s boundary', (change) => {
    const before = authority(),
      after = authority();
    if (change === 'organization')
      after.props.organizationId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    if (change === 'actor') after.shell.accountEmail = 'other@example.test';
    if (change === 'navigation') after.shell.navigation = [];
    if (change === 'sectionLinks') after.props.sections = [];
    if (change === 'readSections')
      after.props.companySettingsAccess.readSections = ['branding'];
    if (change === 'incomplete')
      after.props.companySettingsAccess.complete = false;
    if (change === 'otherSubmit')
      after.props.companySettingsSources[0]!.submit = false;
    if (change === 'otherRecord')
      after.props.companySettingsSources[0]!.target.recordId =
        'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    if (change === 'duplicate')
      after.props.companySettingsSources.push(
        structuredClone(after.props.companySettingsSources[1]!),
      );
    expect(
      sameCompanySettingsAuthority(before, after, settingsTarget('branding')),
    ).toBe(false);
  });
  it('does not equate a missing authority descriptor to an old complete grant', () => {
    expect(
      sameCompanySettingsAuthority(
        authority(),
        { module: 'settings', props: { organizationId: settingsOrg } },
        settingsTarget('branding'),
      ),
    ).toBe(false);
  });
});
