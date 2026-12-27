'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { activeOrganization, serverServices } from '@business-os/auth/server';
import type { Json } from '@business-os/database';
import { savedStagePaymentPlan } from '@business-os/core/quotation-payment-plan';

type Result = { saved: boolean; message: string; eventId?: string };
const id = z.uuid();
const agreementActionSchema = z.enum([
  'record_signed_pdf',
  'owner_exception',
  'revoke',
]);
const agreementInputSchema = z.record(z.string(), z.unknown());
const messageFor = (error: unknown): Result => ({
  saved: false,
  message:
    error instanceof Error
      ? error.message.slice(0, 240)
      : 'Agreement operation failed.',
});
async function call(
  projectId: string,
  contractId: string,
  action: 'record_signed_pdf' | 'owner_exception' | 'revoke',
  input: {
    [key: string]: string;
  },
  submissionId?: string,
): Promise<Result> {
  try {
    id.parse(projectId);
    id.parse(contractId);
    const submission =
      submissionId === undefined ? undefined : id.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const result = submission
      ? await services.client.rpc('project_agreement_commit', {
          p_org: org.organizationId,
          p_project: projectId,
          p_contract: contractId,
          p_action: action,
          p_input: input,
          p_submission: submission,
        })
      : await services.client.rpc('project_agreement_command', {
          p_organization_id: org.organizationId,
          p_project_id: projectId,
          p_contract_id: contractId,
          p_action: action,
          p_input: input,
        });
    if (result.error) throw new Error(result.error.message);
    const eventId =
      submission &&
      result.data &&
      typeof result.data === 'object' &&
      typeof (result.data as { event_id?: unknown }).event_id === 'string'
        ? (result.data as { event_id: string }).event_id
        : undefined;
    for (const path of [
      '/dashboard/projects/' + projectId,
      '/dashboard/projects/' + projectId + '/documents',
      '/dashboard/projects/' + projectId + '/site',
      '/dashboard/projects/' + projectId + '/timeline',
      '/dashboard/projects/' + projectId + '/milestones',
    ])
      revalidatePath(path);
    return {
      saved: true,
      ...(eventId ? { eventId } : {}),
      message: 'Agreement record saved. The contract history is preserved.',
    };
  } catch (error) {
    return messageFor(error);
  }
}
export async function recordSignedAgreement(
  projectId: string,
  contractId: string,
  form: FormData,
  submissionId?: string,
): Promise<Result> {
  try {
    const mediaId = id.parse(form.get('media_id'));
    const note = z.string().trim().min(12).max(3000).parse(form.get('note'));
    return await call(
      projectId,
      contractId,
      'record_signed_pdf',
      {
        media_id: mediaId,
        note,
      },
      submissionId,
    );
  } catch (error) {
    return messageFor(error);
  }
}
export async function createAgreementException(
  projectId: string,
  contractId: string,
  form: FormData,
  submissionId?: string,
): Promise<Result & { uploaded?: boolean; mediaId?: string }> {
  let uploaded = false;
  let mediaId: string | undefined;
  try {
    id.parse(projectId);
    id.parse(contractId);
    const submission =
      submissionId === undefined ? undefined : id.parse(submissionId);
    const reason = z
      .string()
      .trim()
      .min(30)
      .max(3000)
      .parse(form.get('reason'));
    let reference = z
      .string()
      .trim()
      .min(8)
      .max(1000)
      .parse(form.get('reference'));
    const file = form.get('file');
    const hasFile = file instanceof File && file.size > 0;
    const existingMediaId = String(form.get('media_id') ?? '').trim();
    if (hasFile && existingMediaId) {
      throw new Error('Choose a scanned PDF or keep the already uploaded PDF.');
    }

    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Choose an active company');

    if (hasFile) {
      if (
        !(file instanceof File) ||
        file.type !== 'application/pdf' ||
        file.size > 8 * 1024 * 1024
      ) {
        throw new Error('Scanned agreement must be a PDF up to 8 MB.');
      }
      const filename = file.name
        .replace(/[\\/\x00-\x1f\x7f]/g, '_')
        .slice(0, 180);
      if (!filename) throw new Error('The scanned agreement needs a filename.');
      const bytes = Buffer.from(await file.arrayBuffer());
      if (
        bytes.length < 4 ||
        bytes.subarray(0, 4).toString('ascii') !== '%PDF'
      ) {
        throw new Error('The selected file is not a valid PDF.');
      }
      const { data, error } = await services.client.rpc(
        'project_site_media_put',
        {
          p_organization_id: active.organizationId,
          p_project_id: projectId,
          p_category: 'agreement',
          p_filename: filename,
          p_mime: 'application/pdf',
          p_base64: bytes.toString('base64'),
          p_caption:
            'Scanned agreement supporting owner-recorded offline homeowner approval',
        },
      );
      if (error) {
        throw new Error(
          error.code === '42501'
            ? 'Agreement PDF upload requires authorized project and contract access.'
            : error.message.slice(0, 220),
        );
      }
      mediaId = id.parse(data);
      uploaded = true;
      reference += ` · Scanned agreement PDF: ${filename} [${mediaId}]`;
    } else if (existingMediaId) {
      mediaId = id.parse(existingMediaId);
      const { data, error } = await services.client.rpc(
        'project_site_media_get',
        {
          p_organization_id: active.organizationId,
          p_project_id: projectId,
          p_id: mediaId,
        },
      );
      if (error)
        throw new Error(
          'The uploaded agreement PDF is not available for this project.',
        );
      const media =
        data && typeof data === 'object'
          ? (data as Record<string, unknown>)
          : {};
      if (media.mime !== 'application/pdf') {
        throw new Error('The saved agreement attachment is not a PDF.');
      }
      reference += ` · Scanned agreement PDF media [${mediaId}]`;
    }

    const exceptionResult = submission
      ? await services.client.rpc('project_agreement_commit', {
          p_org: active.organizationId,
          p_project: projectId,
          p_contract: contractId,
          p_action: 'owner_exception',
          p_input: { reason, reference },
          p_submission: submission,
        })
      : await services.client.rpc('project_agreement_command', {
          p_organization_id: active.organizationId,
          p_project_id: projectId,
          p_contract_id: contractId,
          p_action: 'owner_exception',
          p_input: { reason, reference },
        });
    if (exceptionResult.error)
      throw new Error(exceptionResult.error.message.slice(0, 220));
    const eventId =
      submission &&
      exceptionResult.data &&
      typeof exceptionResult.data === 'object' &&
      typeof (exceptionResult.data as { event_id?: unknown }).event_id ===
        'string'
        ? (exceptionResult.data as { event_id: string }).event_id
        : undefined;
    for (const path of [
      '/dashboard/projects/' + projectId,
      '/dashboard/projects/' + projectId + '/documents',
      '/dashboard/projects/' + projectId + '/site',
      '/dashboard/projects/' + projectId + '/timeline',
      '/dashboard/projects/' + projectId + '/milestones',
    ])
      revalidatePath(path);
    return {
      saved: true,
      uploaded,
      ...(mediaId ? { mediaId } : {}),
      ...(eventId ? { eventId } : {}),
      message:
        uploaded || mediaId
          ? 'Offline homeowner approval and scanned agreement PDF recorded.'
          : 'Offline homeowner approval recorded. No digital signature was claimed.',
    };
  } catch (error) {
    if (uploaded) {
      revalidatePath('/dashboard/projects/' + projectId + '/documents');
      return {
        saved: false,
        uploaded: true,
        ...(mediaId ? { mediaId } : {}),
        message:
          (error instanceof Error
            ? error.message.slice(0, 180)
            : 'Agreement record failed.') +
          '. The scanned PDF is saved; retry to finish recording the offline approval.',
      };
    }
    return { ...messageFor(error), uploaded: false };
  }
}
export async function revokeAgreementClearance(
  projectId: string,
  contractId: string,
  previousEventId: string,
  reason: string,
  submissionId?: string,
): Promise<Result> {
  try {
    id.parse(previousEventId);
    const validReason = z.string().trim().min(10).max(3000).parse(reason);
    return await call(
      projectId,
      contractId,
      'revoke',
      {
        previous_event_id: previousEventId,
        reason: validReason,
      },
      submissionId,
    );
  } catch (error) {
    return messageFor(error);
  }
}

