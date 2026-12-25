import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
const load = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const register = load('./register/page.tsx');
const login = load('./login/page.tsx');
const ownerLogin = load('../login/page.tsx');
const proxy = load('../../proxy.ts');
const shell = load('./client-auth-shell.tsx');
const form = load('./client-auth-form.tsx');
const css = load('./client-auth.css');
const action = load('./client-auth-actions.ts');
const google = load('../auth/google/route.ts');
const start = load('../auth/provider-start.ts');
const callback = load('../auth/callback/route.ts');
const signIn = load('../../../../../packages/auth/src/actions.ts');
const landing = load('../../../../../packages/auth/src/login-destination.ts');

describe('Client auth uses one readable, mobile friendly design', () => {
  it('uses one matching card and high contrast fields for both entry pages', () => {
    expect(login).toMatch(/<ClientAuthShell\s+mode="login"/);
    expect(register).toMatch(/<ClientAuthShell\s+mode="register"/);
    expect(login).toMatch(/<ClientAuthForm\s+mode="login"/);
    expect(register).toMatch(/<ClientAuthForm\s+mode="register"/);
    expect(shell).toContain('Your Project. Your Updates.');
    expect(shell).toContain('Continue with Google');
    expect(css).toMatch(/color:\s*#19293c\s*!important/);
    expect(css).toMatch(/-webkit-text-fill-color:\s*#19293c\s*!important/);
    expect(css).toMatch(/@media\s*\(max-width:\s*540px\)/);
    expect(
      existsSync(
        new URL('../../../public/client-auth-room.webp', import.meta.url),
      ),
    ).toBe(true);
  });
  it('preserves password handling and specific project navigation', () => {
    expect(form).toMatch(
      /autoComplete=\{register\s*\?\s*'new-password'\s*:\s*'current-password'\}/,
    );
    expect(form).toContain('state.authenticated');
    expect(form).toMatch(
      /'\/client\/projects\/'\s*\+\s*projectId\s*:\s*'\/client'/,
    );
    expect(login).toContain('z.uuid().safeParse(query.project)');
    expect(action).toMatch(/emailRedirectTo:\s*confirm\.toString\(\)/);
    expect(action).not.toContain('createOrganization');
  });
  it('uses the trusted public URL after initial login and workspace routing on Hostinger', () => {
    expect(ownerLogin).toContain(
      "publicAuthOrigin('http://localhost:3000/login')",
    );
    expect(login).toContain(
      "publicAuthOrigin('http://localhost:3000/client/login')",
    );
    expect(proxy).toContain(
      'new URL(routing.redirect, publicAuthOrigin(request.url))',
    );
    // Public-site routing can clone a URL for an internal rewrite. The auth
    // redirect must independently use the validated public origin.
    const redirect = proxy.slice(
      proxy.indexOf('if (routing.redirect)'),
      proxy.indexOf('if (routing.scope)'),
    );
    expect(redirect).toContain('publicAuthOrigin(request.url)');
    expect(redirect).toContain('NextResponse.redirect(url, 307)');
    expect(redirect).not.toContain('request.nextUrl.clone()');
    expect(redirect).not.toContain(
      'new URL(routing.redirect, request.nextUrl.origin)',
    );
    expect(callback).toContain('const origin = publicAuthOrigin(request.url)');
  });
  it('returns client Google sign in and email verification to /client only', () => {
    expect(shell).toContain('/auth/google?audience=client');
    expect(google).toMatch(/providerStart\(request,\s*'google',\s*audience\)/);
    expect(start).toContain("callback.searchParams.set('audience', 'client')");
    expect(callback).toMatch(
      /resolveLoginDestination\(\s*client,\s*data\.session\.user\.id,\s*\{/,
    );
    expect(callback).toContain('preferClient: clientAudience');
    expect(callback).toContain('new URL(destination, origin)');
    expect(ownerLogin).toContain('resolveLoginDestination(db, data.user.id)');
    expect(login).toMatch(
      /resolveLoginDestination\(db,\s*data\.user\.id,\s*\{\s*preferClient:\s*true,?\s*\}\)/,
    );
    expect(signIn).toContain("form.get('loginAudience') === 'client'");
    expect(landing).toContain("'client_portal_projects'");
    expect(landing).toContain("'organization_memberships'");
    expect(landing).toContain(".eq('user_id', authenticatedUserId)");
    expect(signIn).toContain('signedIn.user.id');
    expect(form).toContain('name="loginAudience" value="client"');
    expect(form).toContain('state.clientPortal');
    expect(callback).toContain('publicAuthOrigin(request.url)');
    expect(callback).not.toContain('url.origin');
  });
});
