import { DraftRecovery } from '../../ui/DraftRecovery';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { collectIssues, type FormIssues } from '../../data/operation-issues';
import { useDraft } from '../../data/use-draft';
import {
  emptyOperationValues,
  operationForm,
  prepareOperationForm,
  type DraftValues,
} from '../../domain/operation-form';
import type { WorkspaceData } from '../../data/workspace-types';
import { Badge, Button, Card, Notice, Screen, ui } from '../../ui/components';
import { NativeFields } from '../../ui/NativeFields';

export default function OperationDraft() {
  const params = useLocalSearchParams<{ action: string }>();
  const action = typeof params.action === 'string' ? params.action : '';
  const definition = operationForm(action);
  const draft = useDraft(
    'operation_drafts',
    action || 'unknown',
    definition ? (emptyOperationValues(action) as WorkspaceData) : {},
  );
  const { data, update, ready, status } = draft;
  const [review, setReview] = useState<{
    action: string;
    data: WorkspaceData;
    issues: FormIssues;
    valid: boolean;
  } | null>(null);
  const current =
    ready && review?.action === action && review.data === data ? review : null;
  const issues = current?.issues ?? {};
  function validate() {
    const result = prepareOperationForm(action, data as DraftValues);
    setReview({
      action,
      data,
      valid: result.ok,
      issues: result.ok ? {} : collectIssues(result.issues),
    });
  }
  return (
    <Screen
      title={definition?.title ?? 'Operation unavailable'}
      subtitle="Prepare the local draft. Required references must already be available on this device."
    >
      <Badge tone={status === 'error' ? 'danger' : 'warning'}>
        {status === 'saved'
          ? 'Saved locally · not submitted'
          : status === 'error'
            ? 'Local save failed'
            : status === 'loading'
              ? 'Opening…'
              : 'Saving…'}
      </Badge>
      <DraftRecovery draft={draft} />
      {definition && ready && (
        <Card>
          <NativeFields
            fields={definition.fields}
            readOnlyKeys={definition.identityFields}
            values={data}
            onChange={update}
            issues={issues}
          />
          <Button title="Validate draft" onPress={validate} />
        </Card>
      )}
      {!!Object.keys(issues).length && (
        <Notice error>
          {Object.entries(issues)
            .map(([key, message]) => `${key || 'Form'}: ${message}`)
            .join('\n')}
        </Notice>
      )}
      {current?.valid && status === 'saved' && (
        <Notice>
          The draft passes the existing business schema. It has not been
          submitted to the server.
        </Notice>
      )}
      {!!definition?.identityFields.length && (
        <Card title="Source record required">
          <Text style={ui.body}>
            This action requires the current authorized source record and
            version. Those values will be supplied by the synchronized record;
            they cannot be typed over in this form.
          </Text>
        </Card>
      )}
      <Text style={ui.muted}>
        Changing work status, stock, measurements or financial records requires
        server confirmation. An offline draft never displays a confirmed
        outcome.
      </Text>
    </Screen>
  );
}
