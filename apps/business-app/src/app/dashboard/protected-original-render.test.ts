import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  ProtectedOriginalPanel,
  ProtectedOriginalSaved,
} from './protected-original-reader';
import { WorkReview } from './phone-sync';
import {
  archive,
  originalDone,
  originalReview,
  originalView,
} from './protected-original.test-fixtures';
const mock = vi.hoisted(() => ({ list: vi.fn(), read: vi.fn() }));
vi.mock('./protected-original-session', () => ({
  openProtectedOriginalSaved: mock.list,
  openProtectedOriginalSession: mock.read,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useRouter: () => ({ refresh: vi.fn() }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function render(view = originalView('branding')) {
  const controls = { read: vi.fn(), history: vi.fn(), checkReceipt: vi.fn() };
  const html = renderToStaticMarkup(
    createElement(ProtectedOriginalPanel, {
      view,
      copies: [archive(originalDone('branding'))],
      historyLoaded: true,
      next: 'inventory:next:4',
      busy: false,
      ...controls,
    }),
  );
  return { html, controls };
}
describe('protected original read-only presentation', () => {
  it('discovers previous workspaces without requesting originals or receipts on mount', () => {
    const html = renderToStaticMarkup(createElement(ProtectedOriginalSaved));
    expect(html).toContain('Find protected originals');
    expect(mock.list).not.toHaveBeenCalled();
    expect(mock.read).not.toHaveBeenCalled();
  });
  it('renders raw text and validated incomplete attachment metadata without image/network sources', () => {
    const { html, controls } = render();
    expect(html).toContain('  Original terms  ');
    expect(html).toContain('  Original image.png');
    expect(html).toContain('&quot;bytes&quot;: 64');
    expect(html).toContain('&quot;complete&quot;: false');
    expect(html).toContain('Saved workspace identity');
    expect(html).toContain('a'.repeat(64));
    expect(html).not.toMatch(/<(?:img|input|textarea|form|select)\b/);
    expect(html).not.toMatch(/<button[^>]*>(?:Save|Submit|Queue|Cancel|Copy)/);
    expect(html).not.toContain('Check original receipt');
    expect(html).toContain('href="/dashboard/settings?tab=branding"');
    for (const handler of Object.values(controls))
      expect(handler).not.toHaveBeenCalled();
  });
  it('offers receipt-only inspection for a verified attempted original and shows its exact acknowledgement', () => {
    expect(render(originalReview('cash')).html).toContain(
      'Check original receipt',
    );
    const done = render(originalDone('cash')).html;
    expect(done).not.toContain('Check original receipt');
    expect(done).toContain('Original acknowledgement');
    expect(done).toContain(' 00123.40 ');
    expect(done).toContain('  Receipt 001');
  });
  it('does not claim an archive-only source is an editable empty draft', () => {
    const view = {
      ...originalView(),
      status: 'history' as const,
      target: null,
      values: null,
    };
    const { html } = render(view);
    expect(html).toContain('Earlier copies only');
    expect(html).toContain('No live preparation remains');
    expect(html).not.toContain('Check original receipt');
  });
  it('keeps generic bundled preparation visible without impossible online submission', () => {
    const row = {
      key: '11111111-1111-4111-8111-111111111111',
      kind: 'site' as const,
      state: 'draft' as const,
      label: 'Site role',
      input: {
        operation: 'role',
        values: { user_id: '  unfinished  ', role: 'site_engineer' },
      },
    };
    vi.stubGlobal('window', { businessBundledWorkspace: true });
    const bundled = renderToStaticMarkup(createElement(WorkReview, { row }));
    expect(bundled).toContain('  unfinished  ');
    expect(bundled).toContain('preparation is saved for review');
    expect(bundled).not.toContain('Submit online');
    vi.stubGlobal('window', { businessBundledWorkspace: false });
    expect(renderToStaticMarkup(createElement(WorkReview, { row }))).toContain(
      'Submit online',
    );
  });
});
