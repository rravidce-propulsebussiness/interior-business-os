import { z } from 'zod';
import { DomainError } from '@business-os/shared';
import {
  loadUniversalDirectory,
  universalEntitySchema,
} from '../../../../lib/universal-directory';
import {
  requireUniversalStaging,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
} from '../../../../lib/universal-request';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const input = z
  .object({
    organizationId: z.uuid(),
    entity: universalEntitySchema,
    pageSize: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .transform(Number)
      .pipe(z.number().int().min(1).max(100))
      .default(50),
    cursor: z.string().min(1).max(1024).optional(),
  })
  .strict();

export async function GET(request: Request) {
  try {
    requireUniversalStaging();
    const parsed = input.safeParse(
      universalQuery(request, [
        'organizationId',
        'entity',
        'pageSize',
        'cursor',
      ]),
    );
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const services = await universalServices(request);
    const context = await universalOrganization(
      services,
      parsed.data.organizationId,
    );
    return universalJson(
      await loadUniversalDirectory(
        services,
        context,
        parsed.data.entity,
        parsed.data.pageSize,
        parsed.data.cursor,
      ),
    );
  } catch (error) {
    return universalFailure(error);
  }
}
