import { checklistIssues, frozenChecklist } from '../../data/checklist-review';
import {
  missingReferences,
  readOperationSource,
  sourceNeedsSeparateDraft,
  taskDependencyIssues,
} from '../../data/operation-source';
import * as Crypto from 'expo-crypto';
import { stockIssueIssues, stockPatch } from '../../data/stock-draft';
import { materialApprovalIssues } from '../../data/material-approval';
import { useWorkspace } from '../../data/WorkspaceProvider';
import { OperationPicker } from '../../ui/OperationPicker';
import { DraftRecovery } from '../../ui/DraftRecovery';
import { useLocalSearchParams } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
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
  const { store, generation, isCurrentScope } = useWorkspace();
  const source =
    definition?.identityFields.includes('id') && definition.group !== 'save'
      ? definition.sourceEntity
      : null;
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
  const attempt = useRef({ sequence: 0 });
  useLayoutEffect(() => {
    const requests = attempt.current;
    return () => {
      requests.sequence++;
    };
  }, [store, data, generation, action, id]);
  const [review, setReview] = useState<{
    action: string;
    data: WorkspaceData;
    generation: number;
    issues: FormIssues;
    valid: boolean;
  } | null>(null);
  const current =
    ready &&
    review?.action === action &&
    review.data === data &&
    review.generation === generation
      ? review
      : null;
  const issues = current?.issues ?? {};

  async function reviewDraft(selected?: string) {
    if (!store || !ready || !isCurrentScope(store, undefined, generation))
      return;
    const token = ++attempt.current.sequence;
    const live = () =>
      token === attempt.current.sequence &&
      isCurrentScope(store, undefined, generation);
    const show = (valid: boolean, issues: FormIssues) => {
      if (live()) setReview({ action, data, generation, valid, issues });
    };
    setReview(null);
    let reviewedSource: Awaited<ReturnType<typeof readOperationSource>> | null =
      null;
    if (source) {
      try {
        const key = selected ?? data.id;
        if (typeof key !== 'string' || !key) {
          show(false, { id: 'Select a source record.' });
          return;
        }
        const row = await readOperationSource(store, source, key);
        if (!live()) return;
        const checklist = definition?.fields.some(
          (field) => field.key === 'results',
        );
        const same = data.id === key && data.version === row.link.version;
        if (selected) {
          if (sourceNeedsSeparateDraft(data, row.link)) {
            let subject = 'source record';
            if (checklist) subject = 'checklist';
            else if (source === 'project_snags') subject = 'snag';
            else if (definition?.group === 'work_order')
              subject = 'work record';
            else if (definition?.group === 'issue_request') subject = 'request';
            show(false, {
              id:
                'Use a separate draft for another ' + subject + ' or version.',
            });
            return;
          }
          if (checklist) {
            if (Array.isArray(data.results) && data.results.length) return;
            const results = [...frozenChecklist(row.data).keys()].map(
              (key) => ({ key, result: 'not_checked', note: '' }),
            );
            update({ ...row.link, results });
          } else update(row.link);
          return;
        }
        if (!same) {
          show(false, { id: 'Select the current source record and version.' });
          return;
        }
        reviewedSource = row;
        if (checklist) {
          const errors = checklistIssues(action, row.data, data);
          if (Object.keys(errors).length) return show(false, errors);
        }
      } catch {
        show(false, { id: 'A current, authorized source record is required.' });
        return;
      }
    }
    const result = prepareOperationForm(action, data as DraftValues);
    if (!result.ok) return show(false, collectIssues(result.issues));
    if (!definition || !live()) return;
    if (
      reviewedSource &&
      (action === 'dependency_add' || action === 'dependency_remove')
    ) {
      const errors = await taskDependencyIssues(
        store,
        reviewedSource,
        result.value.input.predecessor_id,
        live,
      );
      return show(!Object.keys(errors).length, errors);
    }
    const missing = await missingReferences(
      store,
      definition.fields,
      data,
      live,
    );
    if (Object.keys(missing).length) return show(false, missing);
    if (action === 'stock_issue_to_site') {
      const errors = await stockIssueIssues(store, result.value.input, live);
      return show(!Object.keys(errors).length, errors);
    }
    if (action === 'request_approve' && reviewedSource) {
      try {
        const approvalIssues = await materialApprovalIssues(
          store,
          reviewedSource,
          data,
          live,
        );
        return show(!Object.keys(approvalIssues).length, approvalIssues);
      } catch {
        return show(false, {
          items: 'The reviewed request items could not be read.',
        });
      }
    }
    show(true, {});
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
      {source && ready && (
        <Card title="Source record">
          <NativeFields
            key={id + ':source'}
            fields={[
              {
                key: 'id',
                label: 'Source',
                reference: source,
                required: true,
              },
            ]}
            values={data}
            issues={issues}
            onChange={(patch) => {
              if (typeof patch.id === 'string') void reviewDraft(patch.id);
            }}
          />
          {typeof data.version === 'string' && !!data.version && (
            <Text style={ui.muted}>Selected version {data.version}</Text>
          )}
        </Card>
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
          <Button
            title="Validate draft"
            disabled={status !== 'saved'}
            onPress={() => void reviewDraft()}
          />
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
      <Text style={ui.muted}>
        Changing work status, stock, measurements or financial records requires
        server confirmation. An offline draft never displays a confirmed
        outcome.
      </Text>
    </Screen>
  );
}