/**
 * Single owner operation: upload the signed PDF if necessary, then register it
 * against the exact project contract. Existing uploaded PDFs can be selected
 * without uploading them again.
 *
 * The canonical RPCs enforce project scope, company/finance permissions and
 * signed-evidence validation. A failed second RPC leaves the PDF available for
 * retry via the existing-file choice; never report signing as recorded unless
 * project_agreement_command succeeds.
 */
export async function saveSignedAgreement(
  projectId: string,
  contractId: string,
  form: FormData,
  submissionId?: string,
): Promise<Result & { uploaded?: boolean }> {
  let uploaded = false;
  try {
    id.parse(projectId);
    id.parse(contractId);
    const submission =
      submissionId === undefined ? undefined : id.parse(submissionId);
    const note = z.string().trim().min(12).max(3000).parse(form.get('note'));
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const active = await activeOrganization();
    if (!active) throw new Error('Choose an active company');
    const org = active.organizationId;
    const file = form.get('file');
    const hasFile = file instanceof File && file.size > 0;
    const selected = String(form.get('media_id') ?? '').trim();
    if (hasFile && selected)
      throw new Error(
        'Choose either a new signed PDF or an existing signed PDF.',
      );
    if (!hasFile && !selected)
      throw new Error(
        'Choose a signed PDF to upload, or select one already uploaded.',
      );

    let mediaId: string;
    if (hasFile) {
      if (
        !(file instanceof File) ||
        file.type !== 'application/pdf' ||
        file.size > 8 * 1024 * 1024
      )
        throw new Error('Signed agreement must be a PDF up to 8 MB.');
      const filename = file.name
        .replace(/[\\/\x00-\x1f\x7f]/g, '_')
        .slice(0, 180);
      if (!filename) throw new Error('The agreement needs a filename.');
      const bytes = Buffer.from(await file.arrayBuffer());
      if (bytes.length < 4 || bytes.subarray(0, 4).toString('ascii') !== '%PDF')
        throw new Error('The selected file is not a valid PDF.');
      const { data, error } = await services.client.rpc(
        'project_site_media_put',
        {
          p_organization_id: org,
          p_project_id: projectId,
          p_category: 'agreement',
          p_filename: filename,
          p_mime: 'application/pdf',
          p_base64: bytes.toString('base64'),
          p_caption: note.slice(0, 500),
        },
      );
      if (error)
        throw new Error(
          error.code === '42501'
            ? 'Only an authorized project manager can upload this agreement.'
            : error.message.slice(0, 220),
        );
      mediaId = id.parse(data);
      uploaded = true;
    } else {
      mediaId = id.parse(selected);
    }
    const signedResult = submission
      ? await services.client.rpc('project_agreement_commit', {
          p_org: org,
          p_project: projectId,
          p_contract: contractId,
          p_action: 'record_signed_pdf',
          p_input: { media_id: mediaId, note },
          p_submission: submission,
        })
      : await services.client.rpc('project_agreement_command', {
          p_organization_id: org,
          p_project_id: projectId,
          p_contract_id: contractId,
          p_action: 'record_signed_pdf',
          p_input: { media_id: mediaId, note },
        });
    if (signedResult.error)
      throw new Error(
        signedResult.error.code === '42501'
          ? 'Signed agreement confirmation requires authorized project and finance access.'
          : signedResult.error.message.slice(0, 220),
      );
    const eventId =
      submission &&
      signedResult.data &&
      typeof signedResult.data === 'object' &&
      typeof (signedResult.data as { event_id?: unknown }).event_id === 'string'
        ? (signedResult.data as { event_id: string }).event_id
        : undefined;

    // The signed contract revision is the authoritative source for the
    // advance percentage. Use the existing idempotent Finance RPC; the PDF
    // upload and signature event never count as money received.
    const contract = await services.client
      .from('contracts')
      .select('revision_id')
      .eq('organization_id', org)
      .eq('project_id', projectId)
      .eq('id', contractId)
      .maybeSingle();
    let advanceMessage =
      'No advance request was created because the signed quotation has no valid advance/booking milestone.';
    if (!contract.error && contract.data?.revision_id) {
      const revision = await services.client
        .from('quotation_revisions')
        .select('terms')
        .eq('organization_id', org)
        .eq('id', contract.data.revision_id)
        .maybeSingle();
      const plan =
        !revision.error && typeof revision.data?.terms === 'string'
          ? savedStagePaymentPlan(revision.data.terms)
          : null;
      const advance = plan?.find((item) => /advance|booking/i.test(item.name));
      if (advance) {
        const issued = await services.client.rpc(
          'project_advance_proforma_prepare',
          {
            p_org: org,
            p_project: projectId,
            p_percent: advance.percent,
          },
        );
        advanceMessage = issued.error
          ? 'Agreement recorded. The agreed advance request could not be issued automatically; an authorized Finance user must review it in Finance.'
          : 'Agreement recorded and the agreed advance request was issued. Payment is still pending until Finance verifies a receipt.';
      }
    }

    for (const path of [
      '/dashboard/projects/' + projectId,
      '/dashboard/projects/' + projectId + '/documents',
      '/dashboard/projects/' + projectId + '/site',
      '/dashboard/projects/' + projectId + '/timeline',
    ])
      revalidatePath(path);
    return {
      saved: true,
      ...(eventId ? { eventId } : {}),
      message:
        'Signed agreement uploaded and recorded successfully. ' +
        advanceMessage,
    };
  } catch (error) {
    if (uploaded) {
      revalidatePath('/dashboard/projects/' + projectId + '/documents');
      return {
        saved: false,
        uploaded: true,
        message:
          'The PDF was uploaded, but signing was not recorded: ' +
          (error instanceof Error
            ? error.message.slice(0, 180)
            : 'Please retry') +
          '. Select the existing PDF to finish without uploading it again.',
      };
    }
    return messageFor(error);
  }
}

