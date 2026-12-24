import { operationWorkOrderActionSchema } from '../../operation-work-order-model';
import { loadOperationWorkOrderContext } from '../../operation-work-order-data';
import { OperationWorkOrderProjectChooser } from '../../operation-work-order-project-chooser';
import {
  operationAdminActionSchema,
  operationAdminScopeSchema,
  operationAdminUuid,
} from '../../operation-admin-model';
import { loadOperationAdmin } from '../../operation-admin-actions';
import { OperationAdminWorkspace } from '../../operation-admin-workspace';
import {
  operationSnagActionSchema,
  operationSnagUuidSchema,
} from '../../operation-snag-schema';
import { loadOperationSnagWorkspace } from '../../mobile-operation-snag-workspace';
import { OperationSnagProjectChooser } from '../../operation-snag-project-chooser';
import { canUseOperations } from '../../access';
import {
  operationStockActionSchema,
  operationStockUuidSchema,
} from '../../operation-stock-schema';
import { OPERATION_STOCK_COMPANY_ACTIONS } from '../../operation-stock-types';
import { loadOperationStockWorkspace } from '../../mobile-operation-stock-workspace';
import { OperationStockScopeChooser } from '../../operation-stock-scope-chooser';
import { headers } from 'next/headers';
import { z } from 'zod';
import { activeOrganization, pageServices } from '@business-os/auth/server';
import { createOperationsRepository } from '@business-os/database/operations';

