import 'server-only';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import { androidDeviceRegistration } from './android-device-registration';
import {
  readUniversalJsonBody,
  UniversalBodyError,
} from './universal-json-body';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from './universal-request';
import { whatsappAccessForClient } from './whatsapp-access';

export const ANDROID_REGISTRATION_MAX_BYTES = 8192;
const input = z
  .object({
    version: z.literal(1),
    requestId: z.uuid(),
    scope: z.object({ userId: z.uuid(), organizationId: z.uuid() }).strict(),
    action: z.enum(['subscribe', 'unsubscribe', 'status']),
    device: z
      .object({
        platform: z.literal('android'),
        provider: z.literal('fcm'),
        token: z
          .string()
          .min(20)
          .max(4096)
          .regex(/^[A-Za-z0-9:_-]+$/),
      })
      .strict(),
  })
  .strict();

/** This registration grants no message, call or workspace access. WhatsApp
 * delivery checks current recipients; metadata-free CRM refresh hints require
 * a later authenticated read before display. No token is returned.
 */
export async function universalAndroidRegistration(request: Request) {
  try {
    requireUniversalStaging();
    universalQuery(request, []);
    const parsed = input.safeParse(
      await readUniversalJsonBody(request, ANDROID_REGISTRATION_MAX_BYTES),
    );
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const value = parsed.data;
    const services = await universalServices(request);
    if (services.user.id !== value.scope.userId)
      throw new DomainError('FORBIDDEN');
    await universalOrganization(services, value.scope.organizationId);
    const access = await whatsappAccessForClient(
      services.client,
      value.scope.organizationId,
    ).catch(() => null);
    if (!access?.manager && !access?.line) {
      // Preserve the legacy alternative: current CRM permission AND entitlement.
      await services.authorization.requirePermission(
        value.scope.organizationId,
        'lead.view',
        { moduleKey: 'crm' },
      );
    }
    const result = await androidDeviceRegistration(
      value.action,
      value.device.token,
      value.scope,
      'scope-bound',
    );
    if (result.status !== 200)
      return universalJson(
        {
          error:
            result.status === 409 ? 'REGISTRATION_CONFLICT' : 'UNAVAILABLE',
        },
        result.status,
      );
    return universalJson({
      version: 1,
      requestId: value.requestId,
      scope: value.scope,
      action: value.action,
      subscribed: result.body.subscribed,
    });
  } catch (error) {
    if (error instanceof UniversalBodyError)
      return universalJson({ error: error.code }, error.status);
    return universalFailure(error);
  }
}
