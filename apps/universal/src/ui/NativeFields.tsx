import type { OperationField } from '@business-os/core/operations-command';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { matchesReference } from '../data/operation-source';
import { rowIssues } from '../data/operation-issues';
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
  issue,
}: {
  field: OperationField;
  issue?: string;
  value: string;
  change(value: string): void;
}) {
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const [query, setQuery] = useState<{
    owner: ScopedWorkspaceStore | null;
    reference: string | undefined;
    search: string;
    offset: number;
  } | null>(null);
  const currentQuery =
    !switching &&
    query?.owner === store &&
    query?.reference === field.reference;
  const search = currentQuery ? query.search : '';
  const offset = currentQuery ? query.offset : 0;
  const [retry, setRetry] = useState(0);
  const [loaded, setOptions] = useState<{
    owner: ScopedWorkspaceStore;
    reference: string;
    generation: number;
    search: string;
    offset: number;
    error: boolean;
    hasMore: boolean;
    options: { id: string; title: string }[];
  } | null>(null);
  const visible =
    !!store &&
    loaded?.owner === store &&
    (store.mode === 'fixture' || loaded.generation === generation) &&
    loaded.reference === field.reference &&
    loaded.search === search &&
    loaded.offset === offset &&
    isCurrentScope(store);
  const options = visible ? loaded.options : [];
  useEffect(() => {
    let active = true;
    if (!store || switching || !field.reference) return;
    const reference = field.reference;
    void store
      .list(reference, { search, offset, limit: 26 })
      .then((rows) => {
        if (active && isCurrentScope(store, undefined, generation))
          setOptions({
            owner: store,
            reference,
            generation,
            search,
            offset,
            error: false,
            hasMore: rows.length > 25,
            options: rows
              .slice(0, 25)
              .filter((row) => matchesReference(row, reference, row.id))
              .map((row) => ({
                id: row.id,
                title: recordTitle(row.data, 'Unnamed record', reference),
              })),
          });
      })
      .catch(() => {
        if (active && isCurrentScope(store, undefined, generation))
          setOptions({
            owner: store,
            reference,
            generation,
            search,
            offset,
            error: true,
            hasMore: false,
            options: [],
          });
      });
    return () => {
      active = false;
    };
  }, [
    store,
    generation,
    switching,
    field.reference,
    search,
    offset,
    retry,
    isCurrentScope,
  ]);
  const move = (nextSearch: string, nextOffset: number) =>
    setQuery({
      owner: store,
      reference: field.reference,
      search: nextSearch,
      offset: nextOffset,
    });
  const choose = (id: string) => {
    if (store && isCurrentScope(store, undefined, generation)) change(id);
  };
  return (
    <View style={s.field} testID={`reference-${field.key}`}>
      <Text style={s.label}>
        {field.label}
        {field.required ? ' *' : ''}
      </Text>
      <Field
        label={`Search ${field.label.toLowerCase()} records`}
        value={search}
        onChange={(next) => move(next.slice(0, 500), 0)}
        placeholder="Search records on this device"
        error={issue}
      />
      <View style={ui.row}>
        {!field.required && (
          <Button
            title="None"
            secondary={!!value}
            disabled={!store || !isCurrentScope(store)}
            onPress={() => choose('')}
          />
        )}
        {options.map((option) => (
          <Button
            key={option.id}
            title={option.title}
            secondary={value !== option.id}
            onPress={() => choose(option.id)}
          />
        ))}
      </View>
      {!visible && <Text style={ui.muted}>Opening local choices…</Text>}
      {visible && loaded.error && (
        <View style={s.field}>
          <Text style={s.error}>
            Local choices could not be read. The saved selection is unchanged.
          </Text>
          <Button
            title={`Retry ${field.label.toLowerCase()} choices`}
            secondary
            onPress={() => setRetry((attempt) => attempt + 1)}
          />
        </View>
      )}
      {visible && !loaded.error && !options.length && (
        <Text style={ui.muted}>
          {search ? 'No matching authorized' : 'No authorized'}{' '}
          {field.reference?.replaceAll('_', ' ')} records are available on this
          device.
        </Text>
      )}
      {value && visible && !options.some((option) => option.id === value) && (
        <Text style={ui.muted}>
          The current selection is retained. Search to choose a different
          record.
        </Text>
      )}
      {(offset > 0 || (visible && loaded.hasMore)) && (
        <View style={ui.row}>
          <Button
            title={`Previous ${field.label.toLowerCase()} choices`}
            secondary
            disabled={!offset || !visible || loaded.error}
            onPress={() => move(search, Math.max(0, offset - 25))}
          />
          <Text style={ui.muted}>Page {Math.floor(offset / 25) + 1}</Text>
          <Button
            title={`Next ${field.label.toLowerCase()} choices`}
            secondary
            disabled={!visible || !loaded.hasMore || loaded.error}
            onPress={() => move(search, offset + 25)}
          />
        </View>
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
  verbatimKeys = [],
}: {
  fields: readonly OperationField[];
  values: WorkspaceData;
  onChange(patch: WorkspaceData): void;
  issues?: Readonly<Record<string, string>>;
  readOnlyKeys?: readonly string[];
  verbatimKeys?: readonly string[];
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
                {issues[field.key] && (
                  <Text style={s.error}>{issues[field.key]}</Text>
                )}
                {rows.map((row, index) => (
                  <View key={index} style={s.repeated}>
                    <NativeFields
                      fields={field.children!}
                      values={row}
                      issues={rowIssues(issues, field.key, index)}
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
                issue={issues[field.key]}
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
                      aria-checked={value === option}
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
          const verbatim = verbatimKeys.includes(field.key);
          return (
            <Field
              key={field.key}
              testID={verbatim ? `draft-field:${field.key}` : undefined}
              label={`${field.label}${field.required ? ' *' : ''}`}
              value={
                typeof value === 'string' || typeof value === 'number'
                  ? String(value)
                  : ''
              }
              onChange={change}
              multiline={field.type === 'textarea'}
              numeric={field.type === 'decimal' || field.type === 'integer'}
              autoCapitalize={verbatim ? 'none' : undefined}
              autoCorrect={verbatim ? false : undefined}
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
