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
import { PROJECT_GATE_KINDS } from '@business-os/core/project-gate';
import {
  createProjectGateAdmissionTransport,
  createProjectGateV2Transport,
} from '../auth/client';
import type { ProjectGateReadAdmission } from '../auth/project-gate-admission-transport';
import { useWorkspace } from '../data/WorkspaceProvider';
import {
  openProjectGateWorkspace,
  ProjectGateWorkflowError,
  type ProjectGateEditor,
  type ProjectGateEnvironment,
  type ProjectGateReceiptRecovery,
  type ProjectGateSubmissionView,
  type ProjectGateWorkspace,
} from '../data/project-gate-workspace';
import type { ProjectGateDraftDirectory } from '../data/project-gate-draft-admission';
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
import { VerifiedProjectNavigation } from './VerifiedProjectNavigation';

const fields: readonly OperationField[] = [
  {
    key: 'kind',
    label: 'Entry type',
    type: 'text',
    required: true,
    options: [...PROJECT_GATE_KINDS],
  },
  {
    key: 'description',
    label: 'Description',
    type: 'textarea',
    required: true,
  },
  { key: 'notes', label: 'Notes', type: 'textarea' },
];
const rawDefaults = Object.freeze({ kind: '', description: '', notes: '' });
const labels: Record<ProjectGateSubmissionView['state'], string> = {
  prepared: 'Submission prepared · waiting for local storage',
  queued: 'Queued on this device',
  sending: 'Server result needs checking',
  unknown: 'Result not yet confirmed',
  confirmed: 'Gate entry confirmed by the server',
  cancelled: 'Cancelled before sending',
  rejected: 'Submission needs review',
};
function messageFor(error: unknown) {
  if (error instanceof ProjectGateWorkflowError) return error.message;
  if (error instanceof Error && error.name === 'ZodError')
    return 'Choose an entry type and enter a description of 3–1,500 characters. Keep notes within 3,000 characters and the complete entry within its allowed size.';
  return 'This action could not finish. Your saved drafts and original submissions are preserved. Check your connection and current project access.';
}
type Runtime = {
  store: ScopedWorkspaceStore;
  id: string;
  parent: ProjectGateReadAdmission;
  controller: ProjectGateWorkspace;
};
type Receipts = {
  owner: ProjectGateReceiptRecovery;
  entries: readonly ProjectGateSubmissionView[];
  done: boolean;
};
type Drafts = {
  owner: ProjectGateDraftDirectory;
  ids: readonly string[];
  done: boolean;
  offset: number;
};

