import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { canReviewFinance, financeReport } from '../data/finance-report';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Notice, Screen, ui } from './components';
import { DocumentActions } from './DocumentActions';

export function FinanceReport({ close }: { close(): void }) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const [attempt, retry] = useState(0);
  const permitted = !!store && canReviewFinance(store);
  const [snapshot, setSnapshot] = useState<{
    store: typeof store;
    generation: number;
    attempt: number;
    report: Awaited<ReturnType<typeof financeReport>> | null;
  } | null>(null);
  useEffect(() => {
    if (!store || switching || !permitted) return;
    let active = true;
    const current = () =>
      active && isCurrentScope(store, undefined, generation);
    void financeReport(store, current).then(
      (report) => {
        if (current()) setSnapshot({ store, generation, attempt, report });
      },
      () => {
        if (current())
          setSnapshot({ store, generation, attempt, report: null });
      },
    );
    return () => {
      active = false;
    };
  }, [store, generation, switching, isCurrentScope, attempt, permitted]);
  const report =
    store &&
    !switching &&
    snapshot?.store === store &&
    snapshot.generation === generation &&
    snapshot.attempt === attempt &&
    isCurrentScope(store, undefined, generation) &&
    canReviewFinance(store)
      ? snapshot.report
      : undefined;
  return (
    <Screen
      title="Finance draft summary"
      subtitle="All dates on this device. Confirmed transactions are excluded."
      actions={<Button title="Back to reports" secondary onPress={close} />}
    >
      {store && !switching && !permitted ? (
        <Notice error>
          Finance draft summary is not available in this workspace.
        </Notice>
      ) : report === undefined ? (
        <Notice>Reading saved drafts…</Notice>
      ) : report === null ? (
        <Button title="Retry report" onPress={() => retry(attempt + 1)} />
      ) : (
        <Card title="Unposted drafts">
          {report.rows.map(([label, count, total]) => (
            <Text key={label} style={ui.body}>
              {label} · {count} · {total}
            </Text>
          ))}
          <Notice>Incomplete or unsupported drafts · {report.excluded}</Notice>
          <DocumentActions
            document={{
              title: 'Finance draft summary',
              subtitle: 'All dates · Local drafts only',
              sections: [
                {
                  heading: 'Unposted drafts',
                  columns: ['Category', 'Count', 'Total'],
                  rows: report.rows,
                },
              ],
              footer: `Excluded drafts: ${report.excluded}. No confirmed transactions included.`,
            }}
          />
        </Card>
      )}
    </Screen>
  );
}
