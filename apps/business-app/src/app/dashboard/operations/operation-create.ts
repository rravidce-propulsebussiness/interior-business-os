import { z } from 'zod';
import {
  operationDefinitions,
  parseOperationCommand,
} from '@business-os/core/operations-command';

export const creationActions = [
  'save_work_packages',
  'save_project_tasks',
  'save_project_milestones',
  'request_create',
  'inspection_create',
  'handover_create',
] as const;

export const creationDefinitions = creationActions.map((action) => {
  const definition = operationDefinitions[action]!;
  return {
    action,
    permission: definition.permission,
    references: [
      ...new Set(
        definition.fields
          .flatMap((field) => [field, ...(field.children ?? [])])
          .flatMap((field) => (field.reference ? [field.reference] : [])),
      ),
    ],
  };
});

const envelope = z
  .object({
    section: z.literal('operation_create'),
    projectId: z.uuid(),
    values: z
      .object({
        action: z.enum(creationActions),
        input: z.record(z.string(), z.unknown()),
      })
      .strict(),
  })
  .strict();

/** Creation only. Existing records and approval/financial commands must use
 * their own version-bound writers. */
export function parseOperationCreation(value: unknown) {
  const command = envelope.parse(value);
  const parsed = parseOperationCommand(command.values);
  if (
    Object.hasOwn(parsed.input, 'id') ||
    Object.hasOwn(parsed.input, 'version') ||
    (command.values.action !== 'handover_create' &&
      parsed.input.project_id !== command.projectId) ||
    new TextEncoder().encode(JSON.stringify(command)).length > 14000
  )
    throw Error('Review the original project and creation fields.');
  return {
    section: command.section,
    projectId: command.projectId,
    values: { action: command.values.action, input: parsed.input },
  };
}
