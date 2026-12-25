import { DraftRecovery } from '../../../ui/DraftRecovery';
import { router, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../../../data/WorkspaceProvider';
import type { WorkspaceRecord } from '../../../data/workspace-types';
import { useDraft } from '../../../data/use-draft';
import { workspaceModule } from '../../../domain/workspace-modules';
import {
  Badge,
  Button,
  Card,
  Empty,
  Notice,
  Screen,
  ui,
} from '../../../ui/components';
import { NativeFields } from '../../../ui/NativeFields';

export default function Record() {
  const params = useLocalSearchParams<{ module: string; id: string }>();
  const moduleId =
    typeof params.module === 'string' ? params.module : 'unknown';
  const id = typeof params.id === 'string' ? params.id : 'unknown';
  const { store } = useWorkspace();
  return store?.can('draft:read', moduleId, { id }) &&
    store.can('draft:write', moduleId, { id }) ? (
    <RecordEditor moduleId={moduleId} id={id} />
  ) : (
    <ReadOnlyRecord moduleId={moduleId} id={id} />
  );
}

function ReadOnlyRecord({ moduleId, id }: { moduleId: string; id: string }) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const definition = workspaceModule(moduleId);
  const query = useMemo(() => ({ store, moduleId, id }), [store, moduleId, id]);
  const [loaded, setLoaded] = useState<{
    query: typeof query;
    row: WorkspaceRecord | null;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const owner = query.store;
    if (owner && !switching) {
      void owner
        .get(query.moduleId, query.id)
        .then((row) => {
          if (active && isCurrentScope(owner))
            setLoaded({ query, row, error: false });
        })
        .catch(() => {
          if (active && isCurrentScope(owner))
            setLoaded({ query, row: null, error: true });
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation, switching, isCurrentScope]);
  const visible =
    !switching && store && isCurrentScope(store) && loaded?.query === query;
  const row = visible ? loaded.row : null;
  const fields = definition?.fields ?? [];
  return (
    <Screen
      title={definition?.title ?? 'Record'}
      subtitle="View the authorized record saved on this device."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <Badge>Read only</Badge>
      {!visible ? (
        <Text style={ui.muted}>Opening record…</Text>
      ) : !row ? (
        <Empty
          title={
            loaded.error ? 'Record could not be opened' : 'Record unavailable'
          }
          detail="Return to the register or refresh staging access from Account & sign-in."
        />
      ) : (
        <Card>
          {fields
            .filter(
              (field) =>
                row.data[field.key] !== undefined &&
                row.data[field.key] !== null,
            )
            .map((field) => {
              const value = row.data[field.key];
              return (
                <Text key={field.key} style={ui.body}>
                  {field.label}:{' '}
                  {typeof value === 'boolean'
                    ? value
                      ? 'Yes'
                      : 'No'
                    : typeof value === 'object'
                      ? JSON.stringify(value)
                      : String(value ?? '')}
                </Text>
              );
            })}
          {!!row.status && <Text style={ui.body}>Status: {row.status}</Text>}
        </Card>
      )}
    </Screen>
  );
}

function RecordEditor({ moduleId, id }: { moduleId: string; id: string }) {
  const definition = workspaceModule(moduleId);
  const defaults = Object.fromEntries(
    (definition?.fields ?? []).map((field) => [
      field.key,
      field.children ? [] : field.type === 'boolean' ? false : '',
    ]),
  );
  const draft = useDraft(moduleId, id, defaults);
  const { data, update, ready, status } = draft;
  return (
    <Screen
      title={definition?.title ?? 'Record'}
      subtitle="Draft edits are saved on this device as you work."
      actions={
        <Button
          title="Back to register"
          secondary
          onPress={() => router.back()}
        />
      }
    >
      <Badge
        tone={
          status === 'error'
            ? 'danger'
            : status === 'saved'
              ? 'success'
              : 'warning'
        }
      >
        {status === 'loading'
          ? 'Opening local draft…'
          : status === 'saving'
            ? 'Saving locally…'
            : status === 'error'
              ? 'Save failed · keep this screen open'
              : 'Saved locally · not submitted'}
      </Badge>
      <DraftRecovery draft={draft} />
      {ready && (
        <Card>
          {definition?.fields.length ? (
            <NativeFields
              fields={definition.fields}
              values={data}
              onChange={update}
            />
          ) : Object.keys(data).length ? (
            Object.entries(data).map(([key, value]) => (
              <Text key={key} style={ui.body}>
                {key.replaceAll('_', ' ')}:{' '}
                {typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value ?? '')}
              </Text>
            ))
          ) : (
            <Empty
              title="No record is available"
              detail="Return to the register and synchronize authorized records."
            />
          )}
        </Card>
      )}
      <Notice>
        These changes are a local draft. They have not changed a server record.
        Live submission requires the module’s authorized, idempotent server
        writer and receipt verification.
      </Notice>
    </Screen>
  );
}
