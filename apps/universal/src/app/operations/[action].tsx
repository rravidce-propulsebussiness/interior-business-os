import * as Crypto from 'expo-crypto';
import { stockPatch } from '../../data/stock-draft';
import { useWorkspace } from '../../data/WorkspaceProvider';
import { OperationPicker } from '../../ui/OperationPicker';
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
  const { store, isCurrentScope } = useWorkspace();
  const [selection, setSelection] = useState<{
    owner: typeof store;
    action: string;
    id: string;
  } | null>(null);
  const [picking, setPicking] = useState(false);
  const id =
    selection?.owner === store && selection.action === action
      ? selection.id
      : action;
  const draft = useDraft(
    'operation_drafts',
    id || 'unknown',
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
      {definition && ready && store?.mode === 'fixture' && (
        <>
          <Text style={ui.muted}>
            {id === action ? 'Original draft' : 'Draft · ' + id.slice(-8)}
          </Text>
          <Button
            title={picking ? 'Close draft list' : 'Manage drafts'}
            secondary
            disabled={status !== 'saved'}
            onPress={() => setPicking(!picking)}
          />
          {picking && status === 'saved' && (
            <OperationPicker
              key={action}
              action={action}
              selected={id}
              choose={(next) => {
                if (!isCurrentScope(store)) return;
                setReview(null);
                setPicking(false);
                setSelection({ owner: store, action, id: next });
              }}
            />
          )}
        </>
      )}
      {definition && ready && (
        <Card>
          <NativeFields
            key={id}
            fields={definition.fields}
            readOnlyKeys={definition.identityFields}
            values={data}
            onChange={(patch) =>
              update(
                definition.group === 'stock'
                  ? stockPatch(data, patch, () => Crypto.randomUUID())
                  : patch,
              )
            }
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
      {definition?.group === 'stock' && (
        <Notice>
          Stock drafts have a local reference after the first edit. Quantities
          on hand change only after the server confirms a movement.
        </Notice>
      )}
      {definition?.identityFields.includes('id') &&
        definition.group !== 'save' && (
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
