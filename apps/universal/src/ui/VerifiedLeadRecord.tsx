import { randomUUID } from 'expo-crypto';
import { router } from 'expo-router';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Text, View } from 'react-native';
import type { OperationField } from '@business-os/core/operations-command';
import {
  createLeadEditAdmissionTransport,
  createLeadEditTransport,
} from '../auth/client';
import { useWorkspace } from '../data/WorkspaceProvider';
import {
  LeadEditWorkflowError,
  openLeadEditWorkspace,
  type LeadEditEnvironment,
  type LeadEditor,
  type LeadEditWorkspace,
  type LeadReceiptRecovery,
  type LeadSubmissionView,
} from '../data/lead-edit-workspace';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
} from '../data/workspace-types';
import { useDraft } from '../data/use-draft';
import { Badge, Button, Card, Empty, Notice, Screen, ui } from './components';
import { DraftRecovery } from './DraftRecovery';
import { StagingAutomaticDelivery } from './StagingAutomaticDelivery';
import { LocalRecordDetails } from './LocalRecordDetails';
import { NativeFields } from './NativeFields';
import { useUpdates } from './UpdateProvider';

const fields: readonly OperationField[] = [
  { key: 'name', label: 'Name', type: 'text', required: true },
  { key: 'phone', label: 'Phone', type: 'text', required: true },
  { key: 'location', label: 'Location', type: 'text' },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];
const emptyFields = Object.freeze({
  name: '',
  phone: '',
  location: '',
  notes: '',
});
const stateLabels: Record<LeadSubmissionView['state'], string> = {
  prepared: 'Submission prepared · waiting for local storage',
  queued: 'Queued on this device',
  sending: 'Server result needs checking',
  unknown: 'Result not yet confirmed',
  confirmed: 'Confirmed by the server',
  cancelled: 'Cancelled before sending',
  rejected: 'Submission needs review',
};

function workflowMessage(error: unknown) {
  if (error instanceof LeadEditWorkflowError) return error.message;
  if (error instanceof Error && error.name === 'ZodError')
    return 'Enter a name and phone number. Keep the name within 120 characters, phone within 3–32, location within 200 and notes within 2,000.';
  return 'This action could not finish. Your saved draft and original submissions are preserved. Check your connection and current access before trying again.';
}

type Runtime = {
  store: ScopedWorkspaceStore;
  id: string;
  controller: LeadEditWorkspace;
};
type RecoveryPage = {
  owner: LeadReceiptRecovery;
  entries: readonly LeadSubmissionView[];
  done: boolean;
};
type LeadEditingSession = {
  editor: LeadEditor;
  busy: boolean;
  online: boolean;
  submit(): void;
  submitDraft(data: WorkspaceData): void;
  cancel(): void;
  checkReceipts(): void;
};

