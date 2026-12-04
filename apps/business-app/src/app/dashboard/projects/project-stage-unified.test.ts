import { describe, it } from 'vitest';
import { expectSource as expect } from '../source-test-expect';
import { readFileSync } from 'node:fs';
const read = (file: string) =>
  readFileSync(new URL(file, import.meta.url), 'utf8');

describe('One work item owns its progress and material workflow', () => {
  const screen = read('./project-v2-view.tsx');
  // The milestone timeline replaced the legacy project stage panels on
  // 2026-11-14 (1e6139a55, 989c4dde9); stage work now renders there.
  const timeline = read('./project-milestone-timeline.tsx');
  const card = read('./project-work-item-card.tsx');
  const workActions = read('./[id]/site/work-item-actions.ts');
  const activity = read('./project-stage-checklist-item.tsx');
  const forms = read('./project-v2-forms.tsx');
  const actions = read('./[id]/site/stage-checklist-actions.ts');
  // Each work item card has its own material request, scoped to that item.
  // The legacy stage-wide "Earlier stage material requests" list and the
  // "Materials required for this work" suggestions have no successor.
  it('places order and delivery actions alongside a real work item without duplicating them', () => {
    expect(timeline).toContain(
      'Number(material.activity_index) === item.index',
    );
    expect(card).toContain('<MaterialRequestSheet');
    expect(card).toContain('stageId={item.stageId} index={item.index}');
    expect(workActions).toContain(
      "'project_work_item_material_request' as never, { p_org: org, p_project: parsed.projectId, p_stage: parsed.stageId, p_index: parsed.index",
    );
    expect(screen).not.toContain('Materials to plan & request (');
    expect(screen).not.toContain('pv2-command-stage-actions');
    expect(activity).toContain('Materials & orders');
    expect(activity).toContain('setMaterialsOpen(open=>!open)');
    expect(activity).toContain('hidden={!materialsOpen}');
    expect(activity).toContain('target.open=true');
    expect(activity).toContain('individual.open=true');
  });
  // Bulk check entry and the "Evidence & reports to collect" panel went with
  // the legacy panels. Each inspection topic is listed once as a site check,
  // and the stage has one QC review covering every topic.
  it('keeps one canonical inspection checklist and one QC review for each stage', () => {
    expect(timeline).toContain(
      'return stage.inspectionTopics.map((title, index) =>',
    );
    expect(timeline).toContain('siteChecks.map((check) =>');
    expect(timeline).toContain(
      'topicIndices={stage.inspectionTopics.map((_, index) => index)}',
    );
    expect(timeline.split('<StageOnsiteQcReview')).toHaveLength(2);
    expect(activity).toContain('checksHref');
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

  // The project screen stopped rendering the quote-ordered step list when the
  // legacy panels were removed (989c4dde9). The editor's "Move selected item
  // here" picker was replaced by inline Edit/Delete in 2d26ff17a.
  it('defines work, test, check and QC steps in the quotation and scopes QC reviews by topic', () => {
    expect(quotationEditor).toContain("kind==='qc'");
    expect(quotationEditor).toContain("kind==='work'");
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

// The payment schedule editor no longer remaps sequence links when a
// milestone row is removed: #437 (d78949793) replaced its payment rows with
// reusable stages, after 8223ac808 dropped the stageCodes lookup. The project
// screen's payment-step links went with the legacy panels (989c4dde9).
describe('quotation work sequence exposes real payment, edit and delete controls', () => {
  const editor = read('../quotations/stage-execution-flow-editor.tsx');
  const migration = read(
    '../../../../../../packages/database/supabase/migrations/20261023133000_payment_stage_flow_references.sql',
  );
  it('links existing agreed milestone and never records a receipt from a sequence step', () => {
    expect(editor).toContain('<option value="payment">Payment</option>');
    expect(editor).toContain('Linked payment milestone');
    expect(editor).toContain('payments.find(row=>row.index===step.index)');
    expect(editor).not.toContain('recordPayment(');
    expect(migration).toContain("''payment'' then true");
  });
  it('supports in-place label edits and protected deletes without deleting finance rows', () => {
    expect(editor).toContain('✎ Edit');
    expect(editor).toContain('Save changes');
    expect(editor).toContain('deleteStageExecutionStep(value,position,code)');
    expect(editor).toContain('Mandatory structural check');
    expect(editor).toContain(
      'The quotation payment schedule will stay unchanged.',
    );
  });
});
