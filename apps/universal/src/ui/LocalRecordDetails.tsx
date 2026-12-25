import { useEffect, useMemo, useState } from 'react';
import { Text } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { WorkspaceRecord } from '../data/workspace-types';
import { workspaceModule } from '../domain/workspace-modules';
import { Card, Empty, ui } from './components';

/** Confirmed records always come from the current local workspace owner. */
export function LocalRecordDetails({
  moduleId,
  id,
}: {
  moduleId: string;
  id: string;
}) {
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
  if (!visible) return <Text style={ui.muted}>Opening record…</Text>;
  const row = loaded.row;
  if (!row)
    return (
      <Empty
        title={
          loaded.error ? 'Record could not be opened' : 'Record unavailable'
        }
        detail="Return to the register or refresh staging access from Account & sign-in."
      />
    );
  return (
    <Card>
      {(definition?.fields ?? [])
        .filter(
          (field) =>
            row.data[field.key] !== undefined && row.data[field.key] !== null,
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
  );
}
