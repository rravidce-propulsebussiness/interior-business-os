import { boqSections, readableBoq } from '../data/boq-report';
import { boqAllowanceRows, reviewBoqAllowances } from '../data/boq-allowances';
import {
  doorOpeningFields,
  measuredFinishFields,
} from '../data/boq-floor-counts';
import { sourceQuotationId } from '../data/estimate-drafts';
import {
  appendFloor,
  boqSlab,
  matchesFloorPreview,
  maxFloors,
  quotationFloors,
  removeFloor,
} from '../data/floor-rows';
import { DraftRecovery } from '../ui/DraftRecovery';
import * as Crypto from 'expo-crypto';
import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { useWorkspace } from '../data/WorkspaceProvider';
import { useDraft } from '../data/use-draft';
import {
  FLOOR_COUNT_FIELDS,
  FLOOR_COUNT_GROUPS,
} from '@business-os/core/construction-boq';
import {
  calculationError,
  constructionBoq,
  constructionQuote,
  serializableData,
} from '../domain/calculators';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
} from '../data/workspace-types';
import { DocumentActions } from '../ui/DocumentActions';
import { BoqAllowances } from './BoqAllowances';
import { BoqKitchenEditor } from './BoqKitchenEditor';
import { BoqWallEditor } from './BoqWallEditor';
import { useScopedTask } from './useScopedTask';
import {
  Badge,
  Button,
  Card,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';

const defaults: WorkspaceData = {
  rows: [{ ...appendFloor([])[0], name: 'Ground floor' }],
};
function QuotationImport({
  quotationId,
  apply,
}: {
  quotationId: string;
  apply(
    rows: WorkspaceData[],
    title: string,
    slab: string,
    revision: number,
  ): void;
}) {
  const { store, isCurrentScope } = useWorkspace();
  const [preview, setPreview] = useState<{
    owner: ScopedWorkspaceStore;
    quotationId: string;
    rows: WorkspaceData[];
    slab: string;
    revision: number;
    title: string;
  } | null>(null);
  const task = useScopedTask('boq-import:' + quotationId);
  if (
    !store ||
    !isCurrentScope(store) ||
    !store.can('draft:read', 'quotations') ||
    !store.can('draft:write', 'boq')
  )
    return null;
  const owner = store;
  const permitted = () =>
    isCurrentScope(owner) &&
    owner.can('draft:read', 'quotations') &&
    owner.can('draft:write', 'boq');

  async function readQuote() {
    const attempt = task.begin();
    if (!attempt) return;
    let message = '';
    try {
      if (attempt.store !== owner || !permitted()) return;
      const quote = await owner.getDraft('quotations', quotationId);
      attempt.assertCurrent();
      if (!permitted()) return;
      if (!quote || quote.data.mode !== 'construction') {
        message = 'Save a construction quotation on this device first.';
        return;
      }
      const rows = quotationFloors(quote.data);
      let slab: string;
      try {
        slab = boqSlab(quote.data.slabThicknessIn);
      } catch {
        message = 'BOQ import supports slab thicknesses from 3 to 10 inches.';
        return;
      }
      constructionQuote({ rows, slabThicknessIn: slab });
      setPreview({
        owner,
        quotationId,
        rows,
        slab,
        revision: quote.revision,
        title: String(quote.data.title || 'Local quotation'),
      });
    } catch {
      message = 'Check the saved construction quotation and its dimensions.';
    } finally {
      attempt.finish(message);
    }
  }

  async function confirm() {
    if (
      !preview ||
      preview.owner !== owner ||
      preview.quotationId !== quotationId ||
      !permitted()
    )
      return;
    const attempt = task.begin();
    if (!attempt) return;
    let message = '';
    try {
      if (attempt.store !== owner) return;
      const latest = await owner.getDraft('quotations', quotationId);
      attempt.assertCurrent();
      if (!permitted()) return;
      if (!matchesFloorPreview(latest, preview)) {
        message = 'The saved quotation changed. Preview its floors again.';
        return;
      }
      apply(preview.rows, preview.title, preview.slab, preview.revision);
    } catch {
      message = 'Could not verify the quotation. Preview its floors again.';
    } finally {
      if (attempt.isCurrent()) setPreview(null);
      attempt.finish(message);
    }
  }
  if (preview?.owner === owner && preview.quotationId === quotationId)
    return (
      <Card title={`${preview.title} · revision ${preview.revision}`}>
        <Text style={ui.body}>Slab thickness · {preview.slab} in</Text>
        {preview.rows.map((row, index) => (
          <Text key={index} style={ui.body}>
            {String(row.name)} · {String(row.lengthFeet)} ×{' '}
            {String(row.widthFeet)} ft · Height {String(row.heightFeet)} ft · ₹
            {String(row.ratePerSqft)}/sqft
          </Text>
        ))}
        <Notice>
          This replaces the BOQ floors and slab thickness and clears quantities.
          Later changes to the quotation will not change this copy.
        </Notice>
        <View style={ui.row}>
          <Button
            title="Replace BOQ floors"
            busy={task.busy}
            disabled={!task.available}
            onPress={() => void confirm()}
          />
          <Button
            title="Cancel"
            secondary
            disabled={task.busy}
            onPress={() => setPreview(null)}
          />
        </View>
      </Card>
    );
  return (
    <View>
      <Button
        title="Preview saved quotation floors"
        secondary
        busy={task.busy}
        disabled={!task.available}
        onPress={() => void readQuote()}
      />
      {task.message && <Notice error>{task.message}</Notice>}
    </View>
  );
}

export function BoqEditor({ id }: { id: string }) {
  const quotationId = sourceQuotationId(id);
  const initial = id === 'working-boq' ? defaults : { rows: [] };
  const draft = useDraft('boq', id, initial);
  const { data, update, ready, status } = draft;
  const [error, setError] = useState('');
  const [measurementFloor, setMeasurementFloor] = useState<number | null>(null);
  const [doorSizesOpen, setDoorSizesOpen] = useState(false);
  const readyMix = data.readyMixConcrete !== 0;
  const plasterFields = [
    ['internalPlasterCoats', 'Internal plaster second coat'],
    ['externalPlasterCoats', 'External plaster second coat'],
  ] as const;
  const rows = (Array.isArray(data.rows) ? data.rows : []) as WorkspaceData[];
  const measurements =
    measurementFloor === null ? undefined : rows[measurementFloor];
  const countFields =
    measurements?.kitchenSchedule == null
      ? FLOOR_COUNT_FIELDS
      : FLOOR_COUNT_FIELDS.filter(([key]) => key !== 'kitchens');
  const result = readableBoq(data.result);
  const allowances = reviewBoqAllowances(data.allowances);
  function changeFloors(
    next: WorkspaceData[],
    title?: string,
    slab?: string,
    revision?: number,
  ) {
    setError('');
    if (next.length !== rows.length || revision !== undefined)
      setMeasurementFloor(null);
    update({
      rows: next,
      result: null,
      ...(title ? { title } : {}),
      ...(slab ? { slabThicknessIn: slab } : {}),
      ...(revision
        ? { quotationRevision: revision, terraceWaterproofingSqft: '' }
        : {}),
    });
  }
  function generate() {
    setError('');
    try {
      // The canonical engine uses UUIDs for generated lines; Expo supplies secure native UUIDs.
      if (!globalThis.crypto?.randomUUID) {
        const existing = globalThis.crypto ?? {};
        Object.defineProperty(existing, 'randomUUID', {
          value: Crypto.randomUUID,
          configurable: true,
        });
        if (!globalThis.crypto)
          Object.defineProperty(globalThis, 'crypto', {
            value: existing,
            configurable: true,
          });
      }
      update(serializableData({ result: constructionBoq(data) }));
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  function editFloor(
    index: number,
    field: string,
    value: WorkspaceData[string],
  ) {
    changeFloors(
      rows.map((row, current) =>
        current === index ? { ...row, [field]: value } : row,
      ),
    );
  }
  return (
    <Screen
      title="Construction BOQ"
      headingTestID="workspace-heading:/boq"
      subtitle="Generate quantities locally using the existing construction engine."
      actions={
        <>
          <Button
            title="Add floor"
            testID="boq-add-floor"
            secondary
            disabled={!ready || rows.length >= maxFloors}
            onPress={() => changeFloors(appendFloor(rows))}
          />
          <Button
            title="Generate quantities"
            testID="boq-generate-quantities"
            onPress={generate}
            disabled={!ready || !rows.length}
          />
        </>
      }
    >
      <Badge tone="warning">
        {status === 'saved' ? 'Local draft' : status}
      </Badge>
      <DraftRecovery draft={draft} />
      <Card title="RCC concrete supply">
        <View style={ui.row}>
          <Text style={ui.body}>
            {readyMix ? 'Ready-mix concrete' : 'Site-mixed concrete'}
          </Text>
          <Switch
            accessibilityLabel="Use ready-mix concrete"
            disabled={!ready}
            value={readyMix}
            onValueChange={(enabled) => {
              setError('');
              update({ readyMixConcrete: enabled ? 1 : 0, result: null });
            }}
          />
        </View>
      </Card>
      <Card title="Plaster coats">
        <Text style={ui.muted}>
          Applies to all floors. Material takeoff follows the wall areas.
        </Text>
        {plasterFields.map(([key, label]) => (
          <View key={key} style={ui.row}>
            <Text style={{ ...ui.body, flex: 1 }}>{label}</Text>
            <Switch
              accessibilityLabel={label}
              disabled={!ready}
              value={data[key] === 2}
              onValueChange={(enabled) => {
                setError('');
                update({ [key]: enabled ? 2 : 1, result: null });
              }}
            />
          </View>
        ))}
      </Card>
      <Card title="Roof and terrace">
        <Field
          label="Terrace waterproofing area (sqft)"
          numeric
          value={String(data.terraceWaterproofingSqft ?? '')}
          onChange={(terraceWaterproofingSqft) => {
            setError('');
            update({ terraceWaterproofingSqft, result: null });
          }}
        />
        <Text style={ui.muted}>
          Enter the total measured terrace and roof area. Leave blank for the
          estimate or enter zero to omit waterproofing.
        </Text>
      </Card>
      {ready && status === 'saved' && !draft.hasUnsavedInput && (
        <QuotationImport quotationId={quotationId} apply={changeFloors} />
      )}
      {typeof data.title === 'string' && (
        <Text style={ui.body}>{data.title}</Text>
      )}
      {typeof data.quotationRevision === 'number' && (
        <Text style={ui.muted}>
          Last imported from quotation revision {data.quotationRevision}
        </Text>
      )}
      <Card title="Floor dimensions">
        <Field
          label="Slab thickness (in)"
          numeric
          value={String(data.slabThicknessIn ?? '5')}
          onChange={(slabThicknessIn) => {
            setError('');
            update({ slabThicknessIn, result: null });
          }}
        />
        {rows.map((row, index) => (
          <View key={index} style={ui.row}>
            {[
              { key: 'name', label: 'Floor name' },
              { key: 'lengthFeet', label: 'Length (ft)' },
              { key: 'widthFeet', label: 'Width (ft)' },
              { key: 'heightFeet', label: 'Floor-to-floor height (ft)' },
              { key: 'ratePerSqft', label: 'Quoted rate / sqft' },
            ].map((field) => (
              <Field
                key={field.key}
                label={`${field.label} · ${index + 1}`}
                numeric={field.key !== 'name'}
                value={String(row[field.key] ?? '')}
                onChange={(value) => editFloor(index, field.key, value)}
              />
            ))}
            <Button
              title={`Copy floor ${index + 1}`}
              secondary
              disabled={!ready || rows.length >= maxFloors}
              onPress={() => changeFloors(appendFloor(rows, index))}
            />
            <Button
              title={`Edit measurements for floor ${index + 1}`}
              secondary
              disabled={!ready}
              onPress={() =>
                setMeasurementFloor(measurementFloor === index ? null : index)
              }
            />
            {rows.length > 1 && (
              <Button
                title={`Remove floor ${index + 1}`}
                secondary
                disabled={!ready}
                onPress={() => changeFloors(removeFloor(rows, index))}
              />
            )}
          </View>
        ))}
      </Card>
      {measurementFloor !== null && measurements && (
        <Card title={String(measurements.name || 'Floor measurements')}>
          <Text style={ui.muted}>
            Leave a field blank to use the estimate. Enter zero if none are
            needed.
          </Text>
          <Field
            label="Window sizes from the drawing"
            value={String(measurements.windowSchedule ?? '')}
            placeholder="2 × 4 × 5, 1 × 3 × 4"
            multiline
            onChange={(value) =>
              editFloor(measurementFloor, 'windowSchedule', value)
            }
          />
          <Text style={ui.muted}>
            Enter quantity, width and height in feet for each size. These
            measurements also calculate the window sunshades.
          </Text>
          <Button
            title={
              doorSizesOpen
                ? 'Hide door and vent sizes'
                : 'Edit door and vent sizes'
            }
            secondary
            onPress={() => setDoorSizesOpen(!doorSizesOpen)}
          />
          {doorSizesOpen && (
            <View style={ui.row}>
              {doorOpeningFields.map(([key, label]) => (
                <Field
                  key={key}
                  label={label + ' sizes from the drawing'}
                  value={String(measurements[key + 'Schedule'] ?? '')}
                  placeholder="2 × 3 × 7"
                  multiline
                  onChange={(value) =>
                    editFloor(measurementFloor, key + 'Schedule', value)
                  }
                />
              ))}
            </View>
          )}
          {FLOOR_COUNT_GROUPS.map((group) => (
            <View key={group} style={{ gap: 12 }}>
              <Text style={ui.section}>{group}</Text>
              <View style={ui.row}>
                {countFields
                  .filter((field) => field[2] === group)
                  .map(([key, label]) => (
                    <Field
                      key={key}
                      label={label}
                      keyboardType="number-pad"
                      value={String(measurements['count_' + key] ?? '')}
                      onChange={(value) =>
                        editFloor(measurementFloor, 'count_' + key, value)
                      }
                    />
                  ))}
              </View>
            </View>
          ))}
          <Field
            label="Bathroom sizes from the drawing"
            value={String(measurements.bathroomSchedule ?? '')}
            placeholder="6 × 5, 7 × 4"
            multiline
            onChange={(value) =>
              editFloor(measurementFloor, 'bathroomSchedule', value)
            }
          />
          <Text style={ui.muted}>
            Enter length and width in feet for each bathroom, separated by a
            comma. Leave the sizes blank and enter zero bathrooms to omit them.
          </Text>
          <Card title="Room flooring">
            {measurements.roomFlooringExcluded !== true && (
              <>
                <Field
                  label="Room flooring measurements"
                  value={String(measurements.roomFlooringSchedule ?? '')}
                  placeholder="Living room = 12 × 10"
                  multiline
                  onChange={(value) =>
                    editFloor(measurementFloor, 'roomFlooringSchedule', value)
                  }
                />
                <Text style={ui.muted}>
                  Enter one room per line with its length and width in feet.
                  Leave blank to estimate room tiles from the floor area.
                </Text>
              </>
            )}
            <Button
              title={
                measurements.roomFlooringExcluded === true
                  ? 'Include room flooring'
                  : 'Exclude room flooring'
              }
              secondary
              onPress={() =>
                editFloor(
                  measurementFloor,
                  'roomFlooringExcluded',
                  measurements.roomFlooringExcluded !== true,
                )
              }
            />
          </Card>
          <Card title="Other finish measurements">
            <View style={ui.row}>
              {measuredFinishFields.map(([key, label]) => (
                <Field
                  key={key}
                  label={label}
                  numeric
                  value={String(measurements[key] ?? '')}
                  onChange={(value) => editFloor(measurementFloor, key, value)}
                />
              ))}
            </View>
            <Text style={ui.muted}>
              Leave an area blank to use the estimate. Enter zero to exclude
              that area. Railing requires a measured length.
            </Text>
          </Card>
          <BoqKitchenEditor
            value={measurements.kitchenSchedule}
            change={(kitchens) =>
              editFloor(measurementFloor, 'kitchenSchedule', kitchens)
            }
          />
          <BoqWallEditor
            value={measurements.wallSchedule}
            change={(walls) =>
              editFloor(measurementFloor, 'wallSchedule', walls)
            }
          />
        </Card>
      )}
      {error && <Notice error>{error}</Notice>}
      <Notice>
        Structural allowances are preliminary estimates. A structural engineer’s
        approved design and bar-bending schedule remain necessary for execution.
      </Notice>
      {ready && (
        <BoqAllowances
          rows={boqAllowanceRows(data.allowances)}
          change={(draftRows) => update({ allowances: draftRows })}
          total={allowances.total}
          issue={allowances.issue}
        />
      )}
      {data.result != null && !result && (
        <Notice error>
          Saved quantities are incomplete. Check the floor inputs and generate
          quantities again.
        </Notice>
      )}
      {result && (
        <>
          <Card title={`${result.lines.length} calculated work items`}>
            <Text style={ui.muted}>
              Generated from {result.floors.length} floor(s). Quantities and
              units follow the shared Business OS calculation engine.
            </Text>
            {result.floors.map((floor, index) => (
              <Text key={index} style={ui.body}>
                {floor.name} · {floor.areaSqft} sqft · {floor.heightFeet} ft
                {floor.heightAssumed ? ' (assumed)' : ''}
              </Text>
            ))}
            {!!result.steel.length && (
              <Text style={ui.section}>Steel by diameter</Text>
            )}
            {result.steel.map(({ diameter, kg, bars }) => (
              <Text key={diameter} style={ui.body}>
                {diameter} mm · {kg} kg · {bars} rods
              </Text>
            ))}
            {result.warnings.map((warning, i) => (
              <Text key={i} style={ui.muted}>
                {warning}
              </Text>
            ))}
            <DocumentActions
              disabled={!ready || status !== 'saved' || !!allowances.issue}
              document={{
                title: String(data.title || 'Construction BOQ draft'),
                subtitle: `${result.floors.length} floor(s) · Slab ${String(data.slabThicknessIn ?? '5')} in · ${readyMix ? 'Ready-mix' : 'Site mix'} · Preliminary quantities`,
                sections: [
                  ...boqSections(result),
                  ...(allowances.section ? [allowances.section] : []),
                  {
                    heading: 'Plaster specification',
                    columns: ['Location', 'Coats'],
                    rows: [
                      ['Internal', data.internalPlasterCoats === 2 ? 2 : 1],
                      ['External', data.externalPlasterCoats === 2 ? 2 : 1],
                    ],
                  },
                ],
                footer:
                  'Local draft. Structural quantities require the approved design and bar-bending schedule before execution.',
              }}
            />
          </Card>
          {result.lines.map((line) => (
            <Card key={line.id} title={line.name}>
              <Text style={ui.muted}>{line.section}</Text>
              {line.outputs.map((output, i) => (
                <View key={i} style={ui.row}>
                  <Text style={{ ...ui.body, flex: 1, minWidth: 160 }}>
                    {output.name}
                    {output.order ? ' · ' + output.order : ''}
                  </Text>
                  <Text style={ui.body}>
                    {Number(output.quantity.toFixed(3)).toLocaleString('en-IN')}{' '}
                    {output.unit}
                  </Text>
                </View>
              ))}
              {line.notes && <Text style={ui.muted}>{line.notes}</Text>}
            </Card>
          ))}
        </>
      )}
    </Screen>
  );
}
