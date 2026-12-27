import { useState } from 'react';
import { Text, View } from 'react-native';
import { localDay } from '../data/project-timeline';
import {
  diaryAttachment,
  diaryDays,
  diaryFields,
  diaryKey,
  diaryReview,
} from '../data/site-diary';
import { useDraft } from '../data/use-draft';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { LocalAttachment } from '../platform/device-types';
import { supportsTextPreview } from '../platform/text-preview';
import { Button, Card, Field, Notice, ui } from './components';
import { DocumentActions } from './DocumentActions';
import { DraftRecovery } from './DraftRecovery';
import { TextAttachmentPreview } from './TextAttachmentPreview';
import { useAttachmentCapture } from './useAttachmentCapture';
import { useScopedTask } from './useScopedTask';

const moduleId = 'site_journals';

type Schedule = { milestones: unknown; saved: boolean };

function ReportAttachment({ file }: { file: LocalAttachment }) {
  const task = useScopedTask(file.id);
  async function share() {
    const operation = task.begin();
    if (!operation) return;
    try {
      await operation.devices.shareAttachment(file);
      operation.finish();
    } catch {
      operation.finish('Unable to share this local file.');
    }
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={ui.body}>{file.name}</Text>
      {supportsTextPreview(file) && <TextAttachmentPreview file={file} />}
      <Button
        title={'Share ' + file.name}
        secondary
        busy={task.busy}
        disabled={!task.available}
        onPress={() => void share()}
      />
      {!!task.message && <Notice error>{task.message}</Notice>}
    </View>
  );
}

function ReportAttachments({
  id,
  name,
  saved,
}: {
  id: string;
  name: string;
  saved: boolean;
}) {
  const workspace = useWorkspace();
  const { store, devices } = workspace;
  const { task, capture } = useAttachmentCapture({
    diaryId: id,
    projectName: name,
  });
  const [offset, setOffset] = useState(0);
  const { drafts, moreDrafts, loading, error } = useWorkspaceRows(
    workspace,
    'attachments',
    id,
    offset,
  );
  const files = store
    ? drafts.flatMap((draft) => {
        const file = diaryAttachment(draft, id, store);
        return file ? [file] : [];
      })
    : [];
  return (
    <Card title="Report attachments">
      <View style={ui.row}>
        <Button
          title="Attach file to report"
          secondary
          busy={task.busy}
          disabled={
            !saved ||
            !task.available ||
            !devices?.capabilities.persistentAttachments
          }
          onPress={() => void capture(false)}
        />
        {devices?.capabilities.camera && (
          <Button
            title="Take report photo"
            secondary
            busy={task.busy}
            disabled={!saved || !task.available}
            onPress={() => void capture(true)}
          />
        )}
      </View>
      {!!task.message && <Notice>{task.message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {files.map((file) => (
        <ReportAttachment key={file.id} file={file} />
      ))}
      {offset > 0 && (
        <Button
          title="Previous report attachments"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset - 25)}
        />
      )}
      {moreDrafts && (
        <Button
          title="More report attachments"
          secondary
          disabled={loading}
          onPress={() => setOffset(offset + 25)}
        />
      )}
    </Card>
  );
}

function Entry({
  id,
  day,
  name,
  milestones,
  saved,
}: Schedule & { id: string; day: string; name: string }) {
  const draft = useDraft(moduleId, id, {});
  const { data, ready, status, update } = draft;
  const { document, issues, plan } = diaryReview(data, day, name, milestones);
  return (
    <View style={{ gap: 10 }}>
      <DraftRecovery draft={draft} />
      {ready && (
        <>
          {plan?.work.map((item) => (
            <Text key={String(item.id)} style={ui.body}>
              Planned · {String(item.name)}
            </Text>
          ))}
          {(!plan || plan.incomplete > 0) && (
            <Notice>Some milestones could not be included.</Notice>
          )}
          {diaryFields.map(([key, label]) => (
            <Field
              key={key}
              label={label}
              numeric={key === 'crew'}
              multiline={key !== 'crew'}
              value={String(data[key] ?? '')}
              error={issues[key]}
              onChange={(value) => update({ [key]: value })}
            />
          ))}
          {status === 'saving' && <Notice>Saving diary…</Notice>}
          {status === 'saved' && Object.keys(data).length > 0 && (
            <Notice>Diary saved locally</Notice>
          )}
          <ReportAttachments
            id={id}
            name={name}
            saved={saved && status === 'saved' && Object.keys(data).length > 0}
          />
          {document && (
            <DocumentActions
              disabled={!saved || status !== 'saved'}
              document={document}
            />
          )}
        </>
      )}
    </View>
  );
}

function History({
  project,
  select,
}: {
  project: string;
  select(day: string): void;
}) {
  const workspace = useWorkspace();
  const [offset, setOffset] = useState(0);
  const { drafts, loading, moreDrafts, error } = useWorkspaceRows(
    workspace,
    moduleId,
    project + ':',
    offset,
  );
  const days = diaryDays(project, drafts);
  return (
    <View style={{ gap: 10 }}>
      <Text style={ui.section}>Saved entries</Text>
      {error && <Notice error>{error}</Notice>}
      {!loading && !error && !days.length && <Notice>No entries here.</Notice>}
      {days.map((day) => (
        <Button
          key={day}
          title={'Open diary ' + day}
          secondary
          onPress={() => select(day)}
        />
      ))}
      {offset > 0 && (
        <Button
          title="Previous diary page"
          secondary
          onPress={() => setOffset(offset - 25)}
        />
      )}
      {moreDrafts && (
        <Button
          title="Next diary page"
          secondary
          onPress={() => setOffset(offset + 25)}
        />
      )}
    </View>
  );
}

export function SiteDiary({
  project,
  name,
  milestones,
  saved,
}: Schedule & {
  project: string;
  name: string;
}) {
  const [day, setDay] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const id = day && diaryKey(project, day);
  return (
    <Card title="Site diary">
      <Button
        title={day === null ? 'Open daily report' : 'Close daily report'}
        secondary
        onPress={() => setDay(day === null ? localDay() : null)}
      />
      {day !== null && (
        <>
          <Field
            label="Report date"
            value={day}
            onChange={setDay}
            error={id ? undefined : 'Enter a valid date in YYYY-MM-DD format.'}
          />
          <Button
            title={history ? 'Hide saved entries' : 'Browse saved entries'}
            secondary
            onPress={() => setHistory(!history)}
          />
          {history && (
            <History
              project={project}
              select={(value) => {
                setDay(value);
                setHistory(false);
              }}
            />
          )}
          {id && (
            <Entry
              key={id}
              id={id}
              day={day}
              name={name}
              milestones={milestones}
              saved={saved}
            />
          )}
        </>
      )}
    </Card>
  );
}
