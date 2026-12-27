import * as Crypto from 'expo-crypto';
import { Text, View } from 'react-native';
import {
  kitchenDraftRows,
  kitchenFields,
  maxMeasuredKitchens,
} from '../data/boq-kitchens';
import type { JsonValue, WorkspaceData } from '../data/workspace-types';
import { Button, Card, Field, ui } from './components';

export function BoqKitchenEditor({
  value,
  change,
}: {
  value: JsonValue | undefined;
  change(rows: WorkspaceData[] | null): void;
}) {
  const kitchens = kitchenDraftRows(value);
  function edit(index: number, patch: WorkspaceData) {
    change(
      kitchens.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }
  return (
    <Card title="Measured kitchens">
      <Text style={ui.muted}>
        Enter each kitchen separately. Enter two zeros for a platform or wall
        tiling that is out of scope.
      </Text>
      {kitchens.map((row, index) => (
        <View key={String(row.id ?? index)} style={{ gap: 10 }}>
          <View style={ui.row}>
            <Field
              label={`Kitchen ${index + 1} name`}
              value={String(row.name ?? '')}
              onChange={(name) => edit(index, { name })}
            />
            {kitchenFields.map(([key, label]) => (
              <Field
                key={key}
                label={`Kitchen ${index + 1} ${label.toLowerCase()}`}
                numeric
                value={String(row[key] ?? '')}
                onChange={(size) => edit(index, { [key]: size })}
              />
            ))}
          </View>
          <Button
            title={`Remove kitchen ${index + 1}`}
            secondary
            onPress={() => change(kitchens.filter((_, i) => i !== index))}
          />
        </View>
      ))}
      <View style={ui.row}>
        <Button
          title="Add measured kitchen"
          secondary
          disabled={kitchens.length >= maxMeasuredKitchens}
          onPress={() =>
            change([
              ...kitchens,
              {
                id: Crypto.randomUUID(),
                name: `Kitchen ${kitchens.length + 1}`,
              },
            ])
          }
        />
        {value != null && (
          <Button
            title="Use typical kitchen sizes"
            secondary
            onPress={() => change(null)}
          />
        )}
      </View>
      {value != null && kitchens.length === 0 && (
        <Text style={ui.muted}>
          No kitchens included in this floor section.
        </Text>
      )}
    </Card>
  );
}
