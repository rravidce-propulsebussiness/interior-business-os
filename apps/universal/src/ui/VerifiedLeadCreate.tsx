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
import type { LeadIntakeRawCapture } from '@business-os/core/lead-intake';
import type { UniversalLeadCreateCatalog } from '@business-os/core/universal-lead-create';
import {
  createLeadCreateAdmissionTransport,
  createLeadCreateTransport,
} from '../auth/client';
import type { LeadReadV2Admission } from '../auth/lead-read-v2-transport';
import { useWorkspace } from '../data/WorkspaceProvider';
import {
  emptyLeadCreateDraft,
  openLeadCreateWorkspace,
  LeadCreateWorkflowError,
  type LeadCreateEditor,
  type LeadCreateEnvironment,
  type LeadCreateReceiptRecovery,
  type LeadCreateSubmissionView,
  type LeadCreateWorkspace,
} from '../data/lead-create-workspace';
import type { LeadCreateDraftDirectory } from '../data/lead-create-draft-admission';
import type { ScopedWorkspaceStore } from '../data/workspace-types';
import { useDraft } from '../data/use-draft';
import { Badge, Button, Card, Empty, Notice, Screen, ui } from './components';
import { DraftRecovery } from './DraftRecovery';
import { StagingAutomaticDelivery } from './StagingAutomaticDelivery';
import { LeadIntakeFields } from './LeadIntakeFields';
import { useUpdates } from './UpdateProvider';

const rawDefaults = emptyLeadCreateDraft();
const labels: Record<LeadCreateSubmissionView['state'], string> = {
  prepared: 'Submission prepared · waiting for local storage',
  queued: 'Queued on this device',
  sending: 'Server result needs checking',
  unknown: 'Result not yet confirmed',
  confirmed: 'Lead created and confirmed by the server',
  cancelled: 'Cancelled before sending',
  rejected: 'Submission needs review',
};
function messageFor(error: unknown) {
  if (error instanceof LeadCreateWorkflowError) return error.message;
  if (
    error instanceof Error &&
    ['WorkspaceCommandValidationError', 'ZodError'].includes(error.name)
  )
    return 'Review the required contact and service details, source, stage and additional questions. Enter valid areas and a six-digit PIN code when provided. Your input remains saved.';
  return 'This action could not finish. Your saved drafts and original submissions are preserved. Check your connection and current lead access.';
}
type Runtime = {
  store: ScopedWorkspaceStore;
  parent: LeadReadV2Admission;
  controller: LeadCreateWorkspace;
};
type ReceiptRow = Readonly<{
  draftId: string;
  submissionId: string;
}>;
type Receipts = {
  owner: LeadCreateReceiptRecovery;
  ids: readonly ReceiptRow[];
  done: boolean;
  offset: number;
};
type Drafts = {
  owner: LeadCreateDraftDirectory;
  ids: readonly string[];
  done: boolean;
  offset: number;
};

