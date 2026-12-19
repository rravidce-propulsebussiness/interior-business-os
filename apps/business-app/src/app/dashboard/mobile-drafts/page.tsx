import { activeOrganization, pageServices } from '@business-os/auth/server';
import { redirect } from 'next/navigation';
import { ownerWorkspaceNavigation } from '../owner-workspace-navigation';
import { OwnerShell } from '../owner-shell';
import { template } from '@/lib/mobile-fields';
import { DraftEditor } from './editor';
export const dynamic = 'force-dynamic';
export default async function MobileDrafts() {
  const { client, user } = await pageServices();
  const ctx = await activeOrganization();
  if (!ctx) redirect('/dashboard');
  const menu = ownerWorkspaceNavigation(ctx);
  const [drafts, org] = await Promise.all([
    client
      .from('mobile_workspace_drafts')
      .select('id,version,module,fields,updated_at')
      .eq('organization_id', ctx.organizationId)
      .eq('user_id', ctx.userId)
      .order('updated_at', { ascending: false })
      .limit(150),
    client
      .from('organizations')
      .select('name')
      .eq('id', ctx.organizationId)
      .maybeSingle(),
  ]);
  const rows =
    drafts.data?.filter((d) => menu.some((m) => m.label === d.module)) ?? [];
  return (
    <OwnerShell
      navigation={menu}
      companyName={org.data?.name ?? 'Business OS'}
      accountLabel={user.email ?? 'My account'}
      accountEmail={user.email ?? ''}
      planLabel=""
      search=""
      notificationsEnabled={false}
    >
      <main style={{ maxWidth: 780, margin: '24px auto', padding: 16 }}>
        <h1>Mobile drafts</h1>
        <p>
          Private to your account in this company. Changes appear on your phone
          after sync. Saving a draft does not submit it.
        </p>
        {drafts.error ? (
          <p role="alert">Could not load your drafts. Refresh to try again.</p>
        ) : !rows.length ? (
          <p>No synced drafts yet.</p>
        ) : null}
        {rows.map((d) => {
          const fields = d.fields;
          if (!fields || typeof fields !== 'object' || Array.isArray(fields))
            return null;
          const entries = template(d.module).map(
            (k) => [k, typeof fields[k] === 'string' ? fields[k] : ''] as const,
          );
          return (
            <DraftEditor
              key={d.id}
              scope={ctx.userId + ':' + ctx.organizationId}
              section={d.module}
              id={d.id}
              version={d.version}
              fields={Object.fromEntries(entries)}
            />
          );
        })}
      </main>
    </OwnerShell>
  );
}
