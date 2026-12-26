import type { WorkspaceData, Stage } from './project-v2-data';
import { stringValue, pretty, shortDate } from './project-format';
import { projectTimelineStages } from './project-visible-stages';
import {
  projectWorkItems,
  flowRole,
  measurementPrompts,
  isActionableWork,
  stageLabel,
  type WorkItem,
} from './project-flow';
import { WorkItemCard, type WorkItemView } from './project-work-item-card';
import { StageChecklistItem } from './project-stage-checklist-item';
import { StageOnsiteQcReview } from './project-onsite-qc-review';
import { ProjectStagePaymentLinker } from './project-stage-payment-linker';
import {
  legacyStagePaymentMilestones,
  projectStageExecutionFlow,
  type RenderedStageStep,
} from './project-stage-execution-flow';
import { stagePlanPreview } from './project-stage-schedule-preview';
import { ProjectItemSchedule } from './project-item-schedule';
import { StageButton } from './project-flow-controls';
import { ProjectStageRecoveryControls } from './project-stage-recovery-controls';
import { ProjectStageLifecycleReview } from './project-stage-lifecycle-context';
import { RccSubstageGroups } from './project-rcc-substage-groups';
import { ProjectMilestoneAutoScroll } from './project-milestone-stage-list';
import { ProjectMilestoneStageCarousel } from './project-milestone-stage-carousel';
import {
  ProjectDesignPaymentAndAgreement,
  ProjectDesignPlansWorkflow,
} from './project-design-stage-workflow';
import { designSubstageDisplayStatus } from './project-design-stage-status';
import { displayStageQcStatus } from './project-stage-qc-status';
import { PrepareAgreement, ProjectForm } from './project-v2-forms';
import {
  CuringRounds,
  CuringPlanForm,
  type CuringRoundView,
} from './project-curing-card';
import './project-milestone-timeline.css';
import './project-rcc-substage-groups.css';

