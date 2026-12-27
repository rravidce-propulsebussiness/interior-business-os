'use server';
import { revalidatePath } from 'next/cache';
import {
  siteCommandSchema,
  siteCommandPermission,
} from '@business-os/core/operations';
import { safeFailure } from '@business-os/shared';
import { operationsServices } from './service';
import { parseOperationCommand } from '@business-os/core/operations-command';
import { commitMilestoneProgress } from './milestone-command';
import { commitSiteNote } from './site-note-command';
import { commitTaskProgress } from './task-progress-command';
export async function saveMilestoneProgress(value: unknown) {
  const result = await commitMilestoneProgress(value);
  if (result.ok) {
    // A cache refresh failure after commit must not erase an exact receipt.
    try {
      revalidatePath('/dashboard', 'layout');
    } catch {
      /* Refresh on the next read. */
    }
  }
  return result;
}
export async function saveSiteNote(value: unknown) {
  const result = await commitSiteNote(value);
  if (result.ok) {
    try {
      revalidatePath('/dashboard', 'layout');
    } catch {
      // The committed receipt remains valid if cache refresh is unavailable.
    }
  }
  return result;
}
export async function saveTaskProgress(value: unknown) {
  const result = await commitTaskProgress(value);
  if (result.ok) {
    try {
      revalidatePath('/dashboard', 'layout');
    } catch {
      // Cache refresh cannot erase a committed target/version receipt.
    }
  }
  return result;
}
export async function operationCommand(
  value: unknown,
): Promise<{ message: string; id?: string; entity?: string }> {
  try {
    const command = parseOperationCommand(value);
    if (command.action === 'milestone_progress')
      return saveMilestoneProgress(value);
    if (command.action === 'site_note') return saveSiteNote(value);
    if (command.action === 'task_progress') return saveTaskProgress(value);
    const s = await operationsServices(command.definition.permission);
    const result = await s.operations.command(value);
    try {
      revalidatePath('/dashboard', 'layout');
    } catch {
      // Cache refresh cannot erase a committed record acknowledgement.
    }
    return { message: 'Saved.', ...result };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}
export async function operationChoices(
  kind: string,
  project?: string,
  query = '',
  page = 1,
) {
  const s = await operationsServices('execution.view');
  return s.operations.options(kind, project, query, page);
}
export async function siteCommand(
  input: unknown,
): Promise<{ message: string; saved: boolean }> {
  try {
    const command = siteCommandSchema.parse(input);
    if (command.kind === 'task') {
      const result = await saveTaskProgress({
        action: 'task_progress',
        input: {
          id: command.id,
          version: command.version,
          status: command.status,
          completion_percentage: command.completion_percentage,
          reason: command.reason,
        },
      });
      return { message: result.message, saved: result.ok };
    }
    const s = await operationsServices(siteCommandPermission(command));
    await s.operations.siteCommand(command);
    revalidatePath('/dashboard', 'layout');
    return { message: 'Saved.', saved: true };
  } catch (error) {
    return { message: safeFailure(error).message, saved: false };
  }
}
