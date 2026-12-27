import 'server-only';
import { createOwnerProvisioningDatabase } from '@business-os/database/server';
import { androidPushCredentials } from '@/lib/android-push-config';

export type AndroidRegistrationAction = 'subscribe' | 'unsubscribe' | 'status';
type Scope = Readonly<{ userId: string; organizationId: string }>;
type Result = Readonly<{
  status: number;
  body: {
    configured?: boolean;
    subscribed: boolean;
    mobileScope?: string;
  };
}>;

/** Server-only canonical registry operations. Every caller must establish fresh
 * WhatsApp-line/manager or CRM read eligibility before invoking this writer.
 * Staging cannot transfer a globally unique token out of another account/org.
 */
export async function androidDeviceRegistration(
  action: AndroidRegistrationAction,
  token: string,
  scope: Scope,
  policy: 'legacy' | 'scope-bound',
): Promise<Result> {
  const { userId, organizationId } = scope;
  const mobileScope = userId + ':' + organizationId;
  const database = createOwnerProvisioningDatabase();
  if (action === 'unsubscribe') {
    let query = database
      .from('android_push_devices')
      .delete()
      .eq('token', token)
      .eq('user_id', userId);
    if (policy === 'scope-bound')
      query = query.eq('organization_id', organizationId);
    const result = await query;
    if (result.error) throw new Error('ANDROID_PUSH_DELETE_FAILED');
    return { status: 200, body: { subscribed: false, mobileScope } };
  }
  if (!androidPushCredentials())
    return { status: 503, body: { configured: false, subscribed: false } };
  if (action === 'status') {
    const result = await database
      .from('android_push_devices')
      .select('token')
      .eq('token', token)
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .maybeSingle();
    if (result.error) throw new Error('ANDROID_PUSH_STATUS_FAILED');
    return {
      status: 200,
      body: { configured: true, subscribed: Boolean(result.data), mobileScope },
    };
  }
  const result = await database.from('android_push_devices').upsert(
    {
      token,
      organization_id: organizationId,
      user_id: userId,
      updated_at: new Date().toISOString(),
    },
    policy === 'scope-bound'
      ? { onConflict: 'token', ignoreDuplicates: true }
      : { onConflict: 'token' },
  );
  if (result.error) throw new Error('ANDROID_PUSH_SAVE_FAILED');
  if (policy === 'scope-bound') {
    // Insert-if-absent above cannot overwrite a foreign token. This conditional
    // refresh also remains scoped if a legacy caller changes ownership meanwhile.
    const refreshed = await database
      .from('android_push_devices')
      .update({ updated_at: new Date().toISOString() })
      .eq('token', token)
      .eq('organization_id', organizationId)
      .eq('user_id', userId)
      .select('token')
      .maybeSingle();
    if (refreshed.error) throw new Error('ANDROID_PUSH_SAVE_FAILED');
    if (!refreshed.data) return { status: 409, body: { subscribed: false } };
  }
  return {
    status: 200,
    body: { configured: true, subscribed: true, mobileScope },
  };
}