const zone = 'Asia/Kolkata';
const dayKey = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
const displayDay = (value: string) =>
  value
    ? new Date(value + 'T12:00:00Z').toLocaleDateString('en-IN', {
        timeZone: zone,
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : 'Not scheduled';
const addDays = (value: string, days: number) => {
  const d = new Date(value + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const dayDistance = (later: string, earlier: string) =>
  Math.round(
    (Date.parse(later + 'T00:00:00Z') - Date.parse(earlier + 'T00:00:00Z')) /
      86400000,
  );
const durationByCode: Record<string, number> = {
  PRECONSTRUCTION: 10,
  DESIGN: 8,
  SITE_PREP: 18,
  FOUNDATION: 10,
  PLINTH: 10,
  RCC: 18,
  MASONRY: 55,
  INTERNAL_PLASTER: 25,
  EXTERNAL_PLASTER: 25,
  TILES: 18,
  DOORS: 18,
  PLUMBING_PAINT: 18,
  HANDOVER: 7,
};
const isComplete = (status: string) =>
  ['completed', 'passed', 'certified', 'skipped'].includes(status);
const isStageFinished = (status: string) =>
  isComplete(status) || status === 'qc_passed';
const itemPlanKey = (stageId: string, kind: string, index: number) =>
  stageId + ':' + kind + ':' + index;
const DESIGN_STAGE_CODES = ['PRECONSTRUCTION', 'DESIGN', 'SITE_PREP'];
const DESIGN_SUBSTAGE_TITLES: Record<string, string> = {
  PRECONSTRUCTION: 'Design payment & agreement',
  DESIGN: 'Plans',
  SITE_PREP: 'Site marking, excavation & soil test',
};
function milestoneNumber(stage: Stage, floorCodes: string[]) {
  const code = stage.template_code.split('/')[0] ?? '';
  if (
    [
      'QUOTED_SCOPE',
      'PRECONSTRUCTION',
      'DESIGN',
      'SITE_PREP',
      'SITE_SURVEY',
      'DESIGN_APPROVAL',
    ].includes(code)
  )
    return 1;
  if (['FOUNDATION', 'PLINTH'].includes(code)) return 2;
  const floorIndex = Math.max(0, floorCodes.indexOf(stage.floor_code ?? ''));
  const count = Math.max(floorCodes.length, 1);
  const groupIndex: Record<string, number> = {
    RCC: 0,
    MASONRY: 1,
    INTERNAL_PLASTER: 2,
    EXTERNAL_PLASTER: 3,
    TILES: 4,
    DOORS: 5,
    PLUMBING_PAINT: 6,
    HANDOVER: 7,
  };
  return 3 + (groupIndex[code] ?? 0) * count + floorIndex;
}
function milestoneFamily(stage: Stage) {
  const code = stage.template_code.split('/')[0] ?? '';
  const names: Record<string, string> = {
    PRECONSTRUCTION: 'Advance & project confirmation',
    DESIGN: 'Advance & project confirmation',
    SITE_PREP: 'Advance & project confirmation',
    FOUNDATION: 'Foundation & plinth',
    PLINTH: 'Foundation & plinth',
    RCC: 'Floor slab structure',
    MASONRY: 'Room marking & brickwork',
    INTERNAL_PLASTER: 'Plastering & concealed services',
    EXTERNAL_PLASTER: 'Outer plaster & elevation',
    TILES: 'Tiles selection & installation',
    DOORS: 'Doors, painting & electrical wiring',
    PLUMBING_PAINT: 'Plumbing, final wiring & finishing',
    HANDOVER: 'Handover',
  };
  return names[code] ?? stage.title;
}

export function ProjectMilestoneTimeline({ d }: { d: WorkspaceData }) {
  const stages = projectTimelineStages(d.stages);
  const designStages = DESIGN_STAGE_CODES.flatMap((code) => {
    const stage = stages.find(
      (row) => row.template_code.split('/')[0] === code,
    );
    return stage ? [stage] : [];
  });
  const designStageIds = new Set(designStages.map((stage) => stage.id));
  const timelineCards = [
    ...(designStages.length
      ? [{ id: 'design-stage', title: 'Design stage', stages: designStages }]
      : []),
    ...stages
      .filter((stage) => !designStageIds.has(stage.id))
      .map((stage) => ({
        id: stage.id,
        title: stageLabel(stage),
        stages: [stage],
      })),
  ];
  const site = d.site;
  const role = flowRole({
    canManage: site?.canManage === true,
    siteRole: site?.role ?? '',
    qcReviewer: d.stageQc.canReview && !site?.canManage,
  });
  const executing = site?.stage === 'execution';
  const canWork = executing && (role === 'owner' || role === 'engineer');
  const canRequest = canWork || site?.role === 'procurement';
  const canPlan =
    d.permissions.manage ||
    [
      'manager',
      'project_manager',
      'site_engineer',
      'site_supervisor',
      'supervisor',
    ].includes(site?.role ?? '');
  const planningMode = role === 'engineer' ? 'site' : 'full';
  const today = dayKey(new Date());
  // eslint-disable-next-line react-hooks/purity -- This render-time timestamp is used to calculate a live project timeline.
  const tomorrow = dayKey(new Date(Date.now() + 86400000));
  const photos = (site?.media ?? [])
    .filter((row) => stringValue(row.mime).startsWith('image/'))
    // Many photos share a camera filename; show what and when instead.
    .map((row) => ({
      id: row.id,
      filename:
        (stringValue(row.caption) || stringValue(row.filename)) +
        ' · ' +
        shortDate(row.created_at),
    }));
  const people = new Map(
    (site?.memberOptions ?? []).map((person) => [person.id, person.label]),
  );
  const engineers = (site?.team ?? [])
    .filter(
      (person) =>
        person.active === true &&
        ['site_engineer', 'manager'].includes(stringValue(person.role)),
    )
    .map((person) => ({
      id: stringValue(person.user_id),
      label:
        people.get(stringValue(person.user_id)) ??
        pretty(stringValue(person.role)),
    }));
  const materials = site?.materials ?? [];
  const linkablePayments = legacyStagePaymentMilestones(d);
  const materialStage = new Map(
    d.links
      .filter((link) => link.kind === 'material')
      .map((link) => [link.record_id, link.stage_id]),
  );
  const items = projectWorkItems({
    stages,
    work: d.stageProgress.work,
    optional: d.flow.optional,
    plans: d.itemPlans,
    execution: d.stageExecution,
  });
  const guideFor = (
    stageId: string,
    kind: 'work' | 'material' | 'check' | 'test' | 'qc',
    index: number,
  ) =>
    d.stageGuidance
      .find((row) => row.stageId === stageId)
      ?.guides.find((guide) => guide.kind === kind && guide.index === index);
  const guideCard = (guide: ReturnType<typeof guideFor>) => {
    if (!guide || (!guide.text && !guide.videoUrl)) return null;
    const title =
      guide.kind === 'work'
        ? 'Work instructions'
        : guide.kind === 'qc'
          ? 'QC method and acceptance'
          : 'Check instructions';
    return (
      <aside className="pmt-item-guide">
        <strong>{title}</strong>
        {guide.text && <p>{guide.text}</p>}
        {guide.videoUrl && (
          <a href={guide.videoUrl} target="_blank" rel="noopener noreferrer">
            Watch guide video ↗
          </a>
        )}
      </aside>
    );
  };
  const startDate = dayKey(new Date(d.project.createdAt));
  const floorCodes = [
    ...new Set(
      stages
        .map((stage) => stage.floor_code)
        .filter((code): code is string => Boolean(code)),
    ),
  ];
  const estimated = new Map<string, { start: string; finish: string }>();
  const floorIndex = (stage: Stage) =>
    Math.max(0, floorCodes.indexOf(stage.floor_code ?? ''));
  const prior = (code: string, stage: Stage) => {
    const matches = stages.filter(
      (row) => row.template_code.split('/')[0] === code,
    );
    const match = stage.floor_code
      ? (matches.find((row) => row.floor_code === stage.floor_code) ??
        matches.find((row) => !row.floor_code))
      : (matches.find((row) => !row.floor_code) ?? matches[0]);
    return match ? estimated.get(match.id) : undefined;
  };
  const estimateRank: Record<string, number> = {
    PRECONSTRUCTION: 0,
    DESIGN: 1,
    SITE_PREP: 2,
    FOUNDATION: 3,
    PLINTH: 4,
    RCC: 5,
    MASONRY: 6,
    INTERNAL_PLASTER: 7,
    EXTERNAL_PLASTER: 8,
    TILES: 9,
    DOORS: 10,
    PLUMBING_PAINT: 11,
    HANDOVER: 12,
  };
  const estimateStages = [...stages].sort(
    (a, b) =>
      (estimateRank[a.template_code.split('/')[0] ?? ''] ?? 20) -
        (estimateRank[b.template_code.split('/')[0] ?? ''] ?? 20) ||
      floorIndex(a) - floorIndex(b) ||
      a.sequence - b.sequence,
  );
  for (const stage of estimateStages) {
    const code = stage.template_code.split('/')[0] ?? '';
    const days = durationByCode[code] ?? 10;
    let start = startDate;
    if (code === 'DESIGN')
      start = addDays(prior('PRECONSTRUCTION', stage)?.finish ?? startDate, 1);
    else if (code === 'SITE_PREP')
      start = addDays(prior('DESIGN', stage)?.finish ?? startDate, 1);
    else if (code === 'FOUNDATION')
      start = addDays(prior('SITE_PREP', stage)?.finish ?? startDate, 1);
    else if (code === 'PLINTH')
      start = addDays(prior('FOUNDATION', stage)?.finish ?? startDate, 1);
    else if (code === 'RCC') {
      // A floor's columns and slab rest on the slab below: start after it.
      const below = floorIndex(stage)
        ? stages.find(
            (row) =>
              row.template_code.split('/')[0] === 'RCC' &&
              row.floor_code === floorCodes[floorIndex(stage) - 1],
          )
        : undefined;
      start = addDays(
        (below && estimated.get(below.id)?.finish) ??
          prior('PLINTH', stage)?.finish ??
          startDate,
        1,
      );
    } else if (code === 'MASONRY')
      start = addDays(prior('RCC', stage)?.finish ?? startDate, 1);
    else if (code === 'INTERNAL_PLASTER')
      // Plaster only after that floor's brickwork (with its curing) is done.
      start = addDays(prior('MASONRY', stage)?.finish ?? startDate, 1);
    else if (code === 'EXTERNAL_PLASTER')
      start = addDays(prior('INTERNAL_PLASTER', stage)?.start ?? startDate, 10);
    else if (code === 'TILES')
      start = addDays(prior('INTERNAL_PLASTER', stage)?.finish ?? startDate, 1);
    else if (code === 'DOORS')
      start = addDays(prior('TILES', stage)?.finish ?? startDate, 1);
    else if (code === 'PLUMBING_PAINT')
      start = addDays(prior('DOORS', stage)?.finish ?? startDate, 1);
    else if (code === 'HANDOVER') {
      const finish =
        [...estimated.values()]
          .map((row) => row.finish)
          .sort()
          .at(-1) ?? startDate;
      start = addDays(finish, 1);
    } else if (code !== 'PRECONSTRUCTION')
      start = addDays(startDate, Math.max(stage.sequence, 0) * 5);
    const finish = addDays(start, Math.max(days - 1, 0));
    estimated.set(stage.id, { start, finish });
  }
  const plansByKey = new Map(
    d.itemPlans.map((plan) => [
      itemPlanKey(plan.stageId, plan.kind, plan.index),
      plan,
    ]),
  );
  const planFor = (stageId: string, kind: string, index: number) =>
    plansByKey.get(itemPlanKey(stageId, kind, index));
  const estimatedItemDate = (item: WorkItem) => {
    const window = estimated.get(item.stage.id);
    if (!window) return startDate;
    const rows = grouped.get(item.stage.id) ?? [];
    const days =
      durationByCode[item.stage.template_code.split('/')[0] ?? ''] ?? 10;
    const slot = rows.length
      ? Math.floor((item.index * days) / rows.length)
      : 0;
    return addDays(window.start, Math.min(slot, Math.max(days - 1, 0)));
  };
  const windowFor = (stage: Stage) => {
    const planned = d.itemPlans.filter(
      (plan) =>
        plan.stageId === stage.id && plan.plannedStart && plan.plannedFinish,
    );
    if (!planned.length) return estimated.get(stage.id)!;
    return {
      start: planned.map((plan) => plan.plannedStart).sort()[0]!,
      finish: planned
        .map((plan) => plan.plannedFinish)
        .sort()
        .at(-1)!,
    };
  };
  const checkBaselineDate = (stage: Stage, index: number, count: number) => {
    const range = estimated.get(stage.id) ?? {
      start: startDate,
      finish: startDate,
    };
    const span = Math.max(0, dayDistance(range.finish, range.start));
    return addDays(
      range.start,
      count > 1 ? Math.floor((index * span) / (count - 1)) : span,
    );
  };
  const workVariance = (item: WorkItem, baseline: string) => {
    if (item.status === 'skipped')
      return { label: 'Not applicable', tone: 'neutral' };
    const completion = d.flow.events
      .filter(
        (event) =>
          event.stageId === item.stage.id &&
          event.index === item.index &&
          event.action === 'complete',
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (item.status === 'completed') {
      if (!completion?.createdAt) return { label: 'Completed', tone: 'done' };
      const delta = dayDistance(
        dayKey(new Date(completion.createdAt)),
        baseline,
      );
      return delta < 0
        ? { label: Math.abs(delta) + 'd early', tone: 'early' }
        : delta > 0
          ? { label: delta + 'd late', tone: 'late' }
          : { label: 'On baseline', tone: 'done' };
    }
    const delta = dayDistance(today, baseline);
    return delta > 0
      ? { label: 'Delayed ' + delta + 'd', tone: 'late' }
      : delta === 0
        ? { label: 'Due today', tone: 'due' }
        : { label: 'On track', tone: 'neutral' };
  };
  const grouped = new Map<string, WorkItem[]>();
  for (const item of items)
    grouped.set(item.stage.id, [...(grouped.get(item.stage.id) ?? []), item]);
  const view = (item: WorkItem): WorkItemView => {
    const p = plansByKey.get(itemPlanKey(item.stage.id, 'work', item.index));
    return {
      key: item.key,
      stageId: item.stage.id,
      index: item.index,
      title: item.title,
      stageLabel: stageLabel(item.stage),
      status: item.status,
      stageStatus: item.stageStatus,
      blockers: item.blockers,
      optional: item.optional,
      assigneeId: item.assigneeId,
      assigneeLabel: item.assigneeId
        ? item.assigneeId === d.flow.userId
          ? 'You'
          : (people.get(item.assigneeId) ?? 'Assigned')
        : '',
      crew: item.crew,
      skipReason: item.skipReason,
      measurements: item.measurements,
      prompts: measurementPrompts(item.title),
      planned: p?.plannedStart
        ? shortDate(p.plannedStart)
        : displayDay(estimatedItemDate(item)),
      hasPhoto: Boolean(item.photoId),
      openMaterials: materials.filter(
        (material) =>
          materialStage.get(material.id) === item.stage.id &&
          stringValue(material.activity_index) === String(item.index) &&
          ['requested', 'approved', 'ordered'].includes(
            stringValue(material.status),
          ),
      ).length,
    };
  };
  const card = (item: WorkItem) => {
    const p = plansByKey.get(itemPlanKey(item.stage.id, 'work', item.index));
    const baseline = estimatedItemDate(item);
    const variance = workVariance(item, baseline);
    return (
      <div className="pmt-work" key={item.key}>
        <WorkItemCard
          projectId={d.project.id}
          item={view(item)}
          canWork={canWork}
          canOwn={role === 'owner'}
          canRequest={canRequest}
          engineers={engineers}
          boq={d.flow.boq}
          tomorrow={tomorrow}
        />
        {guideCard(guideFor(item.stage.id, 'work', item.index))}
        <div className="pmt-work-timing">
          <span>Baseline · {displayDay(baseline)}</span>
          <span className={'pmt-variance ' + variance.tone}>
            {variance.label}
          </span>
        </div>
        <ProjectItemSchedule
          projectId={d.project.id}
          stageId={item.stage.id}
          kind="work"
          index={item.index}
          title={item.title}
          item={p}
          canPlan={canPlan}
          baselineStart={baseline}
          baselineFinish={baseline}
          planningMode={planningMode}
          today={today}
        />
      </div>
    );
  };
  const todayItems = items.filter((item) => {
    const plan = plansByKey.get(itemPlanKey(item.stage.id, 'work', item.index));
    const when = plan?.plannedStart ?? estimatedItemDate(item);
    return when === today && isActionableWork(item);
  });
  const todayStageIndex = timelineCards.findIndex((card) =>
    card.stages.some((stage) =>
      todayItems.some((item) => item.stage.id === stage.id),
    ),
  );
  const tomorrowItems = items.filter((item) => {
    const plan = plansByKey.get(itemPlanKey(item.stage.id, 'work', item.index));
    const when = plan?.plannedStart ?? estimatedItemDate(item);
    return when === tomorrow && isActionableWork(item);
  });
  const workDone = items.filter((item) => isComplete(item.status)).length;
  const delayedItems = items.filter(
    (item) =>
      !isComplete(item.status) &&
      dayDistance(today, estimatedItemDate(item)) > 0,
  );
  const progress = items.length
    ? Math.round((workDone * 100) / items.length)
    : 0;
  if (!stages.length) {
    const quote = d.quotations[0];
    const canPrepare = Boolean(
      quote && d.permissions.manage && d.permissions.finance && !d.agreement,
    );
    let quoteOffset = 0;
    const quoteStages = (d.quotePlan?.stages ?? []).map((stage) => {
      const code = stage.code.split('/')[0] ?? stage.code;
      const days = durationByCode[code] ?? 10;
      const start = addDays(startDate, quoteOffset);
      const finish = addDays(start, Math.max(days - 1, 0));
      // eslint-disable-next-line react-hooks/immutability -- This callback handles an external editor message and updates React state.
      quoteOffset += days;
      return { ...stage, start, finish };
    });
    return (
      <div className="pmt">
        <header className="pmt-hero">
          <div>
            <span className="pmt-kicker">
              Construction project · quotation plan
            </span>
            <h1>Project milestones</h1>
          </div>
          <div className="pmt-progress">
            <strong>{d.quotePlan?.floors.length ?? 0} floors</strong>
            <span>{d.quotePlan?.quoteNumber ?? 'Accepted quotation'}</span>
          </div>
        </header>
        {!d.agreement && (
          <section className="pmt-curing">
            <div className="pmt-section-title">
              <div>
                <h2>Confirm the project to activate milestones</h2>
                <p>
                  The owner can upload the offline agreement or record the
                  homeowner’s agreement to the final quotation.
                </p>
              </div>
            </div>
            {canPrepare && quote ? (
              <PrepareAgreement
                projectId={d.project.id}
                revisionId={quote.revisionId}
              />
            ) : (
              <p className="pmt-empty">
                Project manager and Finance permissions are required to prepare
                the project agreement.
              </p>
            )}
          </section>
        )}
        <section className="pmt-timeline">
          <div className="pmt-timeline-head">
            <div>
              <h2>Quotation-based timeline</h2>
            </div>
            <span>{quoteStages.length} milestones</span>
          </div>
          {quoteStages.map((stage, index) => (
            <details
              className="pmt-stage"
              key={stage.code + ':' + index}
              open={index === 0}
            >
              <summary>
                <span className="pmt-number">
                  {String(
                    milestoneNumber(
                      {
                        template_code: stage.code,
                        floor_code: stage.floor,
                      } as Stage,
                      d.quotePlan?.floors.map((floor) => floor.code) ?? [],
                    ),
                  ).padStart(2, '0')}
                </span>
                <span className="pmt-stage-name">
                  <strong>
                    {stage.floor ? pretty(stage.floor) + ' · ' : ''}
                    {stage.title}
                  </strong>
                  <small>
                    {stage.activities.length} works · {stage.checks.length}{' '}
                    checks · {stage.phase}
                  </small>
                </span>
                <span className="pmt-dates">
                  {displayDay(stage.start)} – {displayDay(stage.finish)}
                  <small>Estimated dates</small>
                </span>
                <span className="pmt-status">Not started</span>
                <span className="pmt-chevron">⌄</span>
              </summary>
              <div className="pmt-stage-body">
                <ul className="pmt-quote-items">
                  {stage.activities.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
                {!!stage.checks.length && (
                  <p className="pmt-explanation">
                    Checks: {stage.checks.join(' · ')}
                  </p>
                )}
              </div>
            </details>
          ))}
        </section>
      </div>
    );
  }
  const rounds: CuringRoundView[] = (d.flow.curing?.rounds ?? []).map(
    (round) => {
      // eslint-disable-next-line react-hooks/purity -- This render-time timestamp is used to calculate a live project timeline.
      const age = Date.now() - new Date(round.roundAt).getTime();
      return {
        key: round.planId + round.roundAt,
        planId: round.planId,
        title: round.title,
        roundAt: round.roundAt,
        time: new Intl.DateTimeFormat('en-GB', {
          timeZone: zone,
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(round.roundAt)),
        day:
          dayKey(new Date(round.roundAt)) === today
            ? 'Today'
            : dayKey(new Date(round.roundAt)) === tomorrow
              ? 'Tomorrow'
              : shortDate(round.roundAt),
        status: round.status,
        late: round.late,
        remarks: round.remarks,
        hasPhoto: round.hasPhoto,
        recordable:
          round.status !== 'recorded' && age <= 86400000 && age >= -30 * 60000,
      };
    },
  );
  const roundSlots = ['Morning', 'Afternoon', 'Evening'];
  const checkStatus = (stageId: string, title: string) =>
    d.stageProgress.checks.find(
      (row) =>
        stringValue(row.stage_id) === stageId &&
        stringValue(row.title).toLowerCase() === title.toLowerCase(),
    );
  const stageExecution = (stage: Stage) =>
    d.stageExecution.find((row) => row.stageId === stage.id);
  const stageItemsFor = (stage: Stage) => grouped.get(stage.id) ?? [];
  const siteChecksFor = (stage: Stage) => {
    const code = stage.template_code.split('/')[0];
    if (code === 'PRECONSTRUCTION' || code === 'DESIGN') return [];
    return stage.inspectionTopics.map((title, index) => {
      const record = checkStatus(stage.id, title);
      return {
        title,
        index,
        status: stringValue(record?.status) || 'pending',
        notes: stringValue(record?.notes),
        photoId: stringValue(record?.photo_id),
      };
    });
  };
  const stageStatusFor = (stage: Stage) => {
    const code = stage.template_code.split('/')[0] ?? '';
    const storedStatus =
      stageExecution(stage)?.status ?? stage.status ?? 'not_started';
    if (!DESIGN_STAGE_CODES.includes(code)) return storedStatus;

    const workItems = stageItemsFor(stage);
    const checks = siteChecksFor(stage);
    return designSubstageDisplayStatus({
      code,
      storedStatus,
      agreementAuthorized: d.agreement?.authorized === true,
      design: d.flow.design,
      allWorkComplete:
        workItems.length > 0 &&
        workItems.every((item) => isComplete(item.status)),
      allChecksComplete:
        checks.length > 0 && checks.every((check) => isComplete(check.status)),
    });
  };
  const stageDisplayStatusFor = (stage: Stage) =>
    displayStageQcStatus(
      stageStatusFor(stage),
      stage.inspectionTopics,
      d.stageQc.records.filter((record) => record.stage_id === stage.id),
    );
  const stageStatusLabel = (stage: Stage) =>
    pretty(stageDisplayStatusFor(stage));
  // The current stage is the first one not finished on site: completed,
  // QC-passed and derived design sub-stages all count as finished.
  const current = stages.find(
    (stage) => !isStageFinished(stageDisplayStatusFor(stage)),
  );
  const currentIndex = current
    ? timelineCards.findIndex((card) =>
        card.stages.some((stage) => stage.id === current.id),
      )
    : -1;
  const firstStageIndex =
    todayStageIndex >= 0
      ? todayStageIndex
      : currentIndex >= 0
        ? currentIndex
        : // Every stage finished: open the last one (handover).
          Math.max(0, timelineCards.length - 1);
  const handedOver = d.site?.stage === 'handover';
  const nextStage =
    currentIndex >= 0
      ? timelineCards[currentIndex + 1]?.stages.at(0)
      : undefined;
  const renderStageContent = (stage: Stage) => {
    const code = stage.template_code.split('/')[0] ?? '';
    const stageItems = stageItemsFor(stage);
    const completed = stageItems.filter((item) =>
      isComplete(item.status),
    ).length;
    const stageStatus = stageStatusFor(stage);
    const siteChecks = siteChecksFor(stage);
    const actualQc = d.stageQc.records.filter(
      (record) => record.stage_id === stage.id,
    );
    const stagePhotos = photos;
    const guidance = d.stageGuidance.find((row) => row.stageId === stage.id);
    const plannedMaterials = guidance?.materials ?? [];
    const orderedFlow = guidance?.flow ?? [];
    const complete = isStageFinished(stageStatus);
    const tests = new Set(
      orderedFlow
        .filter((step) => step.kind === 'test')
        .map((step) => step.index),
    );
    const sequence = projectStageExecutionFlow({
      flow: orderedFlow,
      workIndices: stageItems.map((item) => item.index),
      checkCount: siteChecks.length,
      materialCount: plannedMaterials.length,
      paymentCount: d.quotePaymentTriggers.length,
      includeDefaultQc: !DESIGN_STAGE_CODES.includes(code),
    });
    const renderMaterial = (index: number) => {
      const material = plannedMaterials[index];
      if (!material) return null;
      return (
        <div key={'material-' + index}>
          {guideCard(guideFor(stage.id, 'material', index))}
          <strong>{material}</strong>
          <ProjectItemSchedule
            projectId={d.project.id}
            stageId={stage.id}
            kind="material"
            index={index}
            title={material}
            item={planFor(stage.id, 'material', index)}
            canPlan={canPlan && !complete}
            planningMode={planningMode}
            today={today}
          />
        </div>
      );
    };
    const renderCheck = (index: number) => {
      const check = siteChecks[index];
      if (!check) return null;
      return (
        <div className="pmt-check" key={'check-' + index}>
          {guideCard(
            guideFor(stage.id, 'check', index) ??
              guideFor(stage.id, 'test', index),
          )}
          <StageChecklistItem
            projectId={d.project.id}
            stageId={stage.id}
            kind="check"
            index={index}
            title={check.title}
            status={check.status}
            notes={check.notes}
            photoId={check.photoId}
            photos={stagePhotos}
            canEdit={canWork}
            schedule={planFor(stage.id, 'check', index)}
            canPlan={canPlan && !complete}
            scheduleKind="check"
            baselineStart={checkBaselineDate(stage, index, siteChecks.length)}
            baselineFinish={checkBaselineDate(stage, index, siteChecks.length)}
            planningMode={planningMode}
            today={today}
          />
          {(tests.has(index) || planFor(stage.id, 'test', index)) && (
            <div>
              <strong>Test · {check.title}</strong>
              <ProjectItemSchedule
                projectId={d.project.id}
                stageId={stage.id}
                kind="test"
                index={index}
                title={check.title}
                item={planFor(stage.id, 'test', index)}
                canPlan={canPlan && !complete}
                planningMode={planningMode}
                today={today}
              />
            </div>
          )}
        </div>
      );
    };
    const renderQc = (indices: number[], earlyQc = false) => (
      <section className="pmt-subsection">
        {indices.map((index) => (
          <div key={'qc-guide-' + index}>
            {guideCard(guideFor(stage.id, 'qc', index))}
            <strong>QC · {stage.inspectionTopics[index]}</strong>
            <ProjectItemSchedule
              projectId={d.project.id}
              stageId={stage.id}
              kind="qc"
              index={index}
              title={stage.inspectionTopics[index]!}
              item={planFor(stage.id, 'qc', index)}
              canPlan={canPlan && !complete}
              planningMode={planningMode}
              today={today}
            />
          </div>
        ))}
        <StageOnsiteQcReview
          projectId={d.project.id}
          stageId={stage.id}
          stageName={stageLabel(stage)}
          topics={indices.map((index) => stage.inspectionTopics[index]!)}
          topicIndices={indices}
          stageStatus={stageStatus}
          earlyQc={earlyQc}
          canReview={d.stageQc.canReview || d.stageQc.isOwner}
          canManage={site?.canManage === true}
          inspectorAssigned={d.stageQc.inspectorAssigned}
          isOwner={d.stageQc.isOwner}
          records={actualQc}
          photos={stagePhotos}
          existingChecks={siteChecks.map((check) => ({
            title: check.title,
            photoId: check.photoId,
            status: check.status,
          }))}
        />
      </section>
    );
    const renderPayment = (index: number) => {
      const payment = d.quotePaymentTriggers[index];
      if (!payment || !d.permissions.finance || !d.agreement) return null;
      return (
        <section className="pmt-subsection">
          <h3>{payment.name}</h3>
          <p>
            Quotation payment checkpoint. Certification, invoicing and verified
            receipts remain separate Finance actions.
          </p>
          {d.permissions.payments && (
            <a
              href={
                '/dashboard/finance?tab=payments&contract_id=' +
                d.agreement.contractId
              }
            >
              View payment status in Finance
            </a>
          )}
        </section>
      );
    };
    const renderStep = (step: RenderedStageStep) => {
      if (step.kind === 'work') {
        const item = stageItems.find((work) => work.index === step.index);
        return item ? card(item) : null;
      }
      if (step.kind === 'check' || step.kind === 'test')
        return renderCheck(step.index);
      if (step.kind === 'qc') return renderQc([step.index], step.earlyQc);
      if (step.kind === 'material') return renderMaterial(step.index);
      return renderPayment(step.index);
    };

    return (
      <div className="pmt-stage-body">
        {code === 'PRECONSTRUCTION' && (
          <ProjectDesignPaymentAndAgreement data={d} />
        )}
        {code === 'DESIGN' && <ProjectDesignPlansWorkflow data={d} />}
        {sequence.length > 0 ? (
          <div
            className="pmt-ordered-flow"
            aria-label="Quotation execution order"
          >
            {sequence.map((step) => (
              <div
                key={step.kind + ':' + step.index}
                className="pmt-ordered-step"
              >
                {renderStep(step)}
              </div>
            ))}
          </div>
        ) : (
          <>
            {code === 'DESIGN' ? null : stageItems.length ? (
              code === 'RCC' ? (
                <RccSubstageGroups
                  stageId={stage.id}
                  title={
                    stage.floor_code
                      ? pretty(stage.floor_code) + ' structural work areas'
                      : 'Structural work areas'
                  }
                  activities={stageItems.map((item) => {
                    const plan = plansByKey.get(
                      itemPlanKey(stage.id, 'work', item.index),
                    );
                    const baseline = estimatedItemDate(item);
                    return {
                      index: item.index,
                      title: item.title,
                      status: item.status,
                      plannedStart: plan?.plannedStart ?? baseline,
                      plannedFinish: plan?.plannedFinish ?? baseline,
                    };
                  })}
                  completed={completed}
                  renderActivity={(workIndex) => {
                    const workItem = stageItems.find(
                      (item) => item.index === workIndex,
                    );
                    return workItem ? card(workItem) : null;
                  }}
                />
              ) : (
                <div className="pmt-work-list">{stageItems.map(card)}</div>
              )
            ) : (
              <p className="pmt-empty">
                No work items are available for this sub-stage.
              </p>
            )}
            {!!plannedMaterials.length &&
              !DESIGN_STAGE_CODES.includes(code) && (
                <section className="pmt-subsection pv2-legacy-material-planning">
                  <h3>Plan material delivery dates</h3>
                  <p>
                    Procurement, delivery updates and payment approvals are
                    separate.
                  </p>
                  {plannedMaterials
                    .slice(0, 50)
                    .map((_, index) => renderMaterial(index))}
                </section>
              )}
            {!!siteChecks.length && (
              <section className="pmt-subsection">
                <h3>
                  Site checks{' '}
                  <small>
                    Owner or site engineer · photo evidence required
                  </small>
                </h3>
                {siteChecks.map((check) => renderCheck(check.index))}
              </section>
            )}
            {stage.inspectionTopics.length > 0 &&
              !DESIGN_STAGE_CODES.includes(code) &&
              renderQc(stage.inspectionTopics.map((_, index) => index))}
          </>
        )}
        {!DESIGN_STAGE_CODES.includes(code) && linkablePayments.length > 0 && (
          <ProjectStagePaymentLinker
            projectId={d.project.id}
            stageId={stage.id}
            milestones={linkablePayments}
          />
        )}
        {canWork &&
          stageStatus === 'not_started' &&
          (stageExecution(stage)?.blockers.length ?? 0) === 0 &&
          ![
            'QUOTED_SCOPE',
            'PRECONSTRUCTION',
            'DESIGN',
            'DESIGN_APPROVAL',
            'SITE_SURVEY',
          ].includes(code) && (
            <StageButton
              projectId={d.project.id}
              stageId={stage.id}
              action="start"
              label="Start this sub-stage"
            />
          )}
        {canWork && stageStatus === 'in_progress' && code === 'SITE_PREP' && (
          <StageButton
            projectId={d.project.id}
            stageId={stage.id}
            action="mark_complete"
            label="Mark site preparation complete"
          />
        )}
        {canWork &&
          stageStatus === 'in_progress' &&
          code !== 'SITE_PREP' &&
          !DESIGN_STAGE_CODES.includes(code) && (
            <StageButton
              projectId={d.project.id}
              stageId={stage.id}
              action="submit_for_qc"
              label="Submit stage for QC"
            />
          )}
        <ProjectStageRecoveryControls
          data={d}
          stage={stage}
          execution={stageExecution(stage)}
        />
        <ProjectStageLifecycleReview
          projectId={d.project.id}
          stageId={stage.id}
        />
      </div>
    );
  };
  const scheduleSummary = (stage: Stage) => {
    const stagePlan = stagePlanPreview(d.itemPlans, stage.id, today);
    return (
      <span
        className={
          'pv2-stage-schedule-summary ' + (stagePlan.count ? 'is-planned' : '')
        }
      >
        <span aria-hidden="true">·</span>
        <span>
          {stagePlan.start && stagePlan.finish
            ? displayDay(stagePlan.start) + ' – ' + displayDay(stagePlan.finish)
            : 'Work dates not planned'}
          {stagePlan.hasWorkToday && <b> · Scheduled today</b>}
          {stagePlan.overlapsAnotherStage && <em> · Overlaps another stage</em>}
        </span>
      </span>
    );
  };
  const renderDesignStageCard = (cardIndex: number) => {
    const children = designStages;
    const ranges = children.map(windowFor);
    const baselineRange = {
      start: ranges.map((range) => range.start).sort()[0] ?? startDate,
      finish:
        ranges
          .map((range) => range.finish)
          .sort()
          .at(-1) ?? startDate,
    };
    const totalActivities = children.reduce(
      (total, stage) => total + stage.activities.length,
      0,
    );
    const totalChecks = children.reduce(
      (total, stage) => total + siteChecksFor(stage).length,
      0,
    );
    const totalItems = children.reduce(
      (total, stage) => total + stageItemsFor(stage).length,
      0,
    );
    const completedItems = children.reduce(
      (total, stage) =>
        total +
        stageItemsFor(stage).filter((item) => isComplete(item.status)).length,
      0,
    );
    const statuses = children.map(stageStatusFor);
    const displayStatus = statuses.every(
      (status) => isComplete(status) || status === 'completed',
    )
      ? 'completed'
      : statuses.some((status) =>
            ['in_progress', 'ready_for_qc'].includes(status),
          )
        ? 'in_progress'
        : 'not_started';
    const todaySubstageIndex = children.findIndex((stage) =>
      todayItems.some((item) => item.stage.id === stage.id),
    );
    const currentSubstageIndex = current
      ? children.findIndex((stage) => stage.id === current.id)
      : -1;
    const pendingSubstageIndex = children.findIndex(
      (stage) => !isComplete(stageStatusFor(stage)),
    );
    const openSubstageIndex =
      todaySubstageIndex >= 0
        ? todaySubstageIndex
        : currentSubstageIndex >= 0
          ? currentSubstageIndex
          : pendingSubstageIndex >= 0
            ? pendingSubstageIndex
            : 0;
    const daysOverBaseline = dayDistance(today, baselineRange.finish);
    const variance =
      displayStatus === 'completed'
        ? 'On track'
        : daysOverBaseline > 0
          ? 'Delayed ' + daysOverBaseline + 'd'
          : 'On track';

    return (
      <details
        id={'project-stage-' + cardIndex}
        className={
          'pmt-stage pmt-design-stage ' +
          (cardIndex === firstStageIndex ? 'is-current' : '')
        }
        data-stage-index={cardIndex}
        key="design-stage"
        open={cardIndex === firstStageIndex}
      >
        <summary>
          <span className="pmt-number">01</span>
          <span className="pmt-stage-name">
            <strong>Design stage</strong>
            <small>
              3 sub-stages · {totalActivities} works · {totalChecks} site checks
              · {completedItems}/{totalItems} complete
            </small>
          </span>
          <span className="pmt-dates">
            {displayDay(baselineRange.start)} –{' '}
            {displayDay(baselineRange.finish)}
            <small>Auto baseline</small>
            <small
              className={
                'pmt-stage-variance ' +
                (/late|Delayed/i.test(variance) ? 'late' : '')
              }
            >
              {variance}
            </small>
          </span>
          <span
            className={
              'pmt-status ' +
              (displayStatus === 'in_progress'
                ? 'active'
                : displayStatus === 'completed'
                  ? 'done'
                  : '')
            }
          >
            {pretty(displayStatus)}
          </span>
          <span className="pmt-chevron">⌄</span>
        </summary>
        <div className="pmt-design-substages">
          {children.map((stage, index) => {
            const code = stage.template_code.split('/')[0] ?? '';
            const stageItems = stageItemsFor(stage);
            const checks = siteChecksFor(stage);
            const completed = stageItems.filter((item) =>
              isComplete(item.status),
            ).length;
            const stageStatus = stageStatusFor(stage);
            const range = windowFor(stage);
            return (
              <details
                className="pmt-stage pmt-design-substage"
                key={stage.id}
                open={index === openSubstageIndex}
              >
                <summary>
                  <span className="pmt-number">
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="pmt-stage-name">
                    <strong>
                      {DESIGN_SUBSTAGE_TITLES[code] ?? stage.title}
                    </strong>
                    <small>
                      {stageItems.length
                        ? stage.activities.length + ' works'
                        : 'Plan workflow'}{' '}
                      · {checks.length} checks · {completed}/{stageItems.length}{' '}
                      complete
                    </small>
                    {scheduleSummary(stage)}
                  </span>
                  <span className="pmt-dates">
                    {displayDay(range.start)} – {displayDay(range.finish)}
                    <small>Auto baseline</small>
                  </span>
                  <span
                    className={
                      'pmt-status ' +
                      (stageStatus === 'in_progress'
                        ? 'active'
                        : isComplete(stageStatus)
                          ? 'done'
                          : '')
                    }
                  >
                    {stageStatusLabel(stage)}
                  </span>
                  <span className="pmt-chevron">⌄</span>
                </summary>
                {renderStageContent(stage)}
              </details>
            );
          })}
        </div>
      </details>
    );
  };
  const renderStageCard = (stage: Stage, cardIndex: number) => {
    const range = windowFor(stage);
    const stageItems = stageItemsFor(stage);
    const completed = stageItems.filter((item) =>
      isComplete(item.status),
    ).length;
    const checks = siteChecksFor(stage);
    const execution = stageExecution(stage);
    const stageStatus = stageStatusFor(stage);
    const displayStatus = stageDisplayStatusFor(stage);
    const baselineRange = estimated.get(stage.id) ?? range;
    const actualFinish = execution?.fieldFinishedAt;
    const completedDelta = actualFinish
      ? dayDistance(dayKey(new Date(actualFinish)), baselineRange.finish)
      : null;
    const daysOverBaseline = dayDistance(today, baselineRange.finish);
    const stageVariance =
      isComplete(stageStatus) && completedDelta !== null
        ? completedDelta < 0
          ? Math.abs(completedDelta) + 'd early'
          : completedDelta > 0
            ? completedDelta + 'd late'
            : 'On baseline'
        : daysOverBaseline > 0 && !isComplete(stageStatus)
          ? 'Delayed ' + daysOverBaseline + 'd'
          : 'On track';
    const visibleStatus = stageStatusLabel(stage);

    return (
      <details
        id={'project-stage-' + cardIndex}
        className={
          'pmt-stage ' + (cardIndex === firstStageIndex ? 'is-current' : '')
        }
        data-stage-index={cardIndex}
        key={stage.id}
        open={cardIndex === firstStageIndex}
      >
        <summary>
          <span className="pmt-number">
            {String(milestoneNumber(stage, floorCodes)).padStart(2, '0')}
          </span>
          <span className="pmt-stage-name">
            <strong>
              {stage.floor_code ? pretty(stage.floor_code) + ' · ' : ''}
              {stage.title}
            </strong>
            <small>
              {milestoneFamily(stage)} · {stage.activities.length} works ·{' '}
              {checks.length} checks · {completed}/{stageItems.length} complete
            </small>
            {scheduleSummary(stage)}
          </span>
          <span className="pmt-dates">
            {displayDay(baselineRange.start)} –{' '}
            {displayDay(baselineRange.finish)}
            <small>Auto baseline</small>
            <small
              className={
                'pmt-stage-variance ' +
                (/late|Delayed/i.test(stageVariance)
                  ? 'late'
                  : /early/i.test(stageVariance)
                    ? 'early'
                    : '')
              }
            >
              {stageVariance}
            </small>
          </span>
          <span
            className={
              'pmt-status ' +
              (stageStatus === 'in_progress'
                ? 'active'
                : isComplete(stageStatus) || displayStatus === 'qc_passed'
                  ? 'done'
                  : '')
            }
          >
            {visibleStatus}
          </span>
          <span className="pmt-chevron">⌄</span>
        </summary>
        {renderStageContent(stage)}
      </details>
    );
  };
  return (
    <div className="pmt">
      <header className="pmt-hero">
        <div>
          <span className="pmt-kicker">One project · one live timeline</span>
          <h1>Project milestones</h1>
        </div>
        <div className="pmt-progress">
          <strong>{progress}%</strong>
          <span>
            {workDone} of {items.length} work items complete
          </span>
          <i>
            <b style={{ width: progress + '%' }} />
          </i>
        </div>
      </header>

      <section className="pmt-metrics" aria-label="Project progress summary">
        <article>
          <span>Work complete</span>
          <strong>{progress}%</strong>
          <small>
            {workDone} of {items.length} work items
          </small>
        </article>
        <article>
          <span>Active milestone</span>
          <strong className="pmt-metric-name">
            {current ? stageLabel(current) : 'All milestones complete'}
          </strong>
          <small>
            {current
              ? 'Stage ' + milestoneNumber(current, floorCodes)
              : handedOver
                ? 'Handed over'
                : 'Ready for handover'}
          </small>
        </article>
        <article>
          <span>Today</span>
          <strong>{todayItems.length} works</strong>
          <small>{displayDay(today)}</small>
        </article>
        <article className={delayedItems.length ? 'at-risk' : ''}>
          <span>
            {delayedItems.length ? 'Behind baseline' : 'Next milestone'}
          </span>
          <strong className="pmt-metric-name">
            {delayedItems.length
              ? delayedItems.length + ' delayed'
              : nextStage
                ? stageLabel(nextStage)
                : handedOver
                  ? 'Project handed over'
                  : 'Project handover'}
          </strong>
          <small>
            {delayedItems.length
              ? 'Original dates remain fixed'
              : nextStage
                ? 'Stage ' + milestoneNumber(nextStage, floorCodes)
                : handedOver
                  ? 'Complete'
                  : 'Final review pending'}
          </small>
        </article>
      </section>

      {!current && stages.length > 0 && d.site?.canManage && (
        <section className="pmt-handover" aria-label="Project handover">
          {d.site.stage === 'handover' ? (
            <p role="status">
              <strong>Project handed over</strong>
            </p>
          ) : (
            <ProjectForm
              projectId={d.project.id}
              operation="handover"
              label="Complete handover"
            />
          )}
        </section>
      )}

      <section className="pmt-days" aria-label="Upcoming planned work">
        <article>
          <h2>
            Today <time>{displayDay(today)}</time>
          </h2>
          {todayItems.length ? (
            todayItems.slice(0, 5).map((item) => (
              <p key={item.key}>
                <span className="pmt-day-check" aria-hidden="true" />{' '}
                {item.title}
                <small>{stageLabel(item.stage)}</small>
              </p>
            ))
          ) : (
            <p className="pmt-empty">No work scheduled for today.</p>
          )}
        </article>
        <article>
          <h2>
            Tomorrow <time>{displayDay(tomorrow)}</time>
          </h2>
          {tomorrowItems.length ? (
            tomorrowItems.slice(0, 5).map((item) => (
              <p key={item.key}>
                <span className="pmt-day-check" aria-hidden="true" />{' '}
                {item.title}
                <small>{stageLabel(item.stage)}</small>
              </p>
            ))
          ) : (
            <p className="pmt-empty">No work scheduled for tomorrow.</p>
          )}
        </article>
      </section>

      {delayedItems.length > 0 && (
        <section className="pmt-delay-summary" aria-live="polite">
          <span className="pmt-delay-icon">!</span>
          <div>
            <strong>
              {delayedItems.length} work{' '}
              {delayedItems.length === 1 ? 'item is' : 'items are'} behind the
              original baseline
            </strong>
          </div>
          <span className="pmt-delay-count">{delayedItems.length} delayed</span>
        </section>
      )}

      {(rounds.length > 0 || (current && executing)) && (
        <section className="pmt-curing">
          <div className="pmt-section-title">
            <div>
              <h2>Daily curing</h2>
            </div>
            <span>Morning · Afternoon · Evening</span>
          </div>
          {rounds.length ? (
            <CuringRounds
              projectId={d.project.id}
              rounds={rounds}
              canRecord={d.flow.curing?.canRecord ?? false}
            />
          ) : (
            <div className="pmt-curing-empty">
              <p>No curing rounds active.</p>
              {d.flow.curing?.canPlan && executing && (
                <details>
                  <summary>Set up daily curing rounds</summary>
                  <CuringPlanForm
                    projectId={d.project.id}
                    today={today}
                    stages={stages
                      .filter(
                        (stage) =>
                          ![
                            'PRECONSTRUCTION',
                            'DESIGN',
                            'SITE_SURVEY',
                            'DESIGN_APPROVAL',
                            'QUOTED_SCOPE',
                          ].includes(stage.template_code),
                      )
                      .map((stage) => ({
                        id: stage.id,
                        label: stageLabel(stage),
                      }))}
                  />
                </details>
              )}
              {!d.flow.curing?.canPlan && (
                <div className="pmt-round-slots">
                  {roundSlots.map((slot) => (
                    <span key={slot}>
                      {slot}
                      <small>Awaiting routine setup</small>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="pmt-timeline" id="project-timeline">
        <div className="pmt-timeline-head">
          <div>
            <h2>All stages</h2>
          </div>
          <div className="pmt-board-controls">
            <span>{timelineCards.length} stages</span>
          </div>
        </div>
        <ProjectMilestoneAutoScroll focusIndex={firstStageIndex} />
        <ProjectMilestoneStageCarousel
          currentIndex={firstStageIndex}
          todayIndex={todayStageIndex}
          stageTitles={timelineCards.map((card) => card.title)}
        >
          {timelineCards.map((card, index) =>
            card.id === 'design-stage'
              ? renderDesignStageCard(index)
              : renderStageCard(card.stages[0]!, index),
          )}
        </ProjectMilestoneStageCarousel>
      </section>
    </div>
  );
}
