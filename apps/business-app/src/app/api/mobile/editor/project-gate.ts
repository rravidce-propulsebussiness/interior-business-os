import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import { retainedRawString } from '../../../../lib/retained-raw-text';
import {
  PROJECT_GATE_KINDS,
  projectGateDescriptionLength,
  projectGateInputFits,
  type ProjectGateReceipt,
} from '../../../dashboard/projects/project-gate-types';

const command = z
  .object({
    operation: z.literal('gate_add'),
    projectId: z.uuid(),
    target: z.object({}).strict(),
    values: z
      .object({
        kind: z.enum(PROJECT_GATE_KINDS),
        // Validate the canonical description without changing the retained input.
        description: retainedRawString(16000).refine((value) => {
          const length = projectGateDescriptionLength(value);
          return length >= 3 && length <= 1500;
        }),
        notes: retainedRawString(16000).refine(
          (value) => Array.from(value).length <= 3000,
        ),
      })
      .strict()
      .refine(projectGateInputFits),
  })
  .strict();
const receipt = z
  .object({
    id: z.uuid(),
    action: z.literal('gate_add'),
  })
  .strict();
type Result = ProjectGateReceipt | { ok: false; message: string };

/** The receipt lookup has its own fixed RPC and never invokes a writer.
 * The server binds the originating actor, original UUID and exact raw input. */
export async function deliverProjectGate(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<Result> {
  try {
    const parsed = command.parse(input);
    const submission = z.uuid().parse(submissionId);
    const readOnly = z.boolean().parse(lookup);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Select an active company');
    const response = await services.client.rpc(
      readOnly ? 'project_site_gate_receipt_read' : 'project_site_gate_commit',
      {
        p_org: active.organizationId,
        p_project: parsed.projectId,
        p_kind: parsed.values.kind,
        p_description: parsed.values.description,
        p_notes: parsed.values.notes,
        p_submission: submission,
      },
    );
    if (response.error) throw new Error(response.error.message);
    if (readOnly && response.data === null)
      return {
        ok: false,
        message:
          'No receipt has been confirmed for this original gate entry. Its saved copy remains held.',
      };
    const accepted = receipt.safeParse(response.data);
    if (!accepted.success)
      return {
        ok: false,
        message:
          'This gate entry could not be confirmed. Its saved copy remains held.',
      };
    // The committed receipt survives a later cache invalidation failure.
    try {
      for (const suffix of ['', '/labour', '/site'])
        revalidatePath('/dashboard/projects/' + parsed.projectId + suffix);
    } catch {
      // A later authorized project read refreshes the visible register.
    }
    return {
      ok: true,
      operation: 'gate_add',
      projectId: parsed.projectId,
      entryId: accepted.data.id,
      submissionId: submission,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof z.ZodError
          ? 'Check the gate entry kind, description and notes.'
          : error instanceof Error
            ? error.message.slice(0, 220)
            : 'Unable to confirm the gate entry.',
    };
  }
}
