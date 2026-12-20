import { automationServices } from '../automations/service';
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
  const services = await automationServices('automation.view', true);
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
  const connections = error ? [] : (data ?? []);
  const settingsPanel = (
    <div className="space-y-5">
      <WhatsAppSetup
        key={services.context.organizationId}
        organizationId={services.context.organizationId}
        workspaceName={workspace?.name ?? 'this company'}
        configured={configured}
        appId={process.env.META_APP_ID ?? ''}
        configurationId={process.env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? ''}
        graphApiVersion={process.env.META_GRAPH_API_VERSION ?? ''}
        canManage={services.context.grants.some(
          (grant) => grant.permission === 'automation.manage',
        )}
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
      {canUseMetaTestSender && (
        <WhatsAppTestSender
          configured={Boolean(
            process.env.WHATSAPP_TEST_PHONE_NUMBER_ID &&
            process.env.WHATSAPP_TEST_ACCESS_TOKEN &&
            process.env.WHATSAPP_TEST_RECIPIENTS &&
            process.env.META_GRAPH_API_VERSION,
          )}
        />
      )}
    </div>
  );

  return (
    <main id="main-content" tabIndex={-1}>
      <WhatsAppHub
        key={services.context.organizationId}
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
        canManage={services.context.grants.some(
          (grant) => grant.permission === 'automation.manage',
        )}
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