/** Company owner lets site work proceed before the design advance is
 * recorded (cash received offline, client paying later). No receipt is
 * created: the payment milestone stays pending in Finance. */
export async function waiveProjectAdvance(
  projectId: string,
  form: FormData,
): Promise<Result> {
  try {
    id.parse(projectId);
    const choice = z
      .enum(['cash_offline', 'pay_later', 'other'])
      .parse(form.get('choice'));
    const note = z
      .string()
      .trim()
      .max(900)
      .parse(String(form.get('note') ?? ''));
    const label = {
      cash_offline: 'Advance received in cash / offline',
      pay_later: 'Client will pay the advance later',
      other: 'Owner decision',
    }[choice];
    const reason = (note ? label + ': ' + note : label).slice(0, 1000);
    if (reason.length < 10)
      throw new Error('Add a short note explaining the owner decision.');
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { error } = await services.client.rpc('project_advance_waive', {
      p_organization_id: org.organizationId,
      p_project_id: projectId,
      p_reason: reason,
    });
    if (error) throw new Error(error.message.slice(0, 220));
    for (const path of [
      '/dashboard/projects/' + projectId,
      '/dashboard/projects/' + projectId + '/payments',
      '/dashboard/projects/' + projectId + '/milestones',
    ])
      revalidatePath(path);
    return {
      saved: true,
      message:
        'Owner decision recorded. Site work can start; the advance stays pending in Finance.',
    };
  } catch (error) {
    return messageFor(error);
  }
}

