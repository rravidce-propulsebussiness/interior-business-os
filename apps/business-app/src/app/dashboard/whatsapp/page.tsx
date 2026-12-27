import { DomainError } from '@business-os/shared';
import { whatsappContext } from '@/lib/whatsapp-cloud';
import { RoleLines } from './role-lines';
import { WhatsAppSetup } from './setup';
import { WhatsAppHub } from './hub';
import { WhatsAppTestSender } from './test-sender';
import { serverServices } from '@business-os/auth/server';

export const dynamic = 'force-dynamic';

export default async function WhatsAppPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    connectionId?: string;
    contactId?: string;
    waId?: string;
  }>;
}) {
  const query = await searchParams;
  const services = await whatsappContext('automation.view').catch(
    (error: unknown) => {
      if (error instanceof DomainError && error.code === 'FORBIDDEN')
        return null;
      throw error;
    },
  );
  if (!services)
    return (
      <main id="main-content" tabIndex={-1} className="p-6">
        <h2>WhatsApp access</h2>
        <p>
          Ask your workspace owner to check the number assigned to your role.
        </p>
      </main>
    );
  const [{ data: workspace }, { data, error }, canUseMetaTestSender] =
    await Promise.all([
      services.client
        .from('organizations')
        .select('name')
        .eq('id', services.context.organizationId)
        .maybeSingle(),
      services.client
        .from('whatsapp_business_connections')
        .select(
          'id,waba_id,business_name,phone_number_id,display_phone_number,verified_name,status,last_connected_at',
        )
        .eq('organization_id', services.context.organizationId)
        .order('created_at', { ascending: false }),
      serverServices()
        .then(({ authorization }) =>
          authorization.requirePlatformRole('platform_super_admin'),
        )
        .then(() => true)
        .catch(() => false),
    ]);

  const configured = Boolean(
    process.env.META_APP_ID &&
    process.env.META_EMBEDDED_SIGNUP_CONFIG_ID &&
    process.env.META_GRAPH_API_VERSION,
  );
  const connections = error
    ? []
    : (data ?? []).filter(
        (connection) =>
          services.access.manager || connection.id === services.access.line,
      );
  const settingsPanel = services.access.manager ? (
    <div className="space-y-5">
      <WhatsAppSetup
        key={services.context.organizationId}
        organizationId={services.context.organizationId}
        workspaceName={workspace?.name ?? 'this company'}
        configured={configured}
        appId={process.env.META_APP_ID ?? ''}
        configurationId={process.env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? ''}
        graphApiVersion={process.env.META_GRAPH_API_VERSION ?? ''}
        canManage
        initialMessage={
          error ? 'WhatsApp connection status is temporarily unavailable.' : ''
        }
        connections={connections
          .filter((connection) => connection.status === 'connected')
          .map((connection) => ({
            id: connection.id,
            businessName: connection.business_name,
            wabaId: connection.waba_id,
            phoneNumberId: connection.phone_number_id,
            displayPhoneNumber: connection.display_phone_number,
            verifiedName: connection.verified_name,
            status: connection.status,
            lastConnectedAt: connection.last_connected_at,
          }))}
      />
      <RoleLines
        org={services.organizationId}
        roles={services.access.roles ?? []}
        lines={connections
          .filter((c) => c.status === 'connected')
          .map((c) => ({
            id: c.id,
            phone: c.display_phone_number || c.phone_number_id,
          }))}
      />
      {canUseMetaTestSender && (
        <details className="wa-pref">
          <summary>Developer tools</summary>
          <WhatsAppTestSender
            configured={Boolean(
              process.env.WHATSAPP_TEST_PHONE_NUMBER_ID &&
              process.env.WHATSAPP_TEST_ACCESS_TOKEN &&
              process.env.WHATSAPP_TEST_RECIPIENTS &&
              process.env.META_GRAPH_API_VERSION,
            )}
          />
        </details>
      )}
    </div>
  ) : null;

  return (
    <main id="main-content" tabIndex={-1}>
      <WhatsAppHub
        key={
          services.organizationId +
          services.userId +
          (services.access.line ?? connections.map((c) => c.id).join())
        }
        cacheScope={JSON.stringify([
          services.context.organizationId,
          services.context.userId,
        ])}
        initialContactId={
          typeof query.contactId === 'string' ? query.contactId : ''
        }
        initialConnectionId={query.connectionId ?? ''}
        initialWaId={
          typeof query.waId === 'string' &&
          /^[1-9][0-9]{7,14}$/.test(query.waId)
            ? query.waId
            : ''
        }
        initialTab={
          query.tab === 'settings'
            ? 'settings'
            : query.tab === 'calling'
              ? 'calling'
              : query.tab === 'automations'
                ? 'automations'
                : 'inbox'
        }
        canManage
        canManageAccounts={services.access.manager}
        settingsPanel={settingsPanel}
        connections={connections.map((connection) => ({
          id: connection.id,
          name:
            connection.business_name ||
            connection.verified_name ||
            'WhatsApp Business',
          phone: connection.display_phone_number || connection.phone_number_id,
          status: connection.status,
        }))}
      />
    </main>
  );
}
