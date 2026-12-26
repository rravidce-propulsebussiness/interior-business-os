import { useState } from 'react';
import { Text, View } from 'react-native';
import { localDay } from '../data/project-timeline';
import {
  diaryDays,
  diaryFields,
  diaryKey,
  diaryReview,
} from '../data/site-diary';
import { useDraft } from '../data/use-draft';
import { useWorkspaceRows } from '../data/use-workspace-rows';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Field, Notice, ui } from './components';
import { DocumentActions } from './DocumentActions';
import { DraftRecovery } from './DraftRecovery';

const moduleId = 'site_journals';

function Entry({
  id,
  day,
  name,
}: {
  id: string;
  day: string;
  name: string;
}) {
  const draft = useDraft(moduleId, id, {});
  const { data, ready, status, update } = draft;
  const { document, issues } = diaryReview(data, day, name);
  return (
    <View style={{ gap: 10 }}>
      <DraftRecovery draft={draft} />
      {ready && (
        <>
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
          {document && (
            <DocumentActions
              disabled={status !== 'saved'}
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
}: {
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
          {id && <Entry key={id} id={id} day={day} name={name} />}
        </>
      )}
    </Card>
  );
}
