import 'server-only';
import { z } from 'zod';
import { pageServices } from '@business-os/auth/server';
import {
  operationStructureEntitySchema,
  operationStructureEmptyChoices,
  operationStructureIndex,
  operationStructureStable,
} from './operation-structure-model';
import {
  OPERATION_STRUCTURE_MAX_CONTEXT_BYTES,
  type OperationStructureContext,
  type OperationStructureEntity,
} from './operation-structure-types';

const unavailable =
  'The complete current structure source and reference authority could not be confirmed.';
const transport = z
  .object({
    organization_id: z.uuid(),
    project_id: z.uuid(),
    entity: operationStructureEntitySchema,
    access: z.unknown(),
    creations: z.unknown(),
    sources: z.unknown(),
    choices: z.unknown(),
    reason: z.unknown(),
  })
  .strict();
export function parseOperationStructureContext(
  value: unknown,
  organizationId: string,
  projectId: string,
  entity: OperationStructureEntity,
): OperationStructureContext {
  if (
    new TextEncoder().encode(JSON.stringify(value)).length >
    OPERATION_STRUCTURE_MAX_CONTEXT_BYTES
  )
    throw Error(unavailable);
  const raw = transport.parse(value);
  if (
    raw.organization_id !== organizationId ||
    raw.project_id !== projectId ||
    raw.entity !== entity
  )
    throw Error(unavailable);
  const parsed = operationStructureIndex({
    organizationId,
    projectId,
    entity,
    access: raw.access,
    creations: raw.creations,
    sources: raw.sources,
    choices: raw.choices,
    reason: raw.reason,
  });
  if (!parsed || (!parsed.access.complete && !parsed.reason))
    throw Error(unavailable);
  const parents = new Map(
    parsed.creations.map((source) => [source.target.planId, source]),
  );
  if (
    parents.size !== parsed.creations.length ||
    parsed.sources.some((source) => {
      const parent = parents.get(source.target.planId);
      return (
        !parent ||
        operationStructureStable(parent.plan) !==
          operationStructureStable(source.plan) ||
        operationStructureStable(parent.draftRevision) !==
          operationStructureStable(source.draftRevision)
      );
    })
  )
    throw Error(unavailable);
  for (const category of [
    'workPackages',
    'milestones',
    'tasks',
    'dependencies',
  ] as const)
    if (parsed.choices[category]?.some((choice) => !parents.has(choice.planId)))
      throw Error(unavailable);
  return {
    entity,
    access: parsed.access,
    creations: parsed.creations,
    sources: parsed.sources,
    choices: parsed.choices,
    reason: parsed.reason,
  };
}
export async function loadOperationStructureContext(
  organizationId: string,
  projectId: string,
  entity: OperationStructureEntity,
): Promise<OperationStructureContext> {
  z.uuid().parse(organizationId);
  z.uuid().parse(projectId);
  operationStructureEntitySchema.parse(entity);
  const { client } = await pageServices();
  const result = await client.rpc('operation_structure_context', {
    p_org: organizationId,
    p_project: projectId,
    p_entity: entity,
  });
  if (result.error?.code === '42501')
    return {
      entity,
      access: {
        schemaVersion: 1,
        complete: false,
        view: false,
        executionView: false,
        submit: false,
      },
      creations: [],
      sources: [],
      choices: operationStructureEmptyChoices(),
      reason: unavailable,
    };
  if (result.error) throw Error(unavailable);
  return parseOperationStructureContext(
    result.data,
    organizationId,
    projectId,
    entity,
  );
}
