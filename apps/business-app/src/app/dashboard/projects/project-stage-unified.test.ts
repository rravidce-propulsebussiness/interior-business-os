import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8');

describe('One work item owns its progress and material workflow', () => {
  const screen = read('./project-milestone-timeline.tsx');
  const activity = read('./project-work-item-card.tsx');
  const request = read('./project-material-request-sheet.tsx');
  const forms = read('./project-v2-forms.tsx');
  const actions = read('./[id]/site/stage-checklist-actions.ts');
  it('keeps material requests attached to their real work item and existing procurement records', () => {
    expect(screen).toContain(
      'materialStage.get(material.id) === item.stage.id',
    );
    expect(screen).toContain(
      'stringValue(material.activity_index) === String(item.index)',
    );
    expect(screen).toContain('<WorkItemCard');
    expect(activity).toContain('<MaterialRequestSheet');
    expect(activity).toContain('stageId={item.stageId}');
    expect(activity).toContain('index={item.index}');
    expect(activity).toContain('canRequest');
    expect(activity).toContain('item.openMaterials');
    expect(request).toContain(
      'requestWorkItemMaterials(\n          { projectId, stageId, index },\n          form,\n          submissionId,\n        )',
    );
    expect(request).not.toContain('createPurchaseOrder');
    expect(request).not.toContain('recordPayment');
  });
  it('keeps one canonical inspection checklist and one QC review for each stage', () => {
    expect(screen).toContain('<StageChecklistItem');
    expect(screen).toContain('kind="check"');
    expect(screen).toContain('index={index}');
    expect(screen).toContain('<StageOnsiteQcReview');
    expect(screen).toContain('topicIndices={indices}');
    expect(screen).toContain('stageStatus={stageStatus}');
    expect(screen).not.toContain('<BulkStageChecks');
  });
  it('does not create orders when requesting project materials', () => {
    expect(forms).toContain('Request materials for');
    expect(forms).toContain('activityIndex');
    expect(actions).toContain("'project_stage_activity_material_batch'");
    expect(actions).toContain("'project_stage_material_batch'");
    expect(actions).toContain("'project_site_material_batch'");
    expect(actions).not.toContain("'Marketplace request placed'");
  });
  it('scopes activity requests on the backend and preserves stage-wide legacy requests', () => {
    const migration = read(
      '../../../../../../packages/database/supabase/migrations/20261022140000_activity_material_requests.sql',
    );
    const reader = read(
      '../../../../../../packages/database/supabase/migrations/20261022140100_read_activity_material_requests.sql',
    );
    expect(migration).toContain('public.project_stage_activity_material_batch');
    expect(migration).toContain('p_activity_index');
    expect(migration).toContain('Work item does not belong to this stage');
    expect(migration).toContain('private.site_allowed');
    expect(reader).toContain('select id,activity_index,item,quantity');
  });
});

describe('Quotation-defined ordered site execution reuses existing records', () => {
  const screen = read('./project-milestone-timeline.tsx');
  const quotationEditor = read('../quotations/stage-execution-flow-editor.tsx');
  const qc = read('./project-onsite-qc-review.tsx');
  const importer = read(
    '../../../../../../packages/database/supabase/migrations/20261023113000_ordered_quotation_stage_flow.sql',
  );
  const earlyQc = read(
    '../../../../../../packages/database/supabase/migrations/20261023113100_early_ordered_qc_checkpoint.sql',
  );
  const dependencies = read(
    '../../../../../../packages/database/supabase/migrations/20261023113200_stage_flow_dependency_guards.sql',
  );

  it('renders work, test, check, and QC in quote order, with one canonical work item and site check', () => {
    expect(quotationEditor).toMatch(/kind\s*===\s*'qc'/);
    expect(quotationEditor).toMatch(/kind\s*===\s*'work'/);
    expect(quotationEditor).toContain('Use selected item or create new');
    expect(quotationEditor).toContain('Move item here');
    expect(screen).toContain('projectStageExecutionFlow({');
    expect(screen).toContain('sequence.map((step) =>');
    expect(screen).toContain('renderCheck(step.index)');
    expect(screen).toContain('renderQc([step.index], step.earlyQc)');
    expect(screen).toContain('earlyQc={earlyQc}');
    expect(qc).toContain('topicIndices');
    expect(qc).toContain('stageStatus');
  });

  it('keeps signed quote revision gate, validates JSON and never generates new QC check rows', () => {
    expect(importer).toContain(
      'Stage guidance revision does not match the frozen project timeline',
    );
    expect(importer).toContain("coalesce(v_item.value->'flow','[]'::jsonb)");
    expect(importer).toContain("'flow',g.flow");
    expect(importer).not.toContain('insert into private.site_checks');
    expect(earlyQc).toContain("v_existing.status = 'in_progress'");
    expect(earlyQc).toContain("step.value->>'kind'='qc'");
    expect(dependencies).toContain(
      'Complete the preceding quotation work, test or QC checkpoint first',
    );
    expect(dependencies).toContain(
      'private.construction_stage_qc_item_reviews',
    );
  });
});

describe('quotation work sequence exposes real payment, edit and delete controls', () => {
  const editor = read('../quotations/stage-execution-flow-editor.tsx');
  const schedule = read('../quotations/payment-schedule-editor.tsx');
  const program = read('../quotations/construction-program-editor.tsx');
  const handoff = read('./project-milestone-timeline.tsx');
  const migration = read(
    '../../../../../../packages/database/supabase/migrations/20261023133000_payment_stage_flow_references.sql',
  );
  it('links existing agreed milestone and never records a receipt from a sequence step', () => {
    expect(editor).toContain('<option value="payment">Payment</option>');
    expect(editor).toContain('Linked payment milestone');
    expect(editor).toMatch(
      /payments\.find\(\(row\)\s*=>\s*row\.index\s*===\s*step\.index\)/,
    );
    expect(editor).not.toContain('recordPayment(');
    expect(schedule).toContain('<ConstructionProgramEditor');
    expect(program).toContain('stageCodes: paymentStageCodes(');
    expect(program).toContain('paymentAllocations(');
    expect(handoff).toContain('return renderPayment(step.index)');
    expect(handoff).toContain('View payment status in Finance');
    expect(migration).toContain("''payment'' then true");
  });
  it('supports in-place label edits and protected deletes without deleting finance rows', () => {
    expect(editor).toContain('✎ Edit');
    expect(editor).toContain('Save changes');
    expect(editor).toMatch(
      /deleteStageExecutionStep\(value,\s*position,\s*code\)/,
    );
    expect(editor).toContain('Mandatory structural check');
    expect(editor).toContain(
      'The quotation payment schedule will stay unchanged.',
    );
    expect(schedule).toContain('aria-label="Remove milestone"');
    expect(schedule).toContain('all.filter((_, i) => i !== index)');
  });
});