export function VerifiedLeadCreate() {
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
  const view = useRef({ store });
  useLayoutEffect(() => {
    latest.current = { online, updates };
    view.current = { store };
  }, [online, updates, store]);
  const environment = useMemo<LeadCreateEnvironment>(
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
        const parent = getStagingReadAdmission(store);
        const admissions = createLeadCreateAdmissionTransport(parent);
        const controller = openLeadCreateWorkspace({
          store,
          parent,
          loadAdmission: (draftId, purpose) =>
            admissions.load(draftId, purpose),
          loadDirectory: (purpose) => admissions.directory(purpose),
          createTransport: createLeadCreateTransport,
          requestId: randomUUID,
          now: Date.now,
        });
        const owner = { store, parent, controller };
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
  }, [store, getStagingReadAdmission, isCurrentScope]);
  const isSameView = useCallback(
    (owner: Runtime) =>
      view.current.store === owner.store && isCurrentScope(owner.store),
    [isCurrentScope],
  );
  void version;
  let visible =
    !!runtime && runtime.store === store && !switching && isCurrentScope(store);
  if (visible) {
    try {
      runtime!.parent.assertInstalled(runtime!.store);
    } catch {
      visible = false;
    }
  }
  let editor: LeadCreateEditor | null = null;
  let submission: LeadCreateSubmissionView | null = null;
  if (visible && runtime) {
    try {
      editor = runtime.controller.currentEditor();
      submission = editor?.submission() ?? null;
    } catch {
      /* Exact retired handle remains usable only for failed-input recovery. */
    }
  }
  let shownDrafts = visible ? drafts : null;
  let shownReceipts = visible ? receipts : null;
  try {
    shownDrafts?.owner.assertCurrent();
  } catch {
    shownDrafts = null;
  }
  try {
    shownReceipts?.owner.assertCurrent();
  } catch {
    shownReceipts = null;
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
      const recovery = await owner.controller.openRecovery(environment);
      const page = await recovery.nextPage();
      recovery.assertCurrent();
      if (isSameView(owner))
        setReceipts({ owner: recovery, ...page, offset: 0 });
    });
  }
  return (
    <Screen
      title="New lead"
      subtitle="Save the enquiry as you work, then submit it when ready."
      actions={
        <Button
          title="Back to leads"
          secondary
          onPress={() => router.push('/modules/leads')}
        />
      }
    >
      {!visible ? (
        <Empty
          title="Lead access required"
          detail="Open the lead register and request current company access before creating or recovering a lead."
        />
      ) : (
        <>
          <StagingAutomaticDelivery />
          {message?.owner === runtime && <Notice error>{message.text}</Notice>}
          <Card title="Lead enquiries">
            <View style={ui.row}>
              <Button
                title="Start new lead"
                disabled={busy || !online}
                onPress={() => selectDraft()}
              />
              <Button
                title="Open saved lead drafts"
                secondary
                disabled={busy || !online}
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
                title="Check previous lead submissions"
                secondary
                disabled={busy || !online}
                onPress={openReceipts}
              />
              {editor && (
                <Button
                  title="Refresh this lead draft's access"
                  secondary
                  disabled={busy || !online}
                  onPress={() => selectDraft(editor!.draftId, true)}
                />
              )}
            </View>
            <Text style={ui.muted}>
              {online
                ? 'New and reopened drafts require current company access.'
                : 'An already opened draft can save and queue while its access remains current. Connect to open another draft or check a server result.'}
            </Text>
          </Card>
          {shownDrafts && (
            <Card title="Saved lead drafts">
              {!shownDrafts.ids.length && (
                <Text style={ui.muted}>
                  {shownDrafts.done
                    ? 'No saved drafts are available under current access.'
                    : 'No matching drafts on this page. Continue to the next page.'}
                </Text>
              )}
              {shownDrafts.ids.map((draftId, index) => (
                <Button
                  key={draftId}
                  title={`Open saved lead draft ${shownDrafts!.offset + index + 1}`}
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
                  title="Next saved lead drafts"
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
            <LeadForm
              key={
                editor.draftId +
                (submission && submission.state !== 'prepared'
                  ? ':linked'
                  : ':raw')
              }
              editor={editor}
              busy={busy}
              online={online}
              submit={() => {
                void act(async () => {
                  await editor!.submit(environment);
                });
              }}
              cancel={() => {
                void act(async () => {
                  await editor!.cancel(environment);
                });
              }}
              checkReceipts={openReceipts}
              refreshRegister={() => {
                void act(async (owner) => {
                  await refreshStagingLeads();
                  owner.parent.assertInstalled(owner.store);
                });
              }}
            />
          )}
          {shownReceipts && (
            <Card title="Saved lead submissions">
              {!shownReceipts.ids.length && (
                <Text style={ui.muted}>
                  {shownReceipts.done
                    ? 'No sent submissions are available under current receipt access.'
                    : 'No matching submissions on this page. Continue to the next page.'}
                </Text>
              )}
              {shownReceipts.ids.map((entry, index) => {
                let result: LeadCreateSubmissionView | null = null;
                try {
                  result = shownReceipts!.owner.currentResult(
                    entry.draftId,
                    entry.submissionId,
                  );
                } catch {
                  /* Receipt details need their exact live recovery child. */
                }
                return (
                  <View key={entry.submissionId} style={{ gap: 8 }}>
                    <Text style={ui.body}>
                      Saved submission {shownReceipts!.offset + index + 1}
                    </Text>
                    {result && (
                      <Badge
                        tone={
                          result.state === 'confirmed' ? 'success' : 'warning'
                        }
                      >
                        {labels[result.state]}
                      </Badge>
                    )}
                    {result?.leadNumber && (
                      <Text style={ui.body}>
                        Lead number: {result.leadNumber}
                      </Text>
                    )}
                    <Text style={ui.muted}>
                      Reference: {entry.submissionId}
                    </Text>
                    <Button
                      title="Check lead server receipt"
                      secondary
                      disabled={busy || !online}
                      onPress={() => {
                        const page = shownReceipts;
                        void act(async () => {
                          await page.owner.check(
                            entry.draftId,
                            entry.submissionId,
                            environment,
                          );
                          page.owner.assertCurrent();
                        });
                      }}
                    />
                  </View>
                );
              })}
              {!shownReceipts.done && (
                <Button
                  title="Next saved lead submissions"
                  secondary
                  disabled={busy}
                  onPress={() => {
                    const page = shownReceipts;
                    void act(async (owner) => {
                      const next = await page.owner.nextPage();
                      page.owner.assertCurrent();
                      if (isSameView(owner))
                        setReceipts({
                          owner: page.owner,
                          ...next,
                          offset: page.offset + page.ids.length,
                        });
                    });
                  }}
                />
              )}
              <Text style={ui.muted}>
                Checking a receipt does not send the lead again. An unavailable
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
  cancel,
  checkReceipts,
  refreshRegister,
}: {
  editor: LeadCreateEditor;
  busy: boolean;
  online: boolean;
  submit(): void;
  cancel(): void;
  checkReceipts(): void;
  refreshRegister(): void;
}) {
  const draft = useDraft(
    'lead-create-drafts',
    editor.draftId,
    rawDefaults,
    editor.draft,
  );
  let submission: LeadCreateSubmissionView | null = null;
  let catalog: UniversalLeadCreateCatalog | null = null;
  try {
    submission = editor.submission();
    catalog = editor.catalog();
  } catch {
    /* No retired fields. */
  }
  const ready = draft.ready && !draft.accessEnded && !!catalog;
  return (
    <Card title="Lead details">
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
          ? 'Lead draft access ended'
          : submission
            ? labels[submission.state]
            : draft.status === 'saving'
              ? 'Saving on this device…'
              : draft.status === 'error'
                ? 'Local save needs attention'
                : draft.ready
                  ? 'Draft saved on this device'
                  : 'Opening saved lead draft…'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready && (
        <LeadIntakeFields
          raw={draft.data as LeadIntakeRawCapture}
          catalog={catalog!}
          readOnly={!!submission}
          disabled={busy}
          onChange={draft.update}
        />
      )}
      {ready && !submission && (
        <Button
          title="Submit new lead"
          disabled={busy || draft.status !== 'saved'}
          onPress={submit}
        />
      )}
      {ready && submission?.state === 'prepared' && (
        <Button
          title="Retry saving lead submission"
          disabled={busy}
          onPress={submit}
        />
      )}
      {ready && submission?.state === 'queued' && (
        <View style={ui.row}>
          <Button
            title="Send saved lead submission"
            disabled={busy || !online}
            onPress={submit}
          />
          <Button
            title="Cancel lead before sending"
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
            title="Check this lead's result"
            secondary
            disabled={busy || !online}
            onPress={checkReceipts}
          />
        )}
      {ready && submission?.state === 'confirmed' && (
        <View style={{ gap: 8 }}>
          <Text style={ui.body}>Lead number: {submission.leadNumber}</Text>
          <Button
            title="Refresh lead register"
            secondary
            disabled={busy || !online}
            onPress={refreshRegister}
          />
        </View>
      )}
      {ready && submission && (
        <Text style={ui.muted}>Reference: {submission.id}</Text>
      )}
      <Text style={ui.muted}>
        {submission
          ? 'This saved submission stays unchanged. Start a new lead for a separate enquiry.'
          : 'Input saves on this device as you type. A disconnected submission remains queued until you send it or enable automatic sending.'}
      </Text>
    </Card>
  );
}
