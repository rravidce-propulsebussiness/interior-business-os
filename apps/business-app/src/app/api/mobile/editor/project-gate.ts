import { revalidatePath } from 'next/cache';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import { z } from 'zod';
import { retainedRawString } from '../../../../lib/retained-raw-text';
import {
  PROJECT_GATE_KINDS,
  projectGateDescriptionLength,
  projectGateInputFits,
  type ProjectGateReceipt,
} from '@business-os/core/project-gate';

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

type Prepared = {
  command: z.infer<typeof command>;
  submission: string;
  readOnly: boolean;
};

/** A request must obtain this client and organization from its own verified
 * authentication boundary. No ambient cookie context is read by the executor. */
export type ProjectGateAuthority = {
  client: Pick<Awaited<ReturnType<typeof serverServices>>['client'], 'rpc'>;
  organizationId: string;
};

export class ProjectGateRpcError extends Error {
  readonly code: string | undefined;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ProjectGateRpcError';
    this.code = code;
  }
}

function prepare(
  input: unknown,
  submissionId: string,
  lookup: boolean,
): Prepared {
  return {
    command: command.parse(input),
    submission: z.uuid().parse(submissionId),
    readOnly: z.boolean().parse(lookup),
  };
}

async function execute(
  original: Prepared,
  authority: ProjectGateAuthority,
): Promise<ProjectGateReceipt | null> {
  const { command: parsed, submission, readOnly } = original;
  const response = await authority.client.rpc(
    readOnly ? 'project_site_gate_receipt_read' : 'project_site_gate_commit',
    {
      p_org: authority.organizationId,
      p_project: parsed.projectId,
      p_kind: parsed.values.kind,
      p_description: parsed.values.description,
      p_notes: parsed.values.notes,
      p_submission: submission,
    },
  );
  if (response.error)
    throw new ProjectGateRpcError(response.error.message, response.error.code);
  if (readOnly && response.data === null) return null;
  const accepted = receipt.safeParse(response.data);
  if (!accepted.success)
    throw new Error(
      'This gate entry could not be confirmed. Its saved copy remains held.',
    );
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
}

/** Reuse the canonical validation and fixed RPC pair with an explicitly
 * authenticated caller. A missing read receipt is not proof of non-commit. */
export async function executeProjectGateInContext(
  input: unknown,
  submissionId: string,
  authority: ProjectGateAuthority,
  lookup = false,
): Promise<ProjectGateReceipt | null> {
  return execute(prepare(input, submissionId, lookup), authority);
}

/** The receipt lookup has its own fixed RPC and never invokes a writer.
 * The server binds the originating actor, original UUID and exact raw input. */
export async function deliverProjectGate(
  input: unknown,
  submissionId: string,
  lookup = false,
): Promise<Result> {
  try {
    // Preserve validation before cookie/service access for existing callers.
    const original = prepare(input, submissionId, lookup);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Select an active company');
    return (
      (await execute(original, {
        client: services.client,
        organizationId: active.organizationId,
      })) ?? {
        ok: false,
        message:
          'No receipt has been confirmed for this original gate entry. Its saved copy remains held.',
      }
    );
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
