import { EmployeeAttendance } from './EmployeeAttendance';
import { registerPresentation } from '../data/record-presentation';
import { useEffect, useMemo, useState } from 'react';
import { Text } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { createRegisterPageCache } from '../data/register-page-cache';
import type { WorkspaceRecord } from '../data/workspace-types';
import { workspaceModule } from '../domain/workspace-modules';
import {
  confirmedContactPhone,
  openConfirmedContactDialer,
} from '../data/contact-dialer';
import { Button, Card, Empty, Notice, ui } from './components';
import { useScopedRecordTask } from './useScopedTask';
import { openPhoneDialer } from '../platform/phone-dialer';

const details = createRegisterPageCache<WorkspaceRecord>(16);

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
  const key = JSON.stringify([moduleId, id]);
  const [attempt, retry] = useState(0);
  const [loaded, setLoaded] = useState<{
    query: typeof query;
    generation: number;
    attempt: number;
    row: WorkspaceRecord | null;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    let active = true;
    const owner = query.store;
    const current = () =>
      active && owner !== null && isCurrentScope(owner, undefined, generation);
    if (owner && !switching) {
      void owner
        .get(query.moduleId, query.id)
        .then((row) => {
          if (!current()) return;
          if (row && owner.mode === 'fixture')
            details.remember(owner, generation, key, row);
          else details.forget(owner, generation, key);
          setLoaded({ query, generation, attempt, row, error: false });
        })
        .catch(() => {
          if (!current()) return;
          details.forget(owner, generation, key);
          setLoaded({ query, generation, attempt, row: null, error: true });
        });
    }
    return () => {
      active = false;
    };
  }, [query, generation, switching, isCurrentScope, key, attempt]);
  const visible =
    !switching &&
    store &&
    isCurrentScope(store, undefined, generation) &&
    loaded?.query === query &&
    (loaded.generation === generation ||
      (moduleId === 'employees' && store.mode === 'fixture' && !!loaded.row)) &&
    loaded.attempt === attempt;
  // Only isolated fixture details may be retained across screen lifetimes.
  // Verified rows must be re-read under the current authority and generation.
  const cached =
    !visible &&
    !switching &&
    attempt === 0 &&
    store?.mode === 'fixture' &&
    isCurrentScope(store, undefined, generation)
      ? details.peek(store, generation, key)
      : undefined;
  if (!visible && !cached) return <Text style={ui.muted}>Opening record…</Text>;
  const row = visible ? loaded.row : cached;
  if (!row)
    return (
      <Card>
        <Empty
          title={
            visible && loaded.error
              ? 'Record could not be opened'
              : 'Record unavailable'
          }
          detail="Return to the register or refresh staging access from Account & sign-in."
        />
        {visible && loaded.error && (
          <Button
            title="Retry record"
            secondary
            onPress={() => retry((value) => value + 1)}
          />
        )}
      </Card>
    );
  if (moduleId === 'employees' && store?.mode === 'fixture') {
    const summary = registerPresentation(moduleId, row.data, row.status);
    return (
      <>
        <Card title={summary.title}>
          <Text style={ui.body}>{summary.subtitle}</Text>
          <Text style={ui.muted}>{summary.status}</Text>
        </Card>
        {row.status === 'active' &&
          row.id === id &&
          row.module === moduleId &&
          store.can('draft:read', 'attendance') &&
          store.can('draft:write', 'attendance') && (
            <EmployeeAttendance key={id} employee={id} />
          )}
      </>
    );
  }
  const phone = confirmedContactPhone(row, moduleId, id);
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
      {phone && <ContactDialer moduleId={moduleId} id={id} phone={phone} />}
    </Card>
  );
}

function ContactDialer({
  moduleId,
  id,
  phone,
}: {
  moduleId: string;
  id: string;
  phone: string;
}) {
  const task = useScopedRecordTask(JSON.stringify([moduleId, id, phone]));
  async function call() {
    const operation = task.begin();
    if (!operation) return;
    let message = '';
    try {
      await openConfirmedContactDialer(
        operation.store,
        { openPhoneDialer },
        operation.assertCurrent,
        moduleId,
        id,
        phone,
      );
    } catch {
      message =
        'The phone dialer could not be opened. Refresh the confirmed record and try again.';
    } finally {
      operation.finish(message);
    }
  }
  return (
    <>
      <Button
        title="Normal phone call"
        secondary
        busy={task.busy}
        disabled={!task.available || task.busy}
        onPress={() => void call()}
      />
      <Text style={ui.muted}>
        Opens your device dialer independently of WhatsApp calling.
      </Text>
      {!!task.message && <Notice error>{task.message}</Notice>}
    </>
  );
}
