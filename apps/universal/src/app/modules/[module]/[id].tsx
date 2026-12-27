import { reviewSalary, salaryDraftId } from '../../../data/salary-draft';
import { contactIssues, contactNameField } from '../../../data/contact-review';
import { prepareCustomerDraft } from '../../../data/lead-customer-draft';
import { leadFollowUpDate } from '../../../data/lead-follow-up';
import { financeKind, reviewFinance } from '../../../data/finance-draft';
import { financeAttachmentTarget } from '../../../data/finance-attachment';
import { DocumentActions } from '../../../ui/DocumentActions';
import { FinanceAttachments } from '../../../ui/FinanceAttachments';
import { projectQuotationId } from '../../../data/project-source';
import { ProjectDraft } from '../../../ui/ProjectDraft';
import { isEstimateDraft } from '../../../data/estimate-drafts';
import { BoqEditor } from '../../../ui/BoqEditor';
import { QuotationEditor } from '../../../ui/QuotationEditor';
import { DraftRecovery } from '../../../ui/DraftRecovery';
import { router, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { useWorkspace } from '../../../data/WorkspaceProvider';
import { useDraft } from '../../../data/use-draft';
import { workspaceModule } from '../../../domain/workspace-modules';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Notice,
  Screen,
  ui,
} from '../../../ui/components';
import { NativeFields } from '../../../ui/NativeFields';
import { LocalRecordDetails } from '../../../ui/LocalRecordDetails';
import { VerifiedLeadRecord } from '../../../ui/VerifiedLeadRecord';
import { VerifiedProjectGate } from '../../../ui/VerifiedProjectGate';
import { VerifiedProjectSiteReport } from '../../../ui/VerifiedProjectSiteReport';
import { useScopedTask } from '../../../ui/useScopedTask';

export default function Record() {
  const params = useLocalSearchParams<{
    module: string;
    id: string;
    section?: string;
  }>();
  const moduleId =
    typeof params.module === 'string' ? params.module : 'unknown';
  const id = typeof params.id === 'string' ? params.id : 'unknown';
  const { store } = useWorkspace();
  if (store?.mode === 'verified' && moduleId === 'leads')
    return <VerifiedLeadRecord id={id} />;
  if (store?.mode === 'verified' && moduleId === 'projects')
    return params.section === 'reports' ? (
      <VerifiedProjectSiteReport id={id} />
    ) : (
      <VerifiedProjectGate id={id} />
    );
  if (moduleId === 'employees')
    return <ReadOnlyRecord moduleId={moduleId} id={id} />;
  if (moduleId === 'salaries' && !salaryDraftId(id))
    return <ReadOnlyRecord moduleId={moduleId} id={id} />;
  if (financeKind(moduleId) && !id.startsWith('financial-'))
    return <ReadOnlyRecord moduleId={moduleId} id={id} />;
  const quoteId = projectQuotationId(id);
  if (
    store?.mode === 'fixture' &&
    moduleId === 'projects' &&
    quoteId &&
    store.can('draft:read', moduleId, { id }) &&
    store.can('draft:write', moduleId, { id })
  )
    return <ProjectDraft key={id} quoteId={quoteId} />;
  if (
    store?.mode === 'fixture' &&
    isEstimateDraft(id) &&
    store.can('draft:read', moduleId, { id }) &&
    store.can('draft:write', moduleId, { id })
  ) {
    if (moduleId === 'quotations') return <QuotationEditor key={id} id={id} />;
    if (moduleId === 'boq') return <BoqEditor key={id} id={id} />;
  }
  return store?.mode === 'fixture' &&
    store.can('draft:read', moduleId, { id }) &&
    store.can('draft:write', moduleId, { id }) ? (
    <RecordEditor moduleId={moduleId} id={id} />
  ) : (
    <ReadOnlyRecord moduleId={moduleId} id={id} />
  );
}

function ReadOnlyRecord({ moduleId, id }: { moduleId: string; id: string }) {
  const definition = workspaceModule(moduleId);
  return (
    <Screen
      title={definition?.title ?? 'Record'}
      subtitle="View the authorized record saved on this device."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <Badge>Read only</Badge>
      <LocalRecordDetails moduleId={moduleId} id={id} />
    </Screen>
  );
}

