import { DraftRecovery } from '../ui/DraftRecovery';
import * as Crypto from 'expo-crypto';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDraft } from '../data/use-draft';
import { rccDraftId } from '../data/estimate-drafts';
import type { WorkspaceData } from '../data/workspace-types';
import { calculationError, serializableData } from '../domain/calculators';
import {
  calculateRcc,
  columnFields,
  CONCRETE_GRADES,
  footingFields,
  FOOTING_TYPES,
  rccDefaults,
  rccDocument,
  rccModes,
  rccObject,
  readRccResult,
  steelFields,
  steelRowFields,
  STEEL_GRADES,
  type RccField,
  type RccMode,
} from '../domain/rcc-calculators';
import type { DocumentSection } from '../platform/device-types';
import { DocumentActions } from '../ui/DocumentActions';
import {
  Badge,
  Button,
  Card,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';
import { colors } from '../ui/tokens';

function Inputs({
  fields,
  data,
  update,
}: {
  fields: readonly RccField[];
  data: WorkspaceData;
  update(patch: WorkspaceData): void;
}) {
  return (
    <View style={ui.row}>
      {fields.map((field) => (
        <Field
          key={field.key}
          label={field.label}
          numeric={field.numeric}
          placeholder={field.placeholder}
          value={String(data[field.key] ?? '')}
          onChange={(value) => update({ [field.key]: value })}
        />
      ))}
    </View>
  );
}

function ResultTable({ section }: { section: DocumentSection }) {
  const [requestedPage, setPage] = useState(0);
  const page = Math.min(
    requestedPage,
    Math.max(0, Math.ceil(section.rows.length / 25) - 1),
  );
  return (
    <Card title={section.heading}>
      <ScrollView horizontal accessibilityLabel={section.heading + ' table'}>
        <View>
          <View style={styles.tableRow}>
            {section.columns.map((column, index) => (
              <Text key={index} style={[styles.cell, styles.headingCell]}>
                {column}
              </Text>
            ))}
          </View>
          {section.rows.slice(page * 25, (page + 1) * 25).map((row, index) => (
            <View key={index} style={styles.tableRow}>
              {row.map((cell, column) => (
                <Text key={column} style={[styles.cell, ui.body]}>
                  {typeof cell === 'number'
                    ? cell.toLocaleString('en-IN', { maximumFractionDigits: 3 })
                    : cell}
                </Text>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
      {section.rows.length > 25 && (
        <View style={ui.row}>
          <Button
            title="Previous rows"
            secondary
            disabled={!page}
            onPress={() => setPage(page - 1)}
          />
          <Text style={ui.muted}>
            Page {page + 1} of {Math.ceil(section.rows.length / 25)}
          </Text>
          <Button
            title="Next rows"
            secondary
            disabled={(page + 1) * 25 >= section.rows.length}
            onPress={() => setPage(page + 1)}
          />
        </View>
      )}
    </Card>
  );
}

export default function RccCalculator() {
  const draft = useDraft('boq', rccDraftId, rccDefaults);
  const { data, update, ready, status } = draft;
  const [error, setError] = useState('');
  const mode: RccMode = rccModes.some((item) => item.id === data.mode)
    ? (data.mode as RccMode)
    : 'footing';
  const input = rccObject(data[mode]);
  const result = useMemo(
    () => readRccResult(data.result, mode),
    [data.result, mode],
  );
  const rows = Array.isArray(input.rows) ? input.rows.map(rccObject) : [];
  function edit(patch: WorkspaceData) {
    setError('');
    update({ [mode]: { ...input, ...patch }, result: null });
  }
  function editSteelRow(index: number, patch: WorkspaceData) {
    edit({
      rows: rows.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    });
  }
  function calculate() {
    setError('');
    try {
      update(serializableData({ result: calculateRcc(data) }));
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  return (
    <Screen
      title="RCC and bar bending"
      subtitle="Measured quantities and the existing Business OS structural formulas. Enter values from the drawing; all dimensions show their units."
      actions={
        <Button
          title="Calculate from drawing"
          disabled={!ready}
          onPress={calculate}
          testID="rcc-calculate"
        />
      }
    >
      <Badge tone={status === 'error' ? 'danger' : 'warning'}>
        {status === 'saved' ? 'Draft saved on this device' : status}
      </Badge>
      <DraftRecovery draft={draft} />
      <Card title="Calculation">
        <Field
          label="Calculation title"
          value={String(data.title ?? '')}
          onChange={(title) => update({ title })}
        />
        <View style={ui.row}>
          {rccModes.map((item) => (
            <Button
              key={item.id}
              title={item.title}
              secondary={mode !== item.id}
              disabled={!ready}
              onPress={() => {
                setError('');
                update({ mode: item.id, result: null });
              }}
            />
          ))}
        </View>
        <Text style={ui.muted}>
          {rccModes.find((item) => item.id === mode)!.detail}
        </Text>
      </Card>

      {mode === 'footing' && (
        <Card title="Footing drawing measurements">
          <Text style={ui.body}>Foundation type</Text>
          <View style={ui.row}>
            {FOOTING_TYPES.map((type) => (
              <Button
                key={type}
                title={
                  type === 'pile_cap'
                    ? 'Pile cap'
                    : type[0]!.toUpperCase() + type.slice(1)
                }
                secondary={input.type !== type}
                onPress={() => edit({ type })}
              />
            ))}
          </View>
          <Text style={ui.body}>Geometry</Text>
          <View style={ui.row}>
            {['flat', 'stepped', 'sloped'].map((geometry) => (
              <Button
                key={geometry}
                title={geometry[0]!.toUpperCase() + geometry.slice(1)}
                secondary={input.geometry !== geometry}
                onPress={() => edit({ geometry })}
              />
            ))}
          </View>
          <Text style={ui.body}>Mesh layers from drawing</Text>
          <View style={ui.row}>
            {[
              { key: 'none', label: 'No mesh entered' },
              { key: 'single', label: 'Bottom mesh' },
              { key: 'double', label: 'Bottom and top mesh' },
            ].map((mesh) => (
              <Button
                key={mesh.key}
                title={mesh.label}
                secondary={input.mesh !== mesh.key}
                onPress={() => edit({ mesh: mesh.key })}
              />
            ))}
          </View>
          <View style={ui.row}>
            <Button
              title="No pedestal"
              secondary={input.pedestal === true}
              onPress={() => edit({ pedestal: false })}
            />
            <Button
              title="Include measured pedestals"
              secondary={input.pedestal !== true}
              onPress={() => edit({ pedestal: true })}
            />
          </View>
          <Inputs fields={footingFields(input)} data={input} update={edit} />
          <Text style={ui.muted}>
            A mesh entry applies the entered diameter and spacing in both
            perpendicular directions for that layer. Different directional
            schedules need separate detailed BOQ entries. Extra cut length per
            end must be explicit; enter 0 for straight bars.
          </Text>
        </Card>
      )}

      {mode === 'column' && (
        <Card title="Column formula inputs">
          <Inputs fields={columnFields} data={input} update={edit} />
          <Text style={ui.body}>Concrete grade specified on drawing</Text>
          <View style={ui.row}>
            {CONCRETE_GRADES.map((grade) => (
              <Button
                key={grade}
                title={'M' + grade}
                secondary={String(input.concreteGrade) !== String(grade)}
                onPress={() => edit({ concreteGrade: String(grade) })}
              />
            ))}
          </View>
          <Text style={ui.body}>Specified steel grade</Text>
          <View style={ui.row}>
            {STEEL_GRADES.map((grade) => (
              <Button
                key={grade}
                title={grade}
                secondary={input.steelGrade !== grade}
                onPress={() => edit({ steelGrade: grade })}
              />
            ))}
          </View>
          <Text style={ui.body}>Drawing lap condition factor</Text>
          <View style={ui.row}>
            {['1', '1.4', '2'].map((factor) => (
              <Button
                key={factor}
                title={factor}
                secondary={input.lapConditionFactor !== factor}
                onPress={() => edit({ lapConditionFactor: factor })}
              />
            ))}
          </View>
          <Notice>
            Enter the drawing condition factor. The shared formula also applies
            its minimum-cover condition. Ring and cross-tie geometry remains
            preliminary unless the drawing overrides are entered.
          </Notice>
        </Card>
      )}

      {mode === 'steel' && (
        <>
          <Card title="Supplier stock and cutting allowance">
            <Inputs fields={steelFields} data={input} update={edit} />
            <Text style={ui.muted}>
              Use physical drawing cut lengths including their bends, hooks and
              anchorage. A continuous run is split only when you explicitly
              choose that type and enter its approved overlap. Offcut reuse
              preserves these cuts.
            </Text>
          </Card>
          {rows.map((row, index) => (
            <Card
              key={String(row.id ?? index)}
              title={`Drawing cut ${index + 1}`}
            >
              <Inputs
                fields={steelRowFields}
                data={row}
                update={(patch) => editSteelRow(index, patch)}
              />
              <View style={ui.row}>
                <Button
                  title="Single drawing cut"
                  secondary={row.kind !== 'piece'}
                  onPress={() => editSteelRow(index, { kind: 'piece' })}
                />
                <Button
                  title="Run with approved overlap"
                  secondary={row.kind !== 'run'}
                  onPress={() => editSteelRow(index, { kind: 'run' })}
                />
              </View>
              {row.kind === 'run' && (
                <Field
                  label={`Drawing overlap per join (mm) · ${index + 1}`}
                  numeric
                  value={String(row.lapMm ?? '')}
                  onChange={(lapMm) => editSteelRow(index, { lapMm })}
                />
              )}
              <Button
                title={`Remove drawing cut ${index + 1}`}
                secondary
                onPress={() =>
                  edit({
                    rows: rows.filter((_row, position) => position !== index),
                  })
                }
              />
            </Card>
          ))}
          <Button
            title="Add drawing cut"
            secondary
            disabled={!ready || rows.length >= 100}
            onPress={() =>
              edit({
                rows: [
                  ...rows,
                  {
                    id: Crypto.randomUUID(),
                    label: 'Cut ' + (rows.length + 1),
                    kind: 'piece',
                  },
                ],
              })
            }
          />
        </>
      )}

      {!!error && <Notice error>{error}</Notice>}
      {status === 'error' && (
        <Notice error>
          The draft could not be saved. Keep the application open and resolve
          local storage before leaving this calculation.
        </Notice>
      )}
      {result && (
        <>
          <Card title={'Calculated quantities · ' + result.label}>
            {result.metrics.map((metric) => (
              <View key={metric.key} style={ui.row}>
                <Text style={[ui.body, { flex: 1, minWidth: 180 }]}>
                  {metric.label}
                </Text>
                <Text testID={'rcc-result-' + metric.key} style={styles.metric}>
                  {metric.value.toLocaleString('en-IN', {
                    maximumFractionDigits: 3,
                  })}{' '}
                  {metric.unit}
                </Text>
              </View>
            ))}
            <DocumentActions
              document={rccDocument(result, String(data.title ?? ''))}
              disabled={!ready || status === 'error'}
            />
          </Card>
          {result.warnings.map((warning, index) => (
            <Notice key={index}>{warning}</Notice>
          ))}
          {result.sections.map((section) => (
            <ResultTable key={section.heading} section={section} />
          ))}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  cell: { width: 180, paddingVertical: 10, paddingHorizontal: 10 },
  headingCell: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.foreground,
    backgroundColor: '#fff4eb',
  },
  metric: { fontSize: 17, fontWeight: '700', color: colors.foreground },
});
