import { router, useLocalSearchParams, type Href } from 'expo-router';
import { batchPath, cutlistId } from '../data/cutlist-batch';
import { useState } from 'react';
import { Text } from 'react-native';
import { useDraft } from '../data/use-draft';
import { addLaminatePreset, laminatePresets } from '../data/laminate-presets';
import { calculationError } from '../domain/calculators';
import {
  manufacturingDefaults,
  manufacturingOptions,
  manufacturingSections,
} from '../domain/manufacturing-settings';
import {
  Badge,
  Button,
  Card,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';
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
  const [addingLaminate, setAddingLaminate] = useState(false);
  const [laminate, setLaminate] = useState('');
  const [laminateError, setLaminateError] = useState('');
  const laminates = laminatePresets(draft.data.laminatePresets);
  function saveLaminate() {
    if (!draft.ready || draft.status !== 'saved') return;
    try {
      draft.update({
        laminatePresets: addLaminatePreset(
          draft.data.laminatePresets,
          laminate,
        ),
      });
      setLaminate('');
      setAddingLaminate(false);
    } catch (cause) {
      setLaminateError(calculationError(cause));
    }
  }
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
      {draft.ready && (
        <Card title="Laminate presets">
          {laminates.map((name) => (
            <Text key={name} style={ui.body}>
              {name}
            </Text>
          ))}
          {addingLaminate ? (
            <>
              <Field
                label="Laminate name"
                value={laminate}
                error={laminateError || undefined}
                onChange={(name) => {
                  setLaminate(name);
                  setLaminateError('');
                }}
              />
              <Button
                title="Save laminate"
                disabled={draft.status !== 'saved'}
                onPress={saveLaminate}
              />
              <Button
                title="Cancel laminate"
                secondary
                onPress={() => {
                  setAddingLaminate(false);
                  setLaminate('');
                  setLaminateError('');
                }}
              />
            </>
          ) : (
            <Button
              title="Add laminate"
              secondary
              busy={draft.status === 'saving'}
              disabled={draft.status !== 'saved'}
              onPress={() => setAddingLaminate(true)}
            />
          )}
        </Card>
      )}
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
