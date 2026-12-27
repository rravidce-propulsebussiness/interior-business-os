import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  canReviewFinance,
  financeReport,
  reportRange,
} from '../data/finance-report';
import { useWorkspace } from '../data/WorkspaceProvider';
import { Button, Card, Field, Notice, Screen, ui } from './components';
import { DocumentActions } from './DocumentActions';

export function FinanceReport({ close }: { close(): void }) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const [attempt, retry] = useState(0);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [party, setParty] = useState('');
  const range = reportRange(from, to);
  const permitted = !!store && canReviewFinance(store);
  const [snapshot, setSnapshot] = useState<{
    store: typeof store;
    generation: number;
    attempt: number;
    range: string;
    party: string;
    report: Awaited<ReturnType<typeof financeReport>> | null;
  } | null>(null);
  useEffect(() => {
    if (!store || switching || !permitted || !range) return;
    let active = true;
    const current = () =>
      active && isCurrentScope(store, undefined, generation);
    void financeReport(store, current, from, to, party).then(
      (report) => {
        if (current())
          setSnapshot({ store, generation, attempt, range, party, report });
      },
      () => {
        if (current())
          setSnapshot({
            store,
            generation,
            attempt,
            range,
            party,
            report: null,
          });
      },
    );
    return () => {
      active = false;
    };
  }, [
    store,
    generation,
    switching,
    isCurrentScope,
    attempt,
    permitted,
    range,
    from,
    to,
    party,
  ]);
  const report =
    store &&
    !switching &&
    snapshot?.store === store &&
    snapshot.generation === generation &&
    snapshot.attempt === attempt &&
    snapshot.range === range &&
    snapshot.party === party &&
    isCurrentScope(store, undefined, generation) &&
    canReviewFinance(store)
      ? snapshot.report
      : undefined;
  return (
    <Screen
      title="Finance draft summary"
      subtitle="Local drafts only. Confirmed transactions are excluded."
      actions={<Button title="Back to reports" secondary onPress={close} />}
    >
      {permitted && !switching && (
        <Card title="Report filters">
          <Field
            label="From date"
            placeholder="YYYY-MM-DD"
            value={from}
            onChange={setFrom}
          />
          <Field
            label="Through date"
            placeholder="YYYY-MM-DD"
            value={to}
            onChange={setTo}
          />
          {!!(from || to) && (
            <Button
              title="Clear dates"
              secondary
              onPress={() => {
                setFrom('');
                setTo('');
              }}
            />
          )}
          <Field
            label="Party name filter"
            value={party}
            onChange={(value) => setParty(value.slice(0, 500))}
          />
        </Card>
      )}
      {store && !switching && !permitted ? (
        <Notice error>
          Finance draft summary is not available in this workspace.
        </Notice>
      ) : !range ? (
        <Notice error>Use YYYY-MM-DD, earlier date first.</Notice>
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
          <Text style={ui.body}>Net payments · {report.netPayments}</Text>
          {report.methods.map(([method, incoming, outgoing, net]) => (
            <Text key={method} style={ui.body}>
              {method} · In {incoming} · Out {outgoing} · Net {net}
            </Text>
          ))}
          <Notice>Incomplete or unsupported drafts · {report.excluded}</Notice>
          <DocumentActions
            document={{
              title: 'Finance draft summary',
              subtitle: [
                report.range,
                report.partyFilter && 'Party filter: ' + report.partyFilter,
                'Local drafts only',
              ]
                .filter(Boolean)
                .join(' · '),
              sections: [
                {
                  heading: 'Unposted drafts',
                  columns: ['Category', 'Count', 'Total'],
                  rows: report.rows,
                },
                {
                  heading: 'Net payments · ' + report.netPayments,
                  columns: ['Method', 'Incoming', 'Outgoing', 'Net'],
                  rows: report.methods.length
                    ? report.methods
                    : [['No payment drafts', '', '', '']],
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
