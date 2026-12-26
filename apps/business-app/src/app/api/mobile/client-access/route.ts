import { activeOrganization } from '@business-os/auth/server';
import { z } from 'zod';
import {
  privateHeaders as headers,
  validSameOrigin,
} from '../../../../lib/whatsapp-cloud';
import { setClientProjectAccess } from '../../../dashboard/customers/[id]/client-access-actions';
import { loadProjectClientAccess } from '../../../dashboard/projects/project-client-access-data';

const command = z.strictObject({
  requestId: z.uuid(),
  customerId: z.uuid(),
  projectId: z.uuid(),
  email: z.email().max(254),
  active: z.boolean(),
});

export async function POST(request: Request) {
  const deny = (status: number) => Response.json({}, { status, headers });
  if (!validSameOrigin(request)) return deny(403);
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim() !==
    'application/json'
  )
    return deny(415);
  const scope = request.headers.get('X-Workspace-Scope');
  const context = await activeOrganization();
  if (
    !context ||
    !scope ||
    scope !== context.userId + ':' + context.organizationId
  )
    return deny(403);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return deny(400);
  const { requestId, ...input } = parsed.data;
  input.email = input.email.toLowerCase();
  const current = await loadProjectClientAccess({
    projectId: input.projectId,
    customerId: input.customerId,
    organizationId: context.organizationId,
  });
  if (!current || current.customerId !== input.customerId) return deny(403);
  if (
    input.active &&
    !current.projects.some((project) => project.id === input.projectId)
  )
    return deny(403);
  if (
    !input.active &&
    !current.existing.some(
      (entry) =>
        entry.active &&
        entry.project_id === input.projectId &&
        entry.email.toLowerCase() === input.email,
    )
  )
    return deny(409);
  // Never enqueue an access change. The canonical RPC rechecks authority.
  const result = await setClientProjectAccess(input, scope);
  if (!result.ok) return deny(409);
  return Response.json(
    { requestId, ...input, ok: true, message: result.message },
    { headers },
  );
}
