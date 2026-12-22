import { endSession } from '@business-os/auth/actions';
import { activeOrganization } from '@business-os/auth/server';
import {
  privateHeaders as headers,
  validSameOrigin,
} from '@/lib/whatsapp-cloud';
export async function POST(request: Request) {
  const deny = () => Response.json({}, { status: 403, headers });
  if (!validSameOrigin(request)) return deny();
  const context = await activeOrganization();
  if (
    !context ||
    request.headers.get('X-Workspace-Scope') !==
      context.userId + ':' + context.organizationId
  )
    return deny();
  await endSession();
  return Response.json({ signedOut: true }, { headers });
}
