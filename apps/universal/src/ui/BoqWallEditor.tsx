import * as Crypto from 'expo-crypto';
import { Text, View } from 'react-native';
import { maxWallsPerFloor, wallDraftRows } from '../data/boq-walls';
import type { JsonValue, WorkspaceData } from '../data/workspace-types';
import { Button, Card, Field, ui } from './components';

const dimensionFields = [
  ['count', 'quantity'],
  ['lengthFeet', 'length (ft)'],
  ['heightFeet', 'height (ft)'],
] as const;

export function BoqWallEditor({
  value,
  change,
}: {
  value: JsonValue | undefined;
  change(rows: WorkspaceData[]): void;
}) {
  const walls = wallDraftRows(value);
  function edit(index: number, patch: WorkspaceData) {
    change(
      walls.map((wall, i) => (i === index ? { ...wall, ...patch } : wall)),
    );
  }
  return (
    <Card title="Measured walls">
      <Text style={ui.muted}>
        Enter all wall segments for this floor. Measurements feed masonry and
        plaster quantities.
      </Text>
      {walls.map((wall, index) => (
        <View key={String(wall.id ?? index)} style={{ gap: 10 }}>
          <View style={ui.row}>
            <Field
              label={`Wall ${index + 1} name`}
              value={String(wall.name ?? '')}
              onChange={(name) => edit(index, { name })}
            />
            {dimensionFields.map(([key, label]) => (
              <Field
                key={key}
                label={`Wall ${index + 1} ${label}`}
                numeric
                value={String(wall[key] ?? '')}
                onChange={(value) => edit(index, { [key]: value })}
              />
            ))}
          </View>
          <Text style={ui.muted}>
            {wall.location === 'internal' ? 'Internal' : 'External'} ·{' '}
            {String(wall.thicknessIn)} in
          </Text>
          <View style={ui.row}>
            <Button
              title="External wall"
              secondary={wall.location !== 'external'}
              onPress={() =>
                edit(index, { location: 'external', thicknessIn: 9 })
              }
            />
            <Button
              title="Internal wall"
              secondary={wall.location !== 'internal'}
              onPress={() =>
                edit(index, { location: 'internal', thicknessIn: 4 })
              }
            />
            {[4, 9].map((thicknessIn) => (
              <Button
                key={thicknessIn}
                title={`${thicknessIn} inch wall`}
                secondary={wall.thicknessIn !== thicknessIn}
                onPress={() => edit(index, { thicknessIn })}
              />
            ))}
            <Button
              title={`Remove wall ${index + 1}`}
              secondary
              onPress={() => change(walls.filter((_, i) => i !== index))}
            />
          </View>
          <View style={ui.divider} />
        </View>
      ))}
      <Button
        title="Add measured wall"
        secondary
        disabled={walls.length >= maxWallsPerFloor}
        onPress={() =>
          change([
            ...walls,
            {
              id: Crypto.randomUUID(),
              name: `Wall ${walls.length + 1}`,
              location: 'external',
              thicknessIn: 9,
              count: '1',
              lengthFeet: '',
              heightFeet: '',
            },
          ])
        }
      />
    </Card>
  );
}
