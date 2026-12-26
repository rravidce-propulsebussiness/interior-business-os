import { DomainError } from '@business-os/shared';
import { z } from 'zod';
import {
  requireUniversalStaging,
  universalDatabaseResult,
  universalFailure,
  universalJson,
  universalOrganization,
  universalQuery,
  universalServices,
  universalStagingOrganizations,
} from '../../../../lib/universal-request';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const input = z
  .object({
    organizationId: z.uuid().optional(),
    cursor: z.string().min(1).max(512).optional(),
  })
  .strict();
const cursorInput = z
  .object({ version: z.literal(1), userId: z.uuid(), afterId: z.uuid() })
  .strict();
const pageSize = 50;

export async function GET(request: Request) {
  try {
    requireUniversalStaging();
    const parsed = input.safeParse(
      universalQuery(request, ['organizationId', 'cursor']),
    );
    if (!parsed.success) throw new DomainError('VALIDATION_FAILED');
    const services = await universalServices(request);
    const { client, user } = services;
    const stagingOrganizations = universalStagingOrganizations();
    let afterId: string | null = null;
    if (parsed.data.cursor) {
      try {
        if (!/^[A-Za-z0-9_-]+$/.test(parsed.data.cursor)) throw new Error();
        const decoded = cursorInput.parse(
          JSON.parse(
            Buffer.from(parsed.data.cursor, 'base64url').toString('utf8'),
          ),
        );
        if (decoded.userId !== user.id) throw new Error();
        afterId = decoded.afterId;
      } catch {
        throw new DomainError('VALIDATION_FAILED');
      }
    }
    const activeContext = parsed.data.organizationId
      ? await universalOrganization(services, parsed.data.organizationId)
      : null;
    let query = client
      .from('organization_memberships')
      .select('id,organization_id,user_id,status')
      .eq('user_id', user.id)
      .eq('status', 'active')
      .in('organization_id', stagingOrganizations)
      .order('organization_id', { ascending: true })
      .limit(pageSize + 1);
    if (afterId) query = query.gt('organization_id', afterId);
    const memberships = universalDatabaseResult(await query);
    if (
      memberships.some(
        (row) =>
          row.user_id !== user.id ||
          row.status !== 'active' ||
          !stagingOrganizations.includes(row.organization_id),
      )
    )
      throw new DomainError('INTERNAL_ERROR');
    const hasMore = memberships.length > pageSize;
    const page = memberships.slice(0, pageSize);
    const ids = page.map((row) => row.organization_id);
    const organizations = ids.length
      ? universalDatabaseResult(
          await client
            .from('organizations')
            .select('id,name,slug,status')
            .in('id', ids)
            .order('name', { ascending: true }),
        )
      : [];
    if (organizations.some((row) => !ids.includes(row.id)))
      throw new DomainError('INTERNAL_ERROR');
    const last = page.at(-1);
    return universalJson({
      version: 1,
      user,
      organizations: organizations.map((organization) => ({
        ...organization,
        membershipId: page.find(
          (membership) => membership.organization_id === organization.id,
        )!.id,
      })),
      pagination: {
        hasMore,
        nextCursor:
          hasMore && last
            ? Buffer.from(
                JSON.stringify({
                  version: 1,
                  userId: user.id,
                  afterId: last.organization_id,
                }),
              ).toString('base64url')
            : null,
      },
      activeContext,
    });
  } catch (error) {
    return universalFailure(error);
  }
}
