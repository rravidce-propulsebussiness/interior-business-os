import 'server-only';
import { serverServices } from '@business-os/auth/server';
import { DomainError } from '@business-os/shared';
import { z } from 'zod';

const schema = z.object({
  manager: z.boolean(),
  line: z.uuid().nullable(),
  roles: z
    .array(
      z.object({ id: z.uuid(), name: z.string(), line: z.uuid().nullable() }),
    )
    .nullable(),
});

export async function whatsappAccess(organizationId: string) {
  const { client } = await serverServices();
  const result = await client.rpc('whatsapp_access', { p_org: organizationId });
  const access = schema.safeParse(result.data);
  if (result.error || !access.success) throw new DomainError('FORBIDDEN');
  return access.data;
}
export async function requireWhatsAppManager(organizationId: string) {
  if (!(await whatsappAccess(organizationId)).manager)
    throw new DomainError('FORBIDDEN');
}
