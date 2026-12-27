import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  completionDraftDate,
  dailyPlan,
  localDay,
  milestoneIssues,
  milestoneRows,
  moveMilestone,
  timelineSummary,
  unplannedPaymentStages,
} from '../data/project-timeline';
import { readCompletion } from '../data/milestone-evidence';
import type { WorkspaceData } from '../data/workspace-types';
import { operationForm } from '../domain/operation-form';
import { Button, Card, Field, Notice, ui } from './components';
import { DocumentActions } from './DocumentActions';
import { MilestoneEvidence } from './MilestoneEvidence';
import { NativeFields } from './NativeFields';

const fields = operationForm('save_project_milestones')?.fields.filter(
  (field) =>
    ['name', 'description', 'planned_start', 'planned_end', 'notes'].includes(
      field.key,
    ),
);

export function ProjectTimeline({
  data,
  update,
  saved,
  paymentStages,
}: {
  data: WorkspaceData;
  update(patch: WorkspaceData): void;
  saved: boolean;
  paymentStages: readonly { name: string }[];
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [remove, setRemove] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const rows = milestoneRows(data.milestones);
  if (!rows || !fields?.length)
    return <Notice error>Cannot safely open this milestone plan.</Notice>;
  const plan = timelineSummary(rows);
  const missingStages = unplannedPaymentStages(rows, paymentStages);
  const daily = day === null ? null : dailyPlan(rows, day);
  const select = (id: string | null) => {
    setRemove(null);
    setExpanded(id);
  };
  return (
    <Card title="Milestone plan">
      {plan && (
        <Text style={ui.body}>
          {plan.start} to {plan.end} · {rows.length} milestones
        </Text>
      )}
      {missingStages.length > 0 && (
        <Button
          title="Add payment stages to milestone plan"
          secondary
          disabled={!saved}
          onPress={() => {
            const added = missingStages.map((name) => ({
              id: Crypto.randomUUID(),
              name,
              paymentStage: name,
            }));
            update({ milestones: [...rows, ...added] });
            select(added[0]!.id);
          }}
        />
      )}
      {rows.length > 0 && (
        <Button
          title={day === null ? 'Show today’s work' : 'Close daily plan'}
          secondary
          onPress={() => setDay(day === null ? localDay() : null)}
        />
      )}
      {day !== null && rows.length > 0 && (
        <View style={{ gap: 10 }}>
          <Field
            label="Planned work on (YYYY-MM-DD)"
            value={day}
            onChange={setDay}
            error={daily ? undefined : 'Enter a valid date.'}
          />
          <Button title="Today" secondary onPress={() => setDay(localDay())} />
          {daily && !daily.work.length && (
            <Notice>No dated milestones planned for this day.</Notice>
          )}
          {daily && daily.incomplete > 0 && (
            <Notice>Incomplete milestones excluded · {daily.incomplete}</Notice>
          )}
          {daily?.work.map((item) => {
            const completion = completionDraftDate(item, day);
            return (
              <Text key={String(item.id)} style={ui.body}>
                {String(item.name)}
                {item.description ? ' · ' + String(item.description) : ''}
                {completion ? ' · Completion draft · ' + completion : ''}
              </Text>
            );
          })}
          {!!daily?.earlierWork.length && (
            <Text style={ui.section}>
              Earlier milestones without completion drafts
            </Text>
          )}
          {daily?.earlierWork.map((item) => (
            <Text key={String(item.id)} style={ui.body}>
              {String(item.name)} · Planned end {String(item.planned_end)}
            </Text>
          ))}
        </View>
      )}
      {rows.map((row, index) => {
        const id = String(row.id);
        const issues = milestoneIssues(row);
        const name = String(row.name || 'New milestone');
        return (
          <View key={id} style={{ gap: 10 }}>
            <Button
              title={`${index + 1}. ${name}`}
              secondary={expanded !== id}
              onPress={() => select(expanded === id ? null : id)}
            />
            <Text style={ui.muted}>
              {Object.keys(issues).length
                ? 'Complete the milestone name and dates.'
                : `${row.planned_start} to ${row.planned_end}`}
            </Text>
            {!!readCompletion(row.completion) && (
              <Text style={ui.muted}>Completion draft · Pending QC</Text>
            )}
            {expanded === id && (
              <>
                <NativeFields
                  fields={fields}
                  values={row}
                  issues={issues}
                  onChange={(patch) => {
                    setRemove(null);
                    update({
                      milestones: rows.map((item) =>
                        item.id === id ? { ...item, ...patch } : item,
                      ),
                    });
                  }}
                />
                <MilestoneEvidence
                  key={id}
                  saved={saved && !Object.keys(issues).length}
                  completion={row.completion}
                  onCompletion={(completion) =>
                    update({
                      milestones: rows.map((item) =>
                        item.id === id ? { ...item, completion } : item,
                      ),
                    })
                  }
                  target={{
                    projectId: 'project-' + String(data.quotationId),
                    milestoneId: id,
                    projectName: String(data.name),
                    milestoneName: name,
                  }}
                />
                <View style={ui.row}>
                  {([-1, 1] as const).map((step) => (
                    <Button
                      key={step}
                      title={step < 0 ? 'Move earlier' : 'Move later'}
                      secondary
                      disabled={!rows[index + step] || remove === id}
                      onPress={() =>
                        update({ milestones: moveMilestone(rows, index, step) })
                      }
                    />
                  ))}
                  {remove === id ? (
                    <>
                      <Notice>
                        Removing this milestone keeps its files in Documents.
                      </Notice>
                      <Button
                        title="Keep milestone"
                        onPress={() => setRemove(null)}
                      />
                      <Button
                        title="Confirm removal"
                        secondary
                        onPress={() => {
                          update({
                            milestones: rows.filter((item) => item.id !== id),
                          });
                          select(null);
                        }}
                      />
                    </>
                  ) : (
                    <Button
                      title="Remove milestone"
                      secondary
                      onPress={() => setRemove(id)}
                    />
                  )}
                </View>
              </>
            )}
          </View>
        );
      })}
      <Button
        title="Add milestone"
        onPress={() => {
          const id = Crypto.randomUUID();
          update({ milestones: [...rows, { id }] });
          select(id);
        }}
      />
      {plan && (
        <DocumentActions
          disabled={!saved}
          document={{
            title: String(data.name || 'Project') + ' · Milestone plan',
            subtitle: String(data.customer ?? ''),
            sections: [
              {
                heading: 'Planned work',
                columns: ['No.', 'Milestone', 'Start', 'End', 'Description'],
                rows: plan.lines,
              },
            ],
            footer: 'Local planning draft. Dates are subject to approval.',
          }}
        />
      )}
    </Card>
  );
}
