import { createHash } from 'node:crypto';
import { z } from 'zod';
import { serverServices } from '@business-os/auth/server';
import { GET as readMedia } from '../../../dashboard/projects/[id]/site/media/[mediaId]/route';

// Called only after the editor route has checked the owner and fetched an
// exact round receipt. Never upload an image while reconciling a lost reply.
export async function confirmCuringPhoto(
  request: Request,
  org: string,
  input: unknown,
  result: unknown,
  expected: string,
) {
  try {
    const { projectId, values } = z
      .object({
        operation: z.literal('curing'),
        projectId: z.uuid(),
        values: z.object({
          plan_id: z.uuid(),
          round_at: z.iso.datetime({ offset: true }),
        }),
      })
      .parse(input);
    const receipt = z
      .object({
        ok: z.literal(true),
        operation: z.literal('curing'),
        projectId: z.uuid(),
        id: z.uuid(),
      })
      .parse(result);
    if (receipt.projectId !== projectId) return false;
    const instant = Date.parse(values.round_at);
    // Include both neighbouring dates for the project's calendar zone.
    const day = (offset: number) =>
      new Date(instant + offset * 86400000).toISOString().slice(0, 10);
    const { client, authorization } = await serverServices();
    await authorization.requireAuthenticatedUser();
    const { data, error } = await client.rpc(
      'project_curing_read' as never,
      {
        p_org: org,
        p_project: projectId,
        p_from: day(-1),
        p_to: day(1),
      } as never,
    );
    if (error) return false;
    const { rounds } = z
      .object({ rounds: z.array(z.record(z.string(), z.unknown())) })
      .parse(data);
    const matches = rounds.filter((r) => r.gate_id === receipt.id);
    const round = matches[0];
    if (
      matches.length !== 1 ||
      !round ||
      round.plan_id !== values.plan_id ||
      round.recorded_by_me !== true ||
      round.has_photo !== true ||
      typeof round.round_at !== 'string' ||
      Date.parse(round.round_at) !== instant
    )
      return false;
    const mediaId = z.uuid().parse(round.photo_id);
    const response = await readMedia(request, {
      params: Promise.resolve({ id: projectId, mediaId }),
    });
    if (
      response.status !== 200 ||
      !['image/jpeg', 'image/png', 'image/webp'].includes(
        response.headers.get('content-type') ?? '',
      )
    )
      return false;
    const bytes = Buffer.from(await response.arrayBuffer());
    return (
      bytes.length > 0 &&
      bytes.length <= 8388608 &&
      createHash('sha256').update(bytes).digest('hex') === expected
    );
  } catch {
    return false;
  }
}
