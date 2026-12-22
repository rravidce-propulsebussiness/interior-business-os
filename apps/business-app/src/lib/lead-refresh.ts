import 'server-only';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import {
  androidPushAccessToken,
  androidPushCredentials,
} from './android-push-config';

// A wake-up carries no lead, tenant, user or link. Only a fresh authenticated
// CRM query on the phone can decide whether to show a notification.
export async function refreshLeadDevices(org: string) {
  try {
    const config = androidPushCredentials();
    if (!config) return;
    const db = createOwnerProvisioningDatabase();
    const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
    let access: string | null = null;
    for (let start = 0; ; start += 250) {
      const { data, error } = await db
        .from('android_push_devices')
        .select('token')
        .eq('organization_id', org)
        .gte('updated_at', cutoff)
        .order('token')
        .range(start, start + 249);
      if (error || !data?.length) return;
      access ??= await androidPushAccessToken(config);
      if (!access) return;
      for (let i = 0; i < data.length; i += 20) {
        const results = await Promise.allSettled(
          data.slice(i, i + 20).map(({ token }) =>
            fetch(
              'https://fcm.googleapis.com/v1/projects/' +
                config.projectId +
                '/messages:send',
              {
                method: 'POST',
                cache: 'no-store',
                signal: AbortSignal.timeout(5000),
                headers: {
                  Authorization: 'Bearer ' + access,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  message: {
                    token,
                    data: { kind: 'workspace_refresh' },
                    android: {
                      priority: 'HIGH',
                      collapse_key: 'workspace_refresh',
                      ttl: '86400s',
                    },
                  },
                }),
              },
            ),
          ),
        );
        if (results.some((r) => r.status === 'rejected' || !r.value.ok))
          console.warn('mobile.refresh_deferred');
      }
      if (data.length < 250) return;
    }
  } catch {
    console.warn('mobile.refresh_deferred');
  }
}