export function VerifiedLeadRecord({ id }: { id: string }) {
  const {
    store,
    switching,
    online,
    isCurrentScope,
    getStagingReadAdmission,
    noteEditingAdmitted,
    refreshStagingLeads,
  } = useWorkspace();
  const updates = useUpdates();
  const latest = useRef({ online, updates });
  const view = useRef({ store, id });
  useLayoutEffect(() => {
    latest.current = { online, updates };
    view.current = { store, id };
  }, [online, updates, store, id]);
  const environment = useMemo<LeadEditEnvironment>(
    () => ({
      online: () => latest.current.online,
      holdTransaction: () => latest.current.updates.hold('transaction'),
    }),
    [],
  );
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [version, setVersion] = useState(0);
  const [working, setWorking] = useState<Runtime | null>(null);
  const [message, setMessage] = useState<{
    owner: Runtime;
    text: string;
  } | null>(null);
  const [page, setPage] = useState<RecoveryPage | null>(null);
  useEffect(() => {
    if (!store || store.mode !== 'verified' || !isCurrentScope(store)) return;
    let active = true;
    let stop = () => {};
    void Promise.resolve().then(() => {
      if (!active || !isCurrentScope(store)) return;
      try {
        const parent = getStagingReadAdmission(store);
        const admissions = createLeadEditAdmissionTransport(parent);
        const controller = openLeadEditWorkspace({
          store,
          parent,
          loadAdmission: (leadId, purpose) => admissions.load(leadId, purpose),
          createTransport: createLeadEditTransport,
          requestId: randomUUID,
          now: Date.now,
        });
        const current = { store, id, controller };
        setRuntime(current);
        stop = controller.subscribe(() => {
          if (active) setVersion((value) => value + 1);
        });
      } catch {
        if (active) setRuntime(null);
      }
    });
    return () => {
      active = false;
      stop();
    };
  }, [store, id, getStagingReadAdmission, isCurrentScope]);
  const visible =
    !!runtime &&
    runtime.store === store &&
    runtime.id === id &&
    !switching &&
    isCurrentScope(store);
  const isSameView = useCallback(
    (owner: Runtime) =>
      view.current.store === owner.store &&
      view.current.id === owner.id &&
      isCurrentScope(owner.store),
    [isCurrentScope],
  );
  // A coordinator notification invalidates only the view. It never sends work.
  void version;
  let editor: LeadEditor | null = null;
  let recovery: LeadReceiptRecovery | null = null;
  if (visible) {
    try {
      editor = runtime.controller.editor(id);
      recovery = runtime.controller.receiptRecovery(id);
    } catch {
      /* expired parent */
    }
  }
  const busy = visible && (working === runtime || runtime.controller.isBusy());
  const act = async (action: (owner: Runtime) => Promise<void>) => {
    if (!visible || busy) return;
    const owner = runtime;
    setWorking(owner);
    setMessage(null);
    try {
      await action(owner);
    } catch (error) {
      if (isSameView(owner))
        setMessage({ owner, text: workflowMessage(error) });
    } finally {
      setWorking((current) => (current === owner ? null : current));
      if (isSameView(owner)) setVersion((value) => value + 1);
    }
  };
  const startEditing = (refresh = false) =>
    act(async (owner) => {
      await owner.controller.openEditor(id, environment, refresh);
      if (isSameView(owner)) noteEditingAdmitted(owner.store);
    });
  const openReceipts = () =>
    act(async (owner) => {
      const current = await owner.controller.openRecovery(id, environment);
      const next = await current.nextPage();
      current.assertCurrent();
      if (isSameView(owner)) setPage({ owner: current, ...next });
    });
  const nextPage = () =>
    act(async (owner) => {
      const current = owner.controller.receiptRecovery(id);
      if (!current) return;
      const next = await current.nextPage();
      current.assertCurrent();
      if (isSameView(owner))
        setPage((before) => ({
          owner: current,
          entries: [
            ...new Map(
              [
                ...(before?.owner === current ? before.entries : []),
                ...next.entries,
              ].map((entry) => [entry.id, entry]),
            ).values(),
          ],
          done: next.done,
        }));
    });
  let visiblePage: RecoveryPage | null = null;
  if (recovery && page?.owner === recovery) {
    try {
      recovery.assertCurrent();
      visiblePage = page;
    } catch {
      /* no stale receipt view */
    }
  }
  return (
    <Screen
      title="Lead"
      subtitle="View the confirmed record and prepare an authorized update on this device."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <LocalRecordDetails moduleId="leads" id={id} />
      {!visible ? (
        <Empty
          title="Current access is required"
          detail="Open the authorized workspace from Account & sign-in to edit this lead or check earlier submissions."
        />
      ) : (
        <>
          <View style={ui.row}>
            <Button
              title={editor ? 'Refresh editing access' : 'Edit lead'}
              disabled={busy || !online}
              onPress={() => {
                void startEditing(!!editor);
              }}
            />
            <Button
              title="Check previous submissions"
              secondary
              disabled={busy || !online}
              onPress={() => {
                void openReceipts();
              }}
            />
            <Button
              title="Refresh confirmed record"
              secondary
              disabled={busy || !online}
              onPress={() => {
                void act(async () => {
                  await refreshStagingLeads();
                });
              }}
            />
          </View>
          <StagingAutomaticDelivery />
          {message?.owner === runtime && <Notice error>{message.text}</Notice>}
          {editor && (
            <LeadForm
              key={id}
              editor={editor}
              busy={busy}
              online={online}
              submit={() => {
                void act(async () => {
                  const retained = editor.submissionFields();
                  if (retained) await editor.submit(retained, environment);
                });
              }}
              submitDraft={(data) => {
                void act(async () => {
                  await editor.submit(data, environment);
                });
              }}
              cancel={() => {
                void act(async () => {
                  await editor.cancel(environment);
                });
              }}
              checkReceipts={() => {
                void openReceipts();
              }}
            />
          )}
          {visiblePage && (
            <Card title="Saved submissions">
              {visiblePage.entries.length === 0 && (
                <Text style={ui.muted}>
                  {visiblePage.done
                    ? 'No submitted commands are available under the current receipt access.'
                    : 'No matching submissions on this page. Continue to check the remaining saved entries.'}
                </Text>
              )}
              {visiblePage.entries.map((entry) => (
                <View key={entry.id} style={{ gap: 8 }}>
                  <Badge
                    tone={entry.state === 'confirmed' ? 'success' : 'warning'}
                  >
                    {stateLabels[entry.state]}
                  </Badge>
                  <Text style={ui.muted}>Reference: {entry.id}</Text>
                  {entry.state !== 'confirmed' && (
                    <Button
                      title="Check server receipt"
                      secondary
                      disabled={busy || !online}
                      onPress={() => {
                        void act(async (owner) => {
                          const current = owner.controller.receiptRecovery(id);
                          if (!current) return;
                          const next = await current.check(
                            entry.id,
                            environment,
                          );
                          current.assertCurrent();
                          if (isSameView(owner))
                            setPage((before) =>
                              before?.owner === current
                                ? {
                                    ...before,
                                    entries: before.entries.map((item) =>
                                      item.id === next.id ? next : item,
                                    ),
                                  }
                                : before,
                            );
                        });
                      }}
                    />
                  )}
                </View>
              ))}
              {!visiblePage.done && (
                <Button
                  title="Check next saved page"
                  secondary
                  disabled={busy}
                  onPress={() => {
                    void nextPage();
                  }}
                />
              )}
              <Text style={ui.muted}>
                Checking a receipt does not resend the update. An unavailable
                receipt keeps the original result unresolved.
              </Text>
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

function LeadForm({
  editor,
  busy,
  online,
  submit,
  submitDraft,
  cancel,
  checkReceipts,
}: LeadEditingSession) {
  const draft = useDraft('leads', editor.leadId, emptyFields, editor.draft);
  let submission: LeadSubmissionView | null = null;
  let submittedFields: ReturnType<LeadEditor['submissionFields']> = null;
  try {
    submission = editor.submission();
    submittedFields = editor.submissionFields();
  } catch {
    /* hide expired fields */
  }
  const ready = draft.ready && !draft.accessEnded;
  return (
    <Card title="Lead update">
      <Badge
        tone={
          draft.status === 'error'
            ? 'danger'
            : submission?.state === 'confirmed'
              ? 'success'
              : 'warning'
        }
      >
        {draft.accessEnded
          ? 'Editing access ended'
          : submission
            ? stateLabels[submission.state]
            : draft.status === 'saving'
              ? 'Saving on this device…'
              : draft.status === 'error'
                ? 'Local save needs attention'
                : draft.ready
                  ? 'Draft saved on this device'
                  : 'Opening local draft…'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready &&
        (submission ? (
          <View style={{ gap: 8 }}>
            {fields.map((field) => (
              <Text key={field.key} style={ui.body}>
                {field.label}: {String(submittedFields?.[field.key] ?? '')}
              </Text>
            ))}
            <Text style={ui.muted}>Reference: {submission.id}</Text>
          </View>
        ) : (
          <NativeFields
            fields={fields}
            values={draft.data}
            onChange={draft.update}
          />
        ))}
      {ready && !submission && (
        <Button
          title="Submit lead update"
          disabled={busy || draft.status !== 'saved'}
          onPress={() => submitDraft(draft.data)}
        />
      )}
      {ready && submission?.state === 'prepared' && (
        <Button
          title="Retry saving original submission"
          disabled={busy}
          onPress={submit}
        />
      )}
      {ready && submission?.state === 'queued' && (
        <View style={ui.row}>
          <Button
            title="Send saved submission"
            disabled={busy || !online}
            onPress={submit}
          />
          <Button
            title="Cancel before sending"
            secondary
            disabled={busy}
            onPress={cancel}
          />
        </View>
      )}
      {ready &&
        submission &&
        ['sending', 'unknown'].includes(submission.state) && (
          <Button
            title="Check this submission's result"
            secondary
            disabled={busy || !online}
            onPress={checkReceipts}
          />
        )}
      <Text style={ui.muted}>
        {submission
          ? 'The saved original stays unchanged. The confirmed record updates through the authorized refresh.'
          : 'Your edits save locally as you type. Submit when ready. If disconnected, the original is queued on this device for sending when connected.'}
      </Text>
    </Card>
  );
}