export function VerifiedProjectGate({ id }: { id: string }) {
  const {
    store,
    switching,
    online,
    isCurrentScope,
    getProjectGateReadAdmission,
    noteEditingAdmitted,
  } = useWorkspace();
  const updates = useUpdates();
  const latest = useRef({ online, updates });
  const view = useRef({ store, id });
  useLayoutEffect(() => {
    latest.current = { online, updates };
    view.current = { store, id };
  }, [online, updates, store, id]);
  const environment = useMemo<ProjectGateEnvironment>(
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
  const [receipts, setReceipts] = useState<Receipts | null>(null);
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  useEffect(() => {
    if (!store || store.mode !== 'verified' || !isCurrentScope(store)) return;
    let active = true;
    let stop = () => {};
    void Promise.resolve().then(() => {
      if (!active || !isCurrentScope(store)) return;
      try {
        const parent = getProjectGateReadAdmission(store);
        if (parent.projectId !== id) return;
        const admissions = createProjectGateAdmissionTransport();
        const controller = openProjectGateWorkspace({
          store,
          parent,
          loadAdmission: (purpose) => admissions.admit(parent, purpose),
          createTransport: createProjectGateV2Transport,
          requestId: randomUUID,
          now: Date.now,
        });
        const owner = { store, id, parent, controller };
        setRuntime(owner);
        stop = controller.subscribe(() => {
          if (active) setVersion((before) => before + 1);
        });
      } catch {
        if (active) setRuntime(null);
      }
    });
    return () => {
      active = false;
      stop();
    };
  }, [store, id, getProjectGateReadAdmission, isCurrentScope]);
  const isSameView = useCallback(
    (owner: Runtime) =>
      view.current.store === owner.store &&
      view.current.id === owner.id &&
      isCurrentScope(owner.store),
    [isCurrentScope],
  );
  void version;
  let visible =
    !!runtime &&
    runtime.store === store &&
    runtime.id === id &&
    !switching &&
    isCurrentScope(store);
  if (visible) {
    try {
      runtime!.parent.assertInstalled(runtime!.store);
    } catch {
      visible = false;
    }
  }
  let editor: ProjectGateEditor | null = null;
  let submission: ProjectGateSubmissionView | null = null;
  if (visible && runtime) {
    try {
      editor = runtime.controller.currentEditor();
      submission = editor?.submission() ?? null;
    } catch {
      /* Expired handles expose no field or original. */
    }
  }
  let shownReceipts = visible ? receipts : null;
  let shownDrafts = visible ? drafts : null;
  try {
    shownReceipts?.owner.assertCurrent();
  } catch {
    shownReceipts = null;
  }
  try {
    shownDrafts?.owner.assertCurrent();
  } catch {
    shownDrafts = null;
  }
  const busy = !!(
    visible &&
    runtime &&
    (working === runtime || runtime.controller.isBusy())
  );
  async function act(action: (owner: Runtime) => Promise<void>) {
    if (!visible || !runtime || busy) return;
    const owner = runtime;
    setWorking(owner);
    setMessage(null);
    try {
      await action(owner);
    } catch (error) {
      if (isSameView(owner)) setMessage({ owner, text: messageFor(error) });
    } finally {
      setWorking((before) => (before === owner ? null : before));
      if (isSameView(owner)) setVersion((before) => before + 1);
    }
  }
  function selectDraft(draftId?: string, refresh = false) {
    void act(async (owner) => {
      const opened = draftId
        ? await owner.controller.openEditor(draftId, environment, refresh)
        : await owner.controller.newEntry(environment);
      opened.assertCurrent();
      if (isSameView(owner)) {
        noteEditingAdmitted(owner.store);
        setDrafts(null);
      }
    });
  }
  function openReceipts() {
    void act(async (owner) => {
      const current = await owner.controller.openRecovery(environment);
      const page = await current.nextPage();
      current.assertCurrent();
      if (isSameView(owner)) setReceipts({ owner: current, ...page });
    });
  }
  return (
    <Screen
      title="Site gate register"
      subtitle="Record site arrivals, deliveries, rounds and daily activity."
      actions={
        <Button
          title="Back to projects"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <VerifiedProjectNavigation id={id} section="gate" />
      <LocalRecordDetails moduleId="projects" id={id} />
      {!visible || !runtime ? (
        <Empty
          title="Current project access is required"
          detail="Choose this project from Account & sign-in to open saved drafts or check an earlier submission."
        />
      ) : (
        <>
          <View style={ui.row}>
            <Button
              title="New gate entry"
              disabled={busy || !online || !runtime.parent.canSubmit}
              onPress={() => selectDraft()}
            />
            <Button
              title="Open saved gate drafts"
              secondary
              disabled={busy || !online || !runtime.parent.canSubmit}
              onPress={() => {
                void act(async (owner) => {
                  const directory =
                    await owner.controller.openDrafts(environment);
                  const page = await directory.nextPage();
                  directory.assertCurrent();
                  if (isSameView(owner))
                    setDrafts({ owner: directory, ...page, offset: 0 });
                });
              }}
            />
            <Button
              title="Check previous gate submissions"
              secondary
              disabled={busy || !online}
              onPress={openReceipts}
            />
            {editor && (
              <Button
                title="Refresh gate draft access"
                secondary
                disabled={busy || !online}
                onPress={() => selectDraft(editor!.draftId, true)}
              />
            )}
          </View>
          {!runtime.parent.canSubmit && (
            <Notice>
              Gate-entry submission is unavailable for this project. You can
              still request access to check earlier submissions.
            </Notice>
          )}
          <StagingAutomaticDelivery />
          {message?.owner === runtime && <Notice error>{message.text}</Notice>}
          {shownDrafts && (
            <Card title="Saved gate drafts">
              {!shownDrafts.ids.length && (
                <Text style={ui.muted}>
                  {shownDrafts.done
                    ? 'No saved drafts are available under this project access.'
                    : 'No matching drafts on this page. Continue to check the remaining entries.'}
                </Text>
              )}
              {shownDrafts.ids.map((draftId, index) => (
                <Button
                  key={draftId}
                  title={`Open saved draft ${shownDrafts!.offset + index + 1}`}
                  secondary
                  disabled={busy || !online}
                  onPress={() => {
                    try {
                      shownDrafts!.owner.assertCurrent();
                    } catch {
                      return;
                    }
                    selectDraft(draftId, true);
                  }}
                />
              ))}
              {!shownDrafts.done && (
                <Button
                  title="Next saved gate drafts"
                  secondary
                  disabled={busy}
                  onPress={() => {
                    const page = shownDrafts;
                    void act(async (owner) => {
                      const next = await page.owner.nextPage();
                      page.owner.assertCurrent();
                      if (isSameView(owner))
                        setDrafts({
                          owner: page.owner,
                          ...next,
                          offset: page.offset + page.ids.length,
                        });
                    });
                  }}
                />
              )}
            </Card>
          )}
          {editor && (
            <GateForm
              // Enqueue adds only a private metadata pointer at n+1. Reopen the raw
              // editor after that commit so its CAS revision cannot remain at n.
              key={
                editor.draftId +
                (submission && submission.state !== 'prepared'
                  ? ':linked'
                  : ':raw')
              }
              editor={editor}
              busy={busy}
              online={online}
              submitDraft={(data) => {
                void act(async () => {
                  await editor!.submit(data, environment);
                });
              }}
              submitSaved={() => {
                void act(async () => {
                  const original = editor!.submissionFields();
                  if (original) await editor!.submit(original, environment);
                });
              }}
              cancel={() => {
                void act(async () => {
                  await editor!.cancel(environment);
                });
              }}
              checkReceipts={openReceipts}
            />
          )}
          {shownReceipts && (
            <Card title="Saved gate submissions">
              {!shownReceipts.entries.length && (
                <Text style={ui.muted}>
                  {shownReceipts.done
                    ? 'No sent submissions are available under the current receipt access.'
                    : 'No matching submissions on this page. Continue to check the remaining entries.'}
                </Text>
              )}
              {shownReceipts.entries.map((entry) => (
                <View key={entry.id} style={{ gap: 8 }}>
                  <Badge
                    tone={entry.state === 'confirmed' ? 'success' : 'warning'}
                  >
                    {labels[entry.state]}
                  </Badge>
                  <Text style={ui.muted}>Reference: {entry.id}</Text>
                  {entry.state !== 'confirmed' && (
                    <Button
                      title="Check gate server receipt"
                      secondary
                      disabled={busy || !online}
                      onPress={() => {
                        const page = shownReceipts;
                        void act(async (owner) => {
                          const next = await page.owner.check(
                            entry.id,
                            environment,
                          );
                          page.owner.assertCurrent();
                          if (isSameView(owner))
                            setReceipts((before) =>
                              before?.owner === page.owner
                                ? {
                                    ...before,
                                    entries: before.entries.map((value) =>
                                      value.id === next.id ? next : value,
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
              {!shownReceipts.done && (
                <Button
                  title="Next saved gate submissions"
                  secondary
                  disabled={busy}
                  onPress={() => {
                    const page = shownReceipts;
                    void act(async (owner) => {
                      const next = await page.owner.nextPage();
                      page.owner.assertCurrent();
                      if (isSameView(owner))
                        setReceipts({ owner: page.owner, ...next });
                    });
                  }}
                />
              )}
              <Text style={ui.muted}>
                Checking a receipt does not send the entry again. An unavailable
                receipt keeps the original result unresolved.
              </Text>
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}

function GateForm({
  editor,
  busy,
  online,
  submitDraft,
  submitSaved,
  cancel,
  checkReceipts,
}: {
  editor: ProjectGateEditor;
  busy: boolean;
  online: boolean;
  submitDraft(data: WorkspaceData): void;
  submitSaved(): void;
  cancel(): void;
  checkReceipts(): void;
}) {
  const draft = useDraft(
    'project-gate-drafts',
    editor.draftId,
    rawDefaults,
    editor.draft,
  );
  let submission: ProjectGateSubmissionView | null = null;
  let submitted: WorkspaceData | null = null;
  try {
    submission = editor.submission();
    submitted = editor.submissionFields();
  } catch {
    /* Hide retired fields. */
  }
  const ready = draft.ready && !draft.accessEnded;
  return (
    <Card title="Gate entry">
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
          ? 'Gate draft access ended'
          : submission
            ? labels[submission.state]
            : draft.status === 'saving'
              ? 'Saving on this device…'
              : draft.status === 'error'
                ? 'Local save needs attention'
                : draft.ready
                  ? 'Draft saved on this device'
                  : 'Opening saved gate draft…'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready &&
        (submission ? (
          <View style={{ gap: 8 }}>
            {fields.map((field) => (
              <Text key={field.key} style={ui.body}>
                {field.label}: {String(submitted?.[field.key] ?? '')}
              </Text>
            ))}
            <Text style={ui.muted}>Reference: {submission.id}</Text>
          </View>
        ) : (
          <NativeFields
            fields={fields}
            values={draft.data}
            onChange={(data) => {
              if (!busy) draft.update(data);
            }}
          />
        ))}
      {ready && !submission && (
        <Button
          title="Submit gate entry"
          disabled={busy || draft.status !== 'saved'}
          onPress={() => submitDraft(draft.data)}
        />
      )}
      {ready && submission?.state === 'prepared' && (
        <Button
          title="Retry saving gate submission"
          disabled={busy}
          onPress={submitSaved}
        />
      )}
      {ready && submission?.state === 'queued' && (
        <View style={ui.row}>
          <Button
            title="Send saved gate submission"
            disabled={busy || !online}
            onPress={submitSaved}
          />
          <Button
            title="Cancel gate entry before sending"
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
            title="Check this gate entry's result"
            secondary
            disabled={busy || !online}
            onPress={checkReceipts}
          />
        )}
      <Text style={ui.muted}>
        {submission
          ? 'This original entry stays unchanged. Choose New gate entry for a separate capture.'
          : 'Input saves on this device as you type. If you submit while disconnected, the original waits for you to send it when connected.'}
      </Text>
    </Card>
  );
}
