import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const globalCss = readFileSync(
  new URL('../../globals.css', import.meta.url),
  'utf8',
);
const settingsRoute = readFileSync(
  new URL('./[id]/[tab]/page.tsx', import.meta.url),
  'utf8',
);
const editor = readFileSync(
  new URL('./fixed-template-editor.tsx', import.meta.url),
  'utf8',
);

describe('Website settings color and layout regression', () => {
  it('defaults the app to light colors rather than leaking the old dark stylesheet', () => {
    const root = globalCss.match(/:root\s*\{([^}]+)\}/)?.[1];
    expect(root).toContain('--background: #fffaf7');
    expect(root).toContain('--foreground: #342e30');
    expect(root).not.toContain('#07111f');
    expect(globalCss).toContain('color-scheme: light;');
    expect(globalCss).toContain('background: #ffffff;');
    expect(globalCss).toMatch(/body:has\(\s*:is\(\.premium-shell/);
  });

  it('routes all website settings tabs through the owner dashboard layout', () => {
    expect(settingsRoute).toContain('<OwnerShell');
    expect(settingsRoute).toContain('<FixedTemplateEditor');
    expect(settingsRoute).toContain('<WebsiteGitTools');
    expect(settingsRoute).toContain('website-settings-workspace');
    expect(settingsRoute).toContain("tab === 'layout' || tab === 'git'");
    expect(settingsRoute).toContain(
      "tab === 'design' || tab === 'navigation' || tab === 'content'",
    );
    expect(settingsRoute).toContain(
      'redirect(`/dashboard/website/${id}/layout`)',
    );
    expect(settingsRoute).toContain(
      "if (tab === 'developer') redirect(`/dashboard/website/${id}/git`)",
    );
  });

  it('edits current fixed-template content through a secured draft preview', () => {
    expect(settingsRoute).toContain('initial={site.document}');
    expect(settingsRoute).toContain('version={site.version}');
    expect(settingsRoute).toContain("canEdit={s.allowed('website.page.edit')}");
    expect(settingsRoute).toContain(
      "canPublish={s.allowed('website.page.publish')}",
    );
    expect(settingsRoute).toContain(
      "canUpload={s.allowed('website.media.manage')}",
    );
    expect(editor).toContain('saveFixedTemplateSection(');
    expect(editor).toContain('renderDraftPreview(id, document, page.path)');
    expect(editor).toContain('sandbox="allow-scripts"');
    expect(editor).toContain('referrerPolicy="no-referrer"');
    expect(editor).toContain('event.source !== frame.current?.contentWindow');
    expect(editor).toContain('useWebsitePreviewSrcDoc(preview)');
    expect(editor).not.toContain("saveWebsiteSection(id, version, 'theme'");
  });
});
