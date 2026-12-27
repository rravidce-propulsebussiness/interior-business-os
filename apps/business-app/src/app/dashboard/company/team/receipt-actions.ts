'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import type { Json } from '@business-os/database';

const uuid = z.uuid();
const roleKey = z.string().regex(/^[a-z][a-z0-9_]*$/);

const teamAdminPayloadSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('invite_member'),
      input: z
        .object({
          user_id: uuid,
          branch_id: uuid.optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('set_membership_status'),
      input: z
        .object({
          membership_id: uuid,
          status: z.enum(['active', 'suspended', 'revoked']),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('set_member_role'),
      input: z
        .object({
          membership_id: uuid,
          role_id: uuid,
          branch_id: uuid.optional(),
          remove: z.boolean().default(false),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('save_role'),
      input: z
        .object({
          id: uuid.optional(),
          key: roleKey,
          name: z.string().trim().min(1).max(100),
          permissions: z.array(z.string().min(1).max(80)).max(200),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('invitation_revoke'),
      input: z.object({ invitation_id: uuid }).strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('invitation_resend'),
      input: z.object({ invitation_id: uuid }).strict(),
    })
    .strict(),
]);

export type TeamAdminCommand = z.infer<typeof teamAdminPayloadSchema>;
export type TeamAdminReceiptResult = {
  ok: boolean;
  action?: TeamAdminCommand['action'];
  submissionId?: string;
  receipt?: Json;
  message: string;
};

const refreshTeam = () => {
  revalidatePath('/dashboard/company/team');
  revalidatePath('/dashboard');
};

const failure = (error: unknown, fallback: string): TeamAdminReceiptResult => ({
  ok: false,
  message:
    error instanceof z.ZodError
      ? (error.issues[0]?.message ?? fallback)
      : error instanceof Error
        ? error.message.slice(0, 240)
        : fallback,
});

/**
 * Idempotent canonical commit for team membership, role, and invitation
 * revoke/resend operations. One-time plaintext invitation code creation is
 * intentionally excluded so invite codes are never stored in receipts.
 */
export async function commitTeamAdmin(
  command: unknown,
  submissionId: string,
): Promise<TeamAdminReceiptResult> {
  try {
    const parsed = teamAdminPayloadSchema.parse(command);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { data, error } = await services.client.rpc('team_admin_commit', {
      p_org: org.organizationId,
      p_action: parsed.action,
      p_input: parsed.input as Json,
      p_submission: submission,
    });
    if (error) throw new Error(error.message);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Team administration receipt was not confirmed.');
    }
    refreshTeam();
    return {
      ok: true,
      action: parsed.action,
      submissionId: submission,
      receipt: data,
      message: 'Team administration change confirmed.',
    };
  } catch (error) {
    return failure(error, 'Team administration change failed.');
  }
}

/** Read-only exact receipt lookup for a prior team administration submission. */
export async function lookupTeamAdminReceipt(
  command: unknown,
  submissionId: string,
): Promise<TeamAdminReceiptResult> {
  try {
    const parsed = teamAdminPayloadSchema.parse(command);
    const submission = uuid.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { data, error } = await services.client.rpc(
      'team_admin_receipt_read',
      {
        p_org: org.organizationId,
        p_action: parsed.action,
        p_input: parsed.input as Json,
        p_submission: submission,
      },
    );
    if (error) throw new Error(error.message);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {
        ok: false,
        message: 'No confirmed team administration receipt found.',
      };
    }
    return {
      ok: true,
      action: parsed.action,
      submissionId: submission,
      receipt: data,
      message: 'Team administration receipt confirmed.',
    };
  } catch (error) {
    return failure(error, 'Unable to verify team administration receipt.');
  }
}
