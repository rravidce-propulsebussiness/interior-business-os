import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  milestoneIssues,
  milestoneRows,
  moveMilestone,
  timelineSummary,
} from '../data/project-timeline';
import type { WorkspaceData } from '../data/workspace-types';
import { operationForm } from '../domain/operation-form';
import { Button, Card, Notice, ui } from './components';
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
}: {
  data: WorkspaceData;
  update(patch: WorkspaceData): void;
  saved: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [remove, setRemove] = useState<string | null>(null);
  const rows = milestoneRows(data.milestones);
  if (!rows || !fields?.length)
    return <Notice error>Cannot safely open this milestone plan.</Notice>;
  const plan = timelineSummary(rows);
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