/** Read-only exact receipt lookup for an earlier agreement decision. */
export async function lookupProjectAgreementReceipt(
  projectId: string,
  contractId: string,
  action: 'record_signed_pdf' | 'owner_exception' | 'revoke',
  input: unknown,
  submissionId: string,
): Promise<Result> {
  try {
    id.parse(projectId);
    id.parse(contractId);
    const parsedAction = agreementActionSchema.parse(action);
    const parsedInput = agreementInputSchema.parse(input);
    const submission = id.parse(submissionId);
    const services = await serverServices();
    await services.authorization.requireAuthenticatedUser();
    const org = await activeOrganization();
    if (!org) throw new Error('Choose an active company');
    const { data, error } = await services.client.rpc(
      'project_agreement_receipt_read',
      {
        p_org: org.organizationId,
        p_project: projectId,
        p_contract: contractId,
        p_action: parsedAction,
        p_input: parsedInput as Json,
        p_submission: submission,
      },
    );
    if (error) throw new Error(error.message);
    const body = data as { event_id?: unknown } | null;
    if (!body || typeof body.event_id !== 'string')
      return {
        saved: false,
        message: 'No confirmed agreement receipt found.',
      };
    return {
      saved: true,
      eventId: body.event_id,
      message: 'Agreement receipt confirmed.',
    };
  } catch (error) {
    return messageFor(error);
  }
}