import { notFound } from 'next/navigation';
import {
  operationDefinitions,
  operationSourceEntity,
} from '@business-os/core/operations-command';
import { operationsServices } from '../../service';
import { OperationCommandView } from '../../command-view';
import { loadMilestoneCommand } from '../../milestone-command-data';
import { loadSiteNoteCommand } from '../../site-note-command-data';
import { loadTaskProgressCommand } from '../../task-progress-command-data';
import { record, records, text } from '../../../execution/presentation';
import { operationRequestActionSchema } from '../../operation-request-model';
import { loadOperationRequestContext } from '../../operation-request-data';
import { OperationRequestProjectChooser } from '../../operation-request-project-chooser';
import { operationHandoverActionSchema } from '../../operation-handover-model';
import { loadOperationHandoverContext } from '../../operation-handover-data';
import { OperationHandoverProjectChooser } from '../../operation-handover-project-chooser';
import {
  operationStructureActionSchema,
  operationStructureEntity,
} from '../../operation-structure-model';
import { loadOperationStructureContext } from '../../operation-structure-data';
import { OperationStructureProjectChooser } from '../../operation-structure-project-chooser';
import {
  operationInspectionActionSchema,
  operationInspectionUuidSchema,
} from '../../operation-inspection-schema';
import { loadOperationInspectionContext } from '../../operation-inspection-data';
import { OperationInspectionProjectChooser } from '../../operation-inspection-project-chooser';
import { operationPlanActionSchema } from '../../operation-plan-model';
import { loadOperationPlanContext } from '../../operation-plan-data';
import { OperationPlanProjectChooser } from '../../operation-plan-project-chooser';
export default async function CommandPage({
  params,
  searchParams,
}: {
  params: Promise<{ action: string }>;
  searchParams: Promise<{
    id?: string;
    project?: string;
    scope?: string;
    plan?: string;
    contract?: string;
    draft?: string;
    predecessor?: string;
    query?: string;
    page?: string;
  }>;
}) {
  const { action } = await params,
    q = await searchParams,
    definition = operationDefinitions[action];
  if (!definition) notFound();
  const adminAction = operationAdminActionSchema.safeParse(action);
  if (adminAction.success) {
    if (
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'draft'].includes(key) ||
          typeof value !== 'string',
      ) ||
      (q.draft !== undefined && !operationAdminUuid.safeParse(q.draft).success)
    )
      notFound();
    const scope = operationAdminScopeSchema.safeParse({
      operation: adminAction.data,
      recordId: q.id ?? null,
      projectId: q.project ?? null,
    });
    if (!scope.success) notFound();
    let context;
    try {
      context = await loadOperationAdmin(scope.data);
    } catch {
      notFound();
    }
    return (
      <OperationAdminWorkspace context={context} draftId={q.draft ?? null} />
    );
  }
  const stockAction = operationStockActionSchema.safeParse(action);
  if (stockAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      !canUseOperations(organization, 'inventory.view') ||
      Object.entries(q).some(
        ([key, value]) =>
          !['project', 'scope', 'draft', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    if (
      q.project === undefined &&
      q.scope === undefined &&
      q.draft === undefined
    ) {
      if (
        (q.query?.length ?? 0) > 100 ||
        (q.page !== undefined && !/^(?:[1-9][0-9]{0,3}|10000)$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1');
      const query = q.query ?? '';
      const { client } = await pageServices();
      const options = canUseOperations(organization, 'execution.view')
        ? await createOperationsRepository(
            client,
            organization.organizationId,
          ).options('projects', undefined, query, page)
        : { rows: [], has_more: false };
      return (
        <OperationStockScopeChooser
          action={stockAction.data}
          projects={options.rows}
          companyAvailable={canUseOperations(
            organization,
            'inventory.view_all',
          )}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    if (
      q.query !== undefined ||
      q.page !== undefined ||
      (q.project !== undefined && q.scope !== undefined) ||
      (q.scope !== undefined &&
        (q.scope !== 'company' ||
          !(OPERATION_STOCK_COMPANY_ACTIONS as readonly string[]).includes(
            stockAction.data,
          ))) ||
      (q.scope === undefined &&
        !operationStockUuidSchema.safeParse(q.project).success) ||
      (q.draft !== undefined &&
        !operationStockUuidSchema.safeParse(q.draft).success)
    )
      notFound();
    const projectId = q.scope === 'company' ? null : q.project!;
    const context = await loadOperationStockWorkspace(
      organization.userId,
      organization.organizationId,
      projectId,
    );
    if (!context) notFound();
    return (
      <OperationCommandView
        action={stockAction.data}
        project={projectId ?? undefined}
        initial={{
          project_id: projectId,
          ...(q.draft ? { draft_id: q.draft } : {}),
        }}
        stockWorkspace={context}
      />
    );
  }
  const snagAction = operationSnagActionSchema.safeParse(action);
  if (snagAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      !canUseOperations(organization, 'snag.view') ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'draft', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices();
    const operations = createOperationsRepository(
      client,
      organization.organizationId,
    );
    const create = snagAction.data === 'snag_create';
    if (
      create &&
      q.project === undefined &&
      q.id === undefined &&
      q.draft === undefined
    ) {
      if (
        !canUseOperations(organization, 'execution.view') ||
        (q.query?.length ?? 0) > 100 ||
        (q.page !== undefined && !/^(?:[1-9][0-9]{0,3}|10000)$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1');
      const query = q.query ?? '';
      const options = await operations.options(
        'projects',
        undefined,
        query,
        page,
      );
      return (
        <OperationSnagProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    if (
      q.query !== undefined ||
      q.page !== undefined ||
      (q.project !== undefined &&
        !operationSnagUuidSchema.safeParse(q.project).success) ||
      (create
        ? q.id !== undefined ||
          !operationSnagUuidSchema.safeParse(q.project).success ||
          (q.draft !== undefined &&
            !operationSnagUuidSchema.safeParse(q.draft).success)
        : q.draft !== undefined ||
          !operationSnagUuidSchema.safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!create) {
      const row = (await operations.search('project_snags', { id: q.id! }))
        .rows[0];
      if (
        !row ||
        text(row.id) !== q.id ||
        (projectId && text(row.project_id) !== projectId)
      )
        notFound();
      projectId = text(row.project_id);
    }
    if (!operationSnagUuidSchema.safeParse(projectId).success) notFound();
    const context = await loadOperationSnagWorkspace(
      organization.userId,
      organization.organizationId,
      projectId!,
    );
    if (!context) notFound();
    return (
      <OperationCommandView
        action={snagAction.data}
        project={projectId}
        initial={{
          project_id: projectId,
          ...(q.id ? { id: q.id } : {}),
          ...(q.draft ? { draft_id: q.draft } : {}),
        }}
        snagWorkspace={context}
      />
    );
  }
  const inspectionAction = operationInspectionActionSchema.safeParse(action);
  if (inspectionAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'draft', 'predecessor', 'query', 'page'].includes(
            key,
          ) || typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices(),
      operations = createOperationsRepository(
        client,
        organization.organizationId,
      ),
      create = inspectionAction.data === 'inspection_create';
    if (
      create &&
      q.project === undefined &&
      q.id === undefined &&
      q.draft === undefined &&
      q.predecessor === undefined
    ) {
      if (
        (q.query?.length ?? 0) > 100 ||
        (q.page !== undefined && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '',
        options = await operations.options('projects', undefined, query, page);
      return (
        <OperationInspectionProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    if (
      q.query !== undefined ||
      q.page !== undefined ||
      (q.project !== undefined &&
        !operationInspectionUuidSchema.safeParse(q.project).success) ||
      (create
        ? q.id !== undefined ||
          !operationInspectionUuidSchema.safeParse(q.project).success ||
          (q.draft !== undefined &&
            !operationInspectionUuidSchema.safeParse(q.draft).success) ||
          (q.predecessor !== undefined &&
            !operationInspectionUuidSchema.safeParse(q.predecessor).success)
        : q.draft !== undefined ||
          q.predecessor !== undefined ||
          !operationInspectionUuidSchema.safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!create) {
      const row = (
        await operations.search('project_inspections', { id: q.id! })
      ).rows[0];
      if (
        !row ||
        text(row.id) !== q.id ||
        (projectId && text(row.project_id) !== projectId)
      )
        notFound();
      projectId = text(row.project_id);
    }
    if (!operationInspectionUuidSchema.safeParse(projectId).success) notFound();
    const context = await loadOperationInspectionContext(
      organization.organizationId,
      projectId!,
    );
    if (!context.access.view) notFound();
    return (
      <OperationCommandView
        action={inspectionAction.data}
        project={projectId}
        initial={{
          project_id: projectId,
          ...(q.id ? { id: q.id } : {}),
          ...(q.draft ? { draft_id: q.draft } : {}),
          ...(q.predecessor ? { predecessor_id: q.predecessor } : {}),
        }}
        inspectionWorkspace={context}
      />
    );
  }
  const structureAction = operationStructureActionSchema.safeParse(action);
  if (structureAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'plan', 'draft', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices(),
      operations = createOperationsRepository(
        client,
        organization.organizationId,
      ),
      entity = operationStructureEntity(structureAction.data),
      canCreate = structureAction.data.startsWith('save_');
    if (
      canCreate &&
      q.project === undefined &&
      q.plan === undefined &&
      q.id === undefined &&
      q.draft === undefined
    ) {
      if (
        (q.query?.length ?? 0) > 100 ||
        (q.page !== undefined && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '',
        options = await operations.options('projects', undefined, query, page);
      return (
        <OperationStructureProjectChooser
          action={structureAction.data}
          entity={entity}
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    const structureId = z.uuid().refine((id) => id === id.toLowerCase());
    if (
      q.query !== undefined ||
      q.page !== undefined ||
      (q.id && q.draft) ||
      (!canCreate && !q.id) ||
      (q.id !== undefined && !structureId.safeParse(q.id).success) ||
      (q.draft !== undefined && !structureId.safeParse(q.draft).success) ||
      (q.plan !== undefined && !structureId.safeParse(q.plan).success) ||
      (q.project !== undefined && !structureId.safeParse(q.project).success) ||
      (q.draft && (!q.project || !q.plan))
    )
      notFound();
    let projectId = q.project,
      planId = q.plan;
    if (q.id) {
      const row = (await operations.search(entity, { id: q.id })).rows[0];
      if (
        !row ||
        text(row.id) !== q.id ||
        (projectId && projectId !== text(row.project_id)) ||
        (planId && planId !== text(row.plan_id))
      )
        notFound();
      projectId = text(row.project_id);
      planId = text(row.plan_id);
    }
    if (
      !structureId.safeParse(projectId).success ||
      (planId !== undefined && !structureId.safeParse(planId).success)
    )
      notFound();
    const context = await loadOperationStructureContext(
      organization.organizationId,
      projectId!,
      entity,
    );
    if (!context.access.view) notFound();
    return (
      <OperationCommandView
        action={structureAction.data}
        project={projectId}
        initial={{
          project_id: projectId,
          ...(planId ? { plan_id: planId } : {}),
          ...(q.id ? { id: q.id } : {}),
          ...(q.draft ? { draft_id: q.draft } : {}),
        }}
        structureWorkspace={{
          organizationId: organization.organizationId,
          projectId: projectId!,
          ...context,
        }}
      />
    );
  }
  const planAction = operationPlanActionSchema.safeParse(action);
  if (planAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'contract', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices(),
      operations = createOperationsRepository(
        client,
        organization.organizationId,
      ),
      create = planAction.data === 'plan_create';
    if (create && !q.project && !q.contract) {
      if (
        q.id ||
        (q.query?.length ?? 0) > 100 ||
        (q.page && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '',
        options = await operations.options('projects', undefined, query, page);
      return (
        <OperationPlanProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    if (
      q.query ||
      q.page ||
      (create
        ? q.id !== undefined ||
          (q.contract !== undefined && !z.uuid().safeParse(q.contract).success)
        : q.contract !== undefined || !z.uuid().safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!projectId && !create && q.id) {
      const entity =
        planAction.data === 'plan_revise' || planAction.data === 'plan_status'
          ? 'execution_plans'
          : 'execution_plan_revisions';
      projectId = text(
        (await operations.search(entity, { id: q.id })).rows[0]?.project_id,
      );
    }
    if (!z.uuid().safeParse(projectId).success) notFound();
    const context = await loadOperationPlanContext(
      organization.organizationId,
      projectId!,
    );
    if (!context.access.view) notFound();
    return (
      <OperationCommandView
        action={planAction.data}
        project={projectId}
        initial={{
          project_id: projectId,
          ...(q.contract ? { contract_id: q.contract } : {}),
          ...(q.id ? { id: q.id } : {}),
        }}
        planWorkspace={{
          organizationId: organization.organizationId,
          projectId: projectId!,
          ...context,
        }}
      />
    );
  }
  const handoverAction = operationHandoverActionSchema.safeParse(action);
  if (handoverAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'plan', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices();
    const operations = createOperationsRepository(
      client,
      organization.organizationId,
    );
    const create = handoverAction.data === 'handover_create';
    if (create && !q.project && !q.plan) {
      if (
        q.id ||
        (q.query?.length ?? 0) > 100 ||
        (q.page && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '';
      const options = await operations.options(
        'projects',
        undefined,
        query,
        page,
      );
      return (
        <OperationHandoverProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }
    if (
      q.query ||
      q.page ||
      (create
        ? q.id !== undefined ||
          (q.plan !== undefined && !z.uuid().safeParse(q.plan).success)
        : q.plan !== undefined || !z.uuid().safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!projectId && (q.plan || q.id)) {
      const row = (
        await operations.search(
          create ? 'execution_plans' : 'handover_records',
          { id: create ? q.plan! : q.id! },
        )
      ).rows[0];
      projectId = text(row?.project_id);
    }
    if (!z.uuid().safeParse(projectId).success) notFound();
    const context = await loadOperationHandoverContext(
      organization.organizationId,
      projectId!,
    );
    if (!context.access.view) notFound();
    return (
      <OperationCommandView
        action={handoverAction.data}
        project={projectId}
        initial={{
          project_id: projectId,
          ...(q.plan ? { plan_id: q.plan } : {}),
          ...(q.id ? { id: q.id } : {}),
        }}
        handoverWorkspace={{
          organizationId: organization.organizationId,
          projectId: projectId!,
          ...context,
        }}
      />
    );
  }
  const requestAction = operationRequestActionSchema.safeParse(action);
  if (requestAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices();
    const operations = createOperationsRepository(
      client,
      organization.organizationId,
    );
    if (requestAction.data === 'request_create' && !q.project) {
      if (
        q.id ||
        (q.query?.length ?? 0) > 100 ||
        (q.page && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '';
      const options = await operations.options(
        'projects',
        undefined,
        query,
        page,
      );
      return (
        <OperationRequestProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }

    if (
      q.query ||
      q.page ||
      (requestAction.data === 'request_create'
        ? q.id !== undefined
        : !z.uuid().safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!projectId && q.id) {
      const row = (
        await operations.search('material_issue_requests', { id: q.id })
      ).rows[0];
      projectId = text(row?.project_id);
    }
    if (!z.uuid().safeParse(projectId).success) notFound();
    const context = await loadOperationRequestContext(
      organization.organizationId,
      projectId!,
    );
    if (
      !context.access.view ||
      (context.access.complete &&
        q.id &&
        !context.sources.some((source) => source.target.requestId === q.id))
    )
      notFound();
    return (
      <OperationCommandView
        action={requestAction.data}
        initial={{ project_id: projectId, ...(q.id ? { id: q.id } : {}) }}
        project={projectId}
        requestWorkspace={{
          organizationId: organization.organizationId,
          projectId: projectId!,
          ...context,
        }}
      />
    );
  }
  const workOrderAction = operationWorkOrderActionSchema.safeParse(action);
  if (workOrderAction.success) {
    const organization = await activeOrganization();
    if (
      !organization ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project', 'query', 'page'].includes(key) ||
          typeof value !== 'string',
      )
    )
      notFound();
    const { client } = await pageServices();
    const operations = createOperationsRepository(
      client,
      organization.organizationId,
    );
    if (workOrderAction.data === 'work_order_create' && !q.project) {
      if (
        q.id ||
        (q.query?.length ?? 0) > 100 ||
        (q.page && !/^[1-9][0-9]{0,3}$/.test(q.page))
      )
        notFound();
      const page = Number(q.page ?? '1'),
        query = q.query ?? '';
      const options = await operations.options(
        'projects',
        undefined,
        query,
        page,
      );
      return (
        <OperationWorkOrderProjectChooser
          projects={options.rows}
          query={query}
          page={page}
          hasMore={options.has_more}
        />
      );
    }

    if (
      q.query ||
      q.page ||
      (workOrderAction.data === 'work_order_create'
        ? q.id !== undefined
        : !z.uuid().safeParse(q.id).success)
    )
      notFound();
    let projectId = q.project;
    if (!projectId && q.id) {
      const row = (
        await operations.search(
          workOrderAction.data.startsWith('measurement_')
            ? 'work_measurements'
            : 'subcontractor_work_orders',
          { id: q.id },
        )
      ).rows[0];
      projectId = text(row?.project_id);
    }
    if (!z.uuid().safeParse(projectId).success) notFound();
    const context = await loadOperationWorkOrderContext(
      organization.organizationId,
      projectId!,
    );
    if (
      !context.access.view ||
      (context.access.complete &&
        q.id &&
        !context.sources.some((source) => source.target.targetId === q.id))
    )
      notFound();
    return (
      <OperationCommandView
        action={workOrderAction.data}
        initial={{ project_id: projectId, ...(q.id ? { id: q.id } : {}) }}
        project={projectId}
        workOrderWorkspace={{
          organizationId: organization.organizationId,
          projectId: projectId!,
          ...context,
        }}
      />
    );
  }
  if (
    action === 'milestone_progress' ||
    action === 'site_note' ||
    action === 'task_progress'
  ) {
    if (
      !q.id ||
      Object.entries(q).some(
        ([key, value]) =>
          !['id', 'project'].includes(key) || typeof value !== 'string',
      )
    )
      notFound();
    const result =
      action === 'milestone_progress'
        ? await loadMilestoneCommand(q.id, q.project, true)
        : action === 'site_note'
          ? await loadSiteNoteCommand(q.id, q.project, true)
          : await loadTaskProgressCommand(q.id, q.project, true);
    if (!result) notFound();
    const { access, initial, choices } = result.data;
    return (
      <OperationCommandView
        action={access.action}
        initial={initial}
        choices={choices}
        project={access.projectId}
        access={access}
      />
    );
  }
  const s = await operationsServices(definition.permission, true);
  let initial: Record<string, unknown> = {
    ...(q.project ? { project_id: q.project } : {}),
    ...(q.plan ? { plan_id: q.plan } : {}),
    ...(q.predecessor ? { predecessor_id: q.predecessor } : {}),
    weight: '1',
    source_type: 'manual',
    scope_state: 'in_execution',
    priority: 'normal',
  };
  if (q.id) {
    const result = await s.operations.search(operationSourceEntity(action), {
        id: q.id,
      }),
      row = result.rows[0];
    if (!row) notFound();
    initial = { ...initial, ...row };
    if (action.startsWith('inspection_') || action.startsWith('handover_'))
      initial.results = records(row.checklist).map((item) => ({
        key: item.key,
        result: item.result,
        note: item.note,
      }));
    if (action === 'request_approve') {
      const all = [];
      for (let page = 1; page <= 4; page++) {
        const r = await s.operations.search(
          'material_issue_request_items',
          { request_id: q.id },
          page,
        );
        all.push(...r.rows);
        if (page * 25 >= r.total) break;
      }
      initial.items = all.map((item) => ({
        id: item.id,
        approved_quantity: item.approved_quantity ?? item.quantity,
      }));
    }
    if (definition.group === 'snag' && definition.operation === 'transition')
      initial.status = definition.fields.find((f) => f.key === 'status')
        ?.options?.[0];
  }
  if (definition.fields.some((f) => f.key === 'id') && !q.id) notFound();
  const project = text(initial.project_id) || q.project;
  const choices: Record<string, { id: string; label: string }[]> = {};
  if (
    (await headers()).get('x-business-snapshot') === 'android' &&
    s.allowed('execution.view')
  ) {
    const names = new Set<string>();
    for (const field of definition.fields) {
      if (field.reference) names.add(field.reference);
      for (const child of field.children ?? [])
        if (child.reference) names.add(child.reference);
    }
    await Promise.all(
      Array.from(names, async (name) => {
        try {
          const list = await s.operations.options(name, project, '', 1);
          choices[name] = list.rows;
        } catch {
          // A lookup failure must not prevent reopening a saved form.
        }
      }),
    );
  }
  return (
    <OperationCommandView
      action={action}
      initial={record(initial)}
      choices={choices}
      project={project}
    />
  );
}