function RecordEditor({ moduleId, id }: { moduleId: string; id: string }) {
  const definition = workspaceModule(moduleId);
  const nameField = contactNameField(moduleId);
  const defaults = Object.fromEntries(
    (definition?.fields ?? []).map((field) => [
      field.key,
      field.children ? [] : field.type === 'boolean' ? false : '',
    ]),
  );
  const draft = useDraft(moduleId, id, defaults);
  const { data, update, ready, status } = draft;
  const followUpDate =
    typeof data.local_follow_up_date === 'string'
      ? data.local_follow_up_date
      : '';
  const validFollowUp = leadFollowUpDate(followUpDate);
  const completedFollowUp =
    !!validFollowUp && data.local_follow_up_completed_for === validFollowUp;
  const totalLabel = moduleId === 'salaries' ? 'Net pay' : 'Total';
  const attachmentTarget = financeAttachmentTarget(moduleId, id);
  const review = !ready
    ? null
    : moduleId === 'salaries'
      ? reviewSalary(data)
      : reviewFinance(moduleId, data);
  return (
    <Screen
      title={definition?.title ?? 'Record'}
      subtitle="Draft edits are saved on this device as you work."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <Badge
        tone={
          status === 'error'
            ? 'danger'
            : status === 'saved'
              ? 'success'
              : 'warning'
        }
      >
        {status === 'loading'
          ? 'Opening local draft…'
          : status === 'saving'
            ? 'Saving locally…'
            : status === 'error'
              ? 'Save failed · keep this screen open'
              : 'Saved locally · not submitted'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready && (
        <Card>
          {definition?.fields.length ? (
            <NativeFields
              fields={definition.fields}
              values={data}
              issues={review?.issues ?? contactIssues(moduleId, data)}
              verbatimKeys={nameField ? [nameField] : undefined}
              onChange={update}
            />
          ) : Object.keys(data).length ? (
            Object.entries(data).map(([key, value]) => (
              <Text key={key} style={ui.body}>
                {key.replaceAll('_', ' ')}:{' '}
                {typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value ?? '')}
              </Text>
            ))
          ) : (
            <Empty
              title="No record is available"
              detail="Return to the register and synchronize authorized records."
            />
          )}
        </Card>
      )}
      {ready && moduleId === 'leads' && (
        <>
          <Card title="Follow-up">
            <Field
              label="Follow-up date"
              value={followUpDate}
              placeholder="YYYY-MM-DD"
              error={
                followUpDate.trim() && !validFollowUp
                  ? 'Enter a valid date in YYYY-MM-DD format.'
                  : undefined
              }
              onChange={(date) => {
                const sameDate = leadFollowUpDate(date) === validFollowUp;
                update({
                  local_follow_up_date: date,
                  local_follow_up_completed_for:
                    sameDate && completedFollowUp ? validFollowUp : null,
                });
              }}
            />
            <Field
              label="Follow-up note"
              value={
                typeof data.local_follow_up_note === 'string'
                  ? data.local_follow_up_note
                  : ''
              }
              multiline
              onChange={(note) => update({ local_follow_up_note: note })}
            />
            {validFollowUp && (
              <Button
                title={
                  completedFollowUp ? 'Reopen follow-up' : 'Complete follow-up'
                }
                secondary
                disabled={status !== 'saved'}
                onPress={() =>
                  update({
                    local_follow_up_completed_for: completedFollowUp
                      ? null
                      : validFollowUp,
                  })
                }
              />
            )}
          </Card>
          <LeadCustomerAction
            id={id}
            canPrepare={
              status === 'saved' &&
              Object.keys(contactIssues('leads', data)).length === 0
            }
          />
        </>
      )}
      {review && (
        <Card title="Draft review">
          {review.document ? (
            <>
              <Text style={ui.body}>
                {totalLabel} · {review.total}
              </Text>
              <DocumentActions
                disabled={status !== 'saved'}
                document={review.document}
              />
            </>
          ) : (
            <Notice>
              Complete the highlighted fields to preview the draft.
            </Notice>
          )}
          <Notice>
            For review only. This draft cannot confirm a payment or post to the
            ledger.
          </Notice>
        </Card>
      )}
      {ready && attachmentTarget && (
        <FinanceAttachments
          key={moduleId + ':' + id}
          target={attachmentTarget}
          saved={status === 'saved' && !!review?.document}
        />
      )}
      <Notice>
        These changes are a local draft. They have not changed a server record.
        Live submission requires the module’s authorized, idempotent server
        writer and receipt verification.
      </Notice>
    </Screen>
  );
}

function LeadCustomerAction({
  id,
  canPrepare,
}: {
  id: string;
  canPrepare: boolean;
}) {
  const { store } = useWorkspace();
  const task = useScopedTask(`customer-draft:${id}`);
  if (!store?.can('draft:write', 'customers', { id })) return null;

  async function prepare() {
    if (!canPrepare) return;
    const attempt = task.begin();
    if (!attempt) return;
    let message = '';
    try {
      const customerId = await prepareCustomerDraft(
        attempt.store,
        id,
        attempt.assertCurrent,
      );
      if (attempt.isCurrent())
        router.push({
          pathname: '/modules/[module]/[id]',
          params: { module: 'customers', id: customerId },
        });
    } catch {
      message =
        'Could not open the linked customer draft. Check the saved lead and try again.';
    } finally {
      attempt.finish(message);
    }
  }

  return (
    <Card title="Customer draft">
      <Notice>Start with the saved lead name and phone number.</Notice>
      {task.message && <Notice error>{task.message}</Notice>}
      <Button
        title="Open linked customer draft"
        disabled={!task.available || !canPrepare}
        busy={task.busy}
        onPress={() => void prepare()}
      />
    </Card>
  );
}
