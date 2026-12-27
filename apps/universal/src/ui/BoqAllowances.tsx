import * as Crypto from 'expo-crypto';
import { Text, View } from 'react-native';
import { maxBoqAllowances } from '../data/boq-allowances';
import type { WorkspaceData } from '../data/workspace-types';
import { Button, Card, Field, Notice, ui } from './components';

const fields = [
  ['stage', 'stage'],
  ['detail', 'description'],
  ['amount', 'amount (INR)'],
] as const;

export function BoqAllowances({
  rows,
  change,
  total,
  issue,
}: {
  rows: readonly WorkspaceData[];
  change(rows: WorkspaceData[]): void;
  total: string;
  issue: string;
}) {
  return (
    <Card title="Miscellaneous allowances">
      {rows.map((row, index) => (
        <View key={String(row.id ?? index)} style={{ gap: 10 }}>
          <View style={ui.row}>
            {fields.map(([key, label]) => (
              <Field
                key={key}
                label={`Allowance ${index + 1} ${label}`}
                numeric={key === 'amount'}
                value={String(row[key] ?? '')}
                onChange={(value) =>
                  change(
                    rows.map((item, i) =>
                      i === index ? { ...item, [key]: value } : item,
                    ),
                  )
                }
              />
            ))}
          </View>
          <Button
            title={`Remove allowance ${index + 1}`}
            secondary
            onPress={() => change(rows.filter((_, i) => i !== index))}
          />
        </View>
      ))}
      {issue && <Notice error>{issue}</Notice>}
      {!issue && rows.length > 0 && (
        <Text style={ui.body}>Draft allowance total · {total}</Text>
      )}
      <Button
        title="Add miscellaneous allowance"
        secondary
        disabled={rows.length >= maxBoqAllowances}
        onPress={() => change([...rows, { id: Crypto.randomUUID() }])}
      />
    </Card>
  );
}
