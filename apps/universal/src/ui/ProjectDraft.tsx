import { router, type Href } from 'expo-router';
import { SiteDiary } from './SiteDiary';
import { ProjectLink } from './ProjectLink';
import { ProjectAgreement } from './ProjectAgreement';
import { Text } from 'react-native';
import { Fragment } from 'react';
import { reviewPaymentPlan } from '../data/draft-payment-plan';
import { openProjectPaymentDraft } from '../data/project-payment-draft';
import { projectSource, readProjectSource } from '../data/project-source';
import { useDraft } from '../data/use-draft';
import { useWorkspace } from '../data/WorkspaceProvider';
import { constructionQuote, interiorQuote, inr } from '../domain/calculators';
import { Badge, Button, Card, Field, Notice, Screen, ui } from './components';
import { ProjectTimeline } from './ProjectTimeline';
import { DraftRecovery } from './DraftRecovery';
import { useScopedTask } from './useScopedTask';

export function ProjectDraft({ quoteId }: { quoteId: string }) {
  const { store, generation, isCurrentScope } = useWorkspace();
  const draft = useDraft('projects', 'project-' + quoteId, {});
  const { data, update, ready, status } = draft;
  const linked = data.quotationId === quoteId;
  const paymentPlan = reviewPaymentPlan(
    data.paymentPlan,
    String(data.estimateBeforeTax),
  );
  const task = useScopedTask('project:' + quoteId + ':' + generation);
  const paymentTask = useScopedTask(`project-payment:${quoteId}:${generation}`);
  const canPreparePayment =
    !!store &&
    store.can('draft:read', 'payments') &&
    store.can('draft:write', 'payments');
  async function preparePayment(index: number, name: string) {
    if (
      status !== 'saved' ||
      !linked ||
      !canPreparePayment ||
      typeof data.customerId !== 'string' ||
      typeof data.quotationRevision !== 'number'
    )
      return;
    const attempt = paymentTask.begin();
    if (!attempt) return;
    const target = {
      projectId: 'project-' + quoteId,
      customerId: data.customerId,
      quotationRevision: data.quotationRevision,
      index,
      name,
    };
    let error = '';
    try {
      const { store: owner, isCurrent } = attempt;
      const id = await openProjectPaymentDraft(owner, isCurrent, target);
      attempt.assertCurrent();
      router.push(`/modules/payments/${id}` as Href);
    } catch {
      error =
        'Could not open the payment draft. Check the saved project and access.';
    } finally {
      attempt.finish(error);
    }
  }
  async function start() {
    if (!ready || linked || status !== 'saved') return;
    const attempt = task.begin();
    if (!attempt) return;
    let error = '';
    try {
      const { quote, customer } = await readProjectSource(
        attempt.store,
        quoteId,
      );
      if (
        !attempt.isCurrent() ||
        !isCurrentScope(attempt.store, attempt.devices, generation)
      )
        return;
      const amount =
        quote.data.mode === 'construction'
          ? constructionQuote(quote.data).total
          : interiorQuote(quote.data).totals.final_amount;
      update(projectSource(quote, customer, amount));
    } catch {
      error =
        'Check the saved estimate, linked customer and any payment stages before starting a project.';
    } finally {
      attempt.finish(error);
    }
  }
  return (
    <Screen
      title="Project draft"
      subtitle="Local planning only. A final approved quotation is required before project submission."
    >
      <DraftRecovery draft={draft} />
      {task.message && <Notice error>{task.message}</Notice>}
      {ready && !linked && (
        <Card title="Link saved quotation">
          <Notice>
            Use the latest saved revision and its linked customer. Later
            quotation edits will not change the project estimate.
          </Notice>
          <Button
            title="Create linked project draft"
            busy={task.busy}
            disabled={!task.available || status !== 'saved'}
            onPress={() => void start()}
          />
        </Card>
      )}
      {ready && linked && paymentPlan.stages.length > 0 && (
        <Card title="Planned payments before tax">
          {paymentTask.message && <Notice error>{paymentTask.message}</Notice>}
          {paymentPlan.stages.map((stage, index) => (
            <Fragment key={stage.name}>
              <Text style={ui.body}>
                {stage.name} · {stage.percent}% · {inr(stage.amount)}
              </Text>
              {canPreparePayment && (
                <Button
                  title={`Open payment draft for ${stage.name}`}
                  secondary
                  disabled={
                    !paymentTask.available ||
                    paymentTask.busy ||
                    status !== 'saved'
                  }
                  onPress={() => void preparePayment(index, stage.name)}
                />
              )}
            </Fragment>
          ))}
        </Card>
      )}
      {ready && linked && (
        <Card title={String(data.customer)}>
          <Badge>{status === 'saved' ? 'Saved on this device' : status}</Badge>
          <Text style={ui.body}>
            {String(data.quotationTitle)} · Revision{' '}
            {String(data.quotationRevision)}
          </Text>
          <Text style={ui.body}>
            Before tax · {inr(String(data.estimateBeforeTax))}
          </Text>
          <Field
            label="Project name"
            value={String(data.name)}
            onChange={(name) => update({ name })}
          />
          <Field
            label="Site address"
            value={String(data.site_address)}
            onChange={(value) => update({ site_address: value })}
          />
          <Field
            label="Project notes"
            multiline
            value={String(data.notes)}
            onChange={(notes) => update({ notes })}
          />
        </Card>
      )}
      {ready && linked && store?.can('draft:write', 'attachments') && (
        <ProjectAgreement
          projectId={'project-' + quoteId}
          saved={status === 'saved'}
        />
      )}
      {ready && linked && (
        <ProjectTimeline
          data={data}
          update={update}
          saved={status === 'saved'}
          paymentStages={paymentPlan.stages}
        />
      )}
      {ready && linked && store?.can('draft:write', 'site_journals') && (
        <SiteDiary
          project={'project-' + quoteId}
          name={String(data.name)}
          milestones={data.milestones}
          saved={status === 'saved'}
        />
      )}
      {linked ? (
        <ProjectLink
          quoteId={quoteId}
          data={data}
          reverse
          disabled={!ready || status !== 'saved'}
        />
      ) : (
        <Button
          title="Open source quotation"
          secondary
          disabled={!ready || task.busy}
          onPress={() =>
            router.push(
              (quoteId === 'working-quotation'
                ? '/quotations'
                : `/modules/quotations/${quoteId}`) as Href,
            )
          }
        />
      )}
    </Screen>
  );
}
