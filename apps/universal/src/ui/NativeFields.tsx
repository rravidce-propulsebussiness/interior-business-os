import type { OperationField } from '@business-os/core/operations-command';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import type {
  JsonValue,
  ScopedWorkspaceStore,
  WorkspaceData,
} from '../data/workspace-types';
import { recordTitle } from '../domain/workspace-modules';
import { Button, Card, Field, ui } from './components';
import { colors } from './tokens';

function ReferenceField({
  field,
  value,
  change,
}: {
  field: OperationField;
  value: string;
  change(value: string): void;
}) {
  const { store, generation } = useWorkspace();
  const [loaded, setOptions] = useState<{
    owner: ScopedWorkspaceStore;
    reference: string;
    options: { id: string; title: string }[];
  } | null>(null);
  const options =
    store && loaded?.owner === store && loaded.reference === field.reference
      ? loaded.options
      : [];
  useEffect(() => {
    let active = true;
    if (!store || !field.reference) return;
    const reference = field.reference;
    void store
      .list(reference, { limit: 200 })
      .then((rows) => {
        if (active)
          setOptions({
            owner: store,
            reference,
            options: rows.map((row) => ({
              id: row.id,
              title: recordTitle(row.data),
            })),
          });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [store, generation, field.reference]);
  return (
    <View style={s.field}>
      <Text style={s.label}>
        {field.label}
        {field.required ? ' *' : ''}
      </Text>
      <View style={ui.row}>
        {!field.required && (
          <Button title="None" secondary={!!value} onPress={() => change('')} />
        )}
        {options.map((option) => (
          <Button
            key={option.id}
            title={option.title}
            secondary={value !== option.id}
            onPress={() => change(option.id)}
          />
        ))}
      </View>
      {!options.length && (
        <Text style={ui.muted}>
          No authorized {field.reference?.replaceAll('_', ' ')} records are
          available on this device.
        </Text>
      )}
    </View>
  );
}
export function NativeFields({
  fields,
  values,
  onChange,
  issues = {},
  readOnlyKeys = [],
}: {
  fields: readonly OperationField[];
  values: WorkspaceData;
  onChange(patch: WorkspaceData): void;
  issues?: Readonly<Record<string, string>>;
  readOnlyKeys?: readonly string[];
}) {
  return (
    <View style={s.fields}>
      {fields
        .filter((field) => !readOnlyKeys.includes(field.key))
        .map((field) => {
          const value = values[field.key];
          const change = (next: JsonValue) => onChange({ [field.key]: next });
          if (field.children) {
            const rows = Array.isArray(value)
              ? value.filter(
                  (row): row is WorkspaceData =>
                    !!row && typeof row === 'object' && !Array.isArray(row),
                )
              : [];
            return (
              <Card key={field.key} title={field.label}>
                {rows.map((row, index) => (
                  <View key={index} style={s.repeated}>
                    <NativeFields
                      fields={field.children!}
                      values={row}
                      onChange={(patch) =>
                        change(
                          rows.map((existing, i) =>
                            i === index ? { ...existing, ...patch } : existing,
                          ),
                        )
                      }
                    />
                    <Button
                      title={`Remove ${field.label.toLowerCase()} row ${index + 1}`}
                      secondary
                      onPress={() => change(rows.filter((_, i) => i !== index))}
                    />
                  </View>
                ))}
                <Button
                  title={`Add ${field.label.toLowerCase()} row`}
                  secondary
                  onPress={() =>
                    change([
                      ...rows,
                      Object.fromEntries(
                        field.children!.map((child) => [
                          child.key,
                          child.children
                            ? []
                            : child.type === 'boolean'
                              ? false
                              : '',
                        ]),
                      ),
                    ])
                  }
                />
              </Card>
            );
          }
          if (field.type === 'boolean')
            return (
              <View key={field.key} style={s.toggle}>
                <Text style={s.label}>{field.label}</Text>
                <Switch
                  accessibilityLabel={field.label}
                  value={value === true}
                  onValueChange={change}
                  trackColor={{ true: colors.primary }}
                />
              </View>
            );
          if (field.reference)
            return (
              <ReferenceField
                key={field.key}
                field={field}
                value={typeof value === 'string' ? value : ''}
                change={change}
              />
            );
          if (field.options)
            return (
              <View style={s.field} key={field.key}>
                <Text style={s.label}>
                  {field.label}
                  {field.required ? ' *' : ''}
                </Text>
                <View style={ui.row}>
                  {field.options.map((option) => (
                    <Pressable
                      key={option}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: value === option }}
                      onPress={() => change(option)}
                      style={[s.option, value === option && s.selected]}
                    >
                      <Text style={value === option ? s.selectedText : ui.body}>
                        {option.replaceAll('_', ' ')}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                {issues[field.key] && (
                  <Text style={s.error}>{issues[field.key]}</Text>
                )}
              </View>
            );
          return (
            <Field
              key={field.key}
              label={`${field.label}${field.required ? ' *' : ''}`}
              value={
                typeof value === 'string' || typeof value === 'number'
                  ? String(value)
                  : ''
              }
              onChange={change}
              multiline={field.type === 'textarea'}
              numeric={field.type === 'decimal' || field.type === 'integer'}
              placeholder={field.type === 'date' ? 'YYYY-MM-DD' : undefined}
              error={issues[field.key]}
            />
          );
        })}
    </View>
  );
}
const s = StyleSheet.create({
  fields: { gap: 16 },
  field: { gap: 9 },
  label: { color: colors.foreground, fontSize: 13, fontWeight: '600' },
  toggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  option: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 13,
    paddingVertical: 10,
    minHeight: 44,
  },
  selected: { borderColor: colors.primary, backgroundColor: '#fff0e7' },
  selectedText: { color: '#bb3c04', fontSize: 14, fontWeight: '600' },
  repeated: {
    borderBottomWidth: 1,
    borderColor: colors.border,
    paddingBottom: 16,
    gap: 14,
  },
  error: { color: colors.danger, fontSize: 12 },
});
