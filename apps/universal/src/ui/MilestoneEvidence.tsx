import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  completionDraft,
  matchesEvidence,
  readCompletion,
  verifyCompletionEvidence,
  type EvidenceTarget,
} from '../data/milestone-evidence';
import { localDay } from '../data/project-timeline';
import { documentFile } from '../data/document-file';
import type { WorkspaceData } from '../data/workspace-types';
import { calendarDate } from '../data/calendar-date';
import { useWorkspace } from '../data/WorkspaceProvider';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { Button, Field, Notice, ui } from './components';
import { LocalAttachmentActions } from './LocalAttachmentActions';
import { useAttachmentCapture } from './useAttachmentCapture';
import { useScopedTask } from './useScopedTask';

function EvidenceCheck({
  target,
  recorded,
}: {
  target: EvidenceTarget;
  recorded: NonNullable<ReturnType<typeof readCompletion>>;
}) {
  const { store, devices, generation, switching, isCurrentScope } =
    useWorkspace();
  const [missing, setMissing] = useState(false);
  const { projectId, milestoneId } = target;
  const { date, evidenceId, evidenceRevision } = recorded;
  useEffect(() => {
    if (!store || !devices || switching) return;
    let active = true;
    const current = () => active && isCurrentScope(store, devices, generation);
    const check = async () => {
      try {
        const row = await store.getDraft('attachments', evidenceId);
        if (!current()) return;
        await verifyCompletionEvidence(
          { projectId, milestoneId },
          { date, evidenceId, evidenceRevision },
          row,
          store,
          localDay(),
          (file) => devices.verifyAttachment(file),
        );
        if (current()) setMissing(false);
      } catch {
        if (current()) setMissing(true);
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [
    store,
    devices,
    generation,
    switching,
    isCurrentScope,
    projectId,
    milestoneId,
    date,
    evidenceId,
    evidenceRevision,
  ]);
  return missing ? (
    <Notice error>
      The selected evidence is missing or has changed. Clear the completion
      draft and select saved evidence again.
    </Notice>
  ) : null;
}

export function MilestoneEvidence({
  target,
  saved,
  completion,
  onCompletion,
}: {
  target: EvidenceTarget;
  saved: boolean;
  completion?: unknown;
  onCompletion(value: WorkspaceData | null): void;
}) {
  const workspace = useWorkspace();
  const { devices, generation, isCurrentScope, store } = workspace;
  const [day, setDay] = useState(localDay);
  const recorded = readCompletion(completion);
  const reviewTask = useScopedTask(
    JSON.stringify([
      target.projectId,
      target.milestoneId,
      generation,
      saved,
      day,
    ]),
  );
  const [offset, setOffset] = useState(0);
  const { task, capture } = useAttachmentCapture(target);
  const { drafts, loading, error, moreDrafts } = useWorkspaceRows(
    workspace,
    'attachments',
    target.milestoneId,
    offset,
  );
  const files = store
    ? drafts.flatMap((row) => {
        if (!matchesEvidence(row, target)) return [];
        const attachment = documentFile(row.data.attachment, row.id, store);
        return attachment ? [{ row, attachment }] : [];
      })
    : [];
  const disabled = !saved || !task.available;
  const validDay = calendarDate(day) && day <= localDay();

  async function record(id: string) {
    if (!saved || !validDay || loading || recorded) return;
    const operation = reviewTask.begin();
    if (!operation) return;
    let message = '';
    try {
      const row = await operation.store.getDraft('attachments', id);
      operation.assertCurrent();
      if (!isCurrentScope(operation.store, operation.devices, generation))
        return;
      if (!row || row.id !== id) throw new Error('Evidence unavailable');
      const today = localDay();
      const next = completionDraft(target, row, operation.store, day, today);
      await verifyCompletionEvidence(
        target,
        next,
        row,
        operation.store,
        today,
        (file) => operation.devices.verifyAttachment(file),
      );
      operation.assertCurrent();
      onCompletion(next);
    } catch {
      message = 'Could not verify the saved evidence. Refresh and try again.';
    } finally {
      operation.finish(message);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      <Text style={ui.section}>Site evidence</Text>
      <Text style={ui.muted}>
        Saved locally in Documents. Evidence still requires review.
      </Text>
      <View style={ui.row}>
        <Button
          title="Attach evidence"
          secondary
          busy={task.busy}
          disabled={disabled || !devices?.capabilities.persistentAttachments}
          onPress={() => void capture(false)}
        />
        {devices?.capabilities.camera && (
          <Button
            title="Take site photo"
            secondary
            busy={task.busy}
            disabled={disabled}
            onPress={() => void capture(true)}
          />
        )}
      </View>
      {!!task.message && <Notice>{task.message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {recorded ? (
        <>
          <Notice>
            Completion draft · {recorded.date}. Requires evidence review, QC and
            owner approval.
          </Notice>
          <EvidenceCheck target={target} recorded={recorded} />
          <Button
            title="Clear completion draft"
            secondary
            disabled={disabled || reviewTask.busy}
            onPress={() => onCompletion(null)}
          />
        </>
      ) : (
        <>
          <Field
            label="Actual completion date (YYYY-MM-DD)"
            value={day}
            onChange={setDay}
            error={
              validDay ? undefined : 'Enter a valid date no later than today.'
            }
          />
          <Text style={ui.muted}>
            Select saved evidence below to prepare a completion draft.
          </Text>
        </>
      )}
      {!!reviewTask.message && <Notice error>{reviewTask.message}</Notice>}
      {files.map(({ row: file, attachment }) => (
        <View key={file.id} style={{ gap: 6 }}>
          <Text style={ui.body}>
            {String(file.data.title)}
            {recorded?.evidenceId === file.id &&
            recorded.evidenceRevision === file.revision
              ? ' · Selected evidence'
              : ''}
          </Text>
          <LocalAttachmentActions file={attachment} />
          {!recorded && (
            <Button
              title={'Record completion with ' + String(file.data.title)}
              secondary
              disabled={disabled || !validDay || loading || !!error}
              busy={reviewTask.busy}
              onPress={() => void record(file.id)}
            />
          )}
        </View>
      ))}
      {offset > 0 && (
        <Button
          title="Previous evidence"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset - 25)}
        />
      )}
      {moreDrafts && (
        <Button
          title="More evidence"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset + 25)}
        />
      )}
    </View>
  );
}
