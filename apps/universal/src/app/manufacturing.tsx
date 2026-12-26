import { router, useLocalSearchParams, type Href } from 'expo-router';
import { batchPath, cutlistId } from '../data/cutlist-batch';
import { useState } from 'react';
import { Text } from 'react-native';
import { useDraft } from '../data/use-draft';
import { calculationError } from '../domain/calculators';
import {
  manufacturingDefaults,
  manufacturingOptions,
  manufacturingSections,
} from '../domain/manufacturing-settings';
import { Badge, Button, Card, Notice, Screen, ui } from '../ui/components';
import { DraftRecovery } from '../ui/DraftRecovery';
import { NativeFields } from '../ui/NativeFields';

export default function ManufacturingSettings() {
  const { batch } = useLocalSearchParams<{ batch?: string }>();
  const id = cutlistId(batch);
  const draft = useDraft(
    'cutlist-settings',
    'manufacturing',
    manufacturingDefaults,
  );
  const [section, setSection] = useState(0);
  let error = '';
  try {
    manufacturingOptions(draft.data);
  } catch (cause) {
    error = calculationError(cause);
  }
  return (
    <Screen
      title="Manufacturing settings"
      subtitle="Saved in this workspace. New or regenerated panels use the same rules as the website."
      actions={
        <Button
          title={id ? 'Back to cutlist' : 'Saved cutlists'}
          secondary
          disabled={!draft.ready || draft.status !== 'saved'}
          onPress={() =>
            router.push(
              (id ? batchPath('cutlist', id) : '/modules/cutlist') as Href,
            )
          }
        />
      }
    >
      <DraftRecovery draft={draft} />
      <Card title="Rule groups">
        <Badge tone={draft.status === 'error' || error ? 'danger' : 'success'}>
          {error
            ? 'Complete the rule inputs'
            : draft.status === 'saved'
              ? 'Saved locally'
              : draft.status}
        </Badge>
        {manufacturingSections.map((group, index) => (
          <Button
            key={group.title}
            title={group.title}
            secondary={index !== section}
            onPress={() => setSection(index)}
          />
        ))}
        <Text style={ui.muted}>
          Length and width deductions can include plywood and edge-band
          multipliers. Face A is the inner face; Face B is the outer face.
          Groove X runs along length, and Y along width.
        </Text>
      </Card>
      {error && <Notice error>{error}</Notice>}
      {draft.ready && (
        <Card title={manufacturingSections[section]!.title}>
          <NativeFields
            fields={manufacturingSections[section]!.fields}
            values={draft.data}
            onChange={draft.update}
          />
        </Card>
      )}
      <Notice>
        Changing a rule does not silently replace factory edits. Return to the
        cutlist and regenerate saved units when you want these rules applied to
        existing panels.
      </Notice>
    </Screen>
  );
}
