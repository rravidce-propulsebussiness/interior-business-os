import {
  batchPath,
  boardPageIndex,
  cutlistId,
  labelBatchCode,
  validPanelNumber,
  withinPieceLimit,
  withoutPanelInputs,
} from '../data/cutlist-batch';
import * as Crypto from 'expo-crypto';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  BOARD_SIZES,
  boardOrder,
  CUTLIST_ITEMS,
  type CutlistPanel,
} from '@business-os/cutlist-engine';
import { useDraft } from '../data/use-draft';
import { laminatePresets } from '../data/laminate-presets';
import type { WorkspaceData } from '../data/workspace-types';
import {
  boardPlan,
  calculationError,
  customFactoryPanel,
  generateUnit,
  resizeFactoryPanel,
  serializableData,
} from '../domain/calculators';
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
import { DocumentActions } from '../ui/DocumentActions';
import { DraftRecovery } from '../ui/DraftRecovery';
import { ExportActions } from '../ui/ExportActions';
import {
  factoryCsv,
  factoryLabels,
  factoryMachiningSheet,
  machiningText,
} from '../domain/cutlist-documents';
import {
  manufacturingDefaults,
  manufacturingOptions,
} from '../domain/manufacturing-settings';

const emptyPanels: CutlistPanel[] = [];
const laminateFaces = [
  ['innerLaminate', 'carcass inner face'],
  ['outerLaminate', 'carcass outer face'],
  ['shutterLaminateIn', 'shutter inner face'],
  ['shutterLaminateOut', 'shutter outer face'],
] as const;
const defaults: WorkspaceData = {
  title: 'Factory cutlist',
  item: 'wardrobe',
  unitName: 'Wardrobe 1',
  width: '1800',
  height: '2100',
  depth: '600',
  quantity: '1',
  doors: '2',
  opening: 'hinged',
  doorType: 'Laminate',
  plyThickness: '18',
  innerLaminate: 'Ivory',
  outerLaminate: 'Walnut',
  innerLaminateThickness: '0.8',
  outerLaminateThickness: '1',
  unitEdgeBand: '',
  shutterLaminateIn: '',
  shutterLaminateOut: '',
  shutterEdgeBand: '',
  boardKey: '2440x1220',
  trim: '10',
  kerf: '3',
  panels: [],
  panelInputs: {},
  units: [],
  variant: 'standard',
  cornerLeftWidth: '900',
  cornerRightWidth: '900',
  cornerReturnDepth: '600',
  cornerPostWidth: '75',
  customName: 'Custom panel',
  customCode: 'CUSTOM-1',
  customLength: '600',
  customWidth: '400',
  customThickness: '18',
  customQuantity: '1',
  labelWidth: '62',
  labelHeight: '60',
};
export default function Cutlist() {
  const { batch } = useLocalSearchParams<{ batch?: string }>();
  const id = cutlistId(batch);
  if (!id)
    return (
      <Screen title="Batch unavailable">
        <Button
          title="Saved cutlists"
          onPress={() => router.replace('/modules/cutlist')}
        />
      </Screen>
    );
  return <BatchEditor key={id} id={id} />;
}

function BatchEditor({ id }: { id: string }) {
  const initial =
    id === 'working-cutlist'
      ? defaults
      : { ...defaults, title: 'Cutlist ' + id.slice(-8) };
  const draft = useDraft('cutlist', id, initial);
  const { data, update, ready, status } = draft;
  const settings = useDraft(
    'cutlist-settings',
    'manufacturing',
    manufacturingDefaults,
  );
  const { width } = useWindowDimensions();
  const [error, setError] = useState('');
  const [panelPage, setPanelPage] = useState(0);
  const [boardPage, setBoardPage] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const [labelPage, setLabelPage] = useState(0);
  const [regenerateConfirmation, setRegenerateConfirmation] = useState(false);
  const [laminateFace, setLaminateFace] = useState<
    (typeof laminateFaces)[number] | null
  >(null);
  const laminates = laminatePresets(settings.data.laminatePresets);
  const laminateShutters =
    data.item !== 'wardrobe' ||
    (data.doorType !== 'Glass' && data.doorType !== 'PU');
  const availableLaminateFaces = laminateShutters
    ? laminateFaces
    : laminateFaces.slice(0, 2);
  const selectedFace =
    laminateFace && availableLaminateFaces.includes(laminateFace)
      ? laminateFace
      : null;
  const units = (Array.isArray(data.units) ? data.units : []) as unknown as {
    id: string;
    input: WorkspaceData;
  }[];
  const rules = useMemo(() => {
    try {
      return { value: manufacturingOptions(settings.data), error: '' };
    } catch (cause) {
      return { value: null, error: calculationError(cause) };
    }
  }, [settings.data]);
  const panels = (Array.isArray(data.panels)
    ? data.panels
    : emptyPanels) as unknown as CutlistPanel[];
  const panelInputs = (
    data.panelInputs &&
    typeof data.panelInputs === 'object' &&
    !Array.isArray(data.panelInputs)
      ? data.panelInputs
      : {}
  ) as Record<string, string>;
  const inputValue = (
    panel: CutlistPanel,
    key: 'length' | 'width' | 'quantity' | 'L1' | 'L2' | 'W1' | 'W2',
  ) =>
    panelInputs[`${panel.id}:${key}`] ??
    String(
      key === 'length' || key === 'width' || key === 'quantity'
        ? panel[key]
        : panel.edgeBanding[key].thickness,
    );
  const incompletePanel = panels.some((panel) =>
    (['length', 'width', 'quantity', 'L1', 'L2', 'W1', 'W2'] as const).some(
      (key) => !validPanelNumber(inputValue(panel, key), key),
    ),
  );
  const oversized = !withinPieceLimit(panels);
  const plan = useMemo(() => {
    try {
      if (incompletePanel)
        throw new Error(
          'Complete valid panel dimensions, whole-piece quantities and edge-band thicknesses before planning boards.',
        );
      return {
        value: boardPlan(
          panels,
          String(data.boardKey),
          String(data.trim),
          String(data.kerf),
        ),
        error: '',
      };
    } catch (cause) {
      return { value: null, error: calculationError(cause) };
    }
  }, [panels, data.boardKey, data.trim, data.kerf, incompletePanel]);
  const order = useMemo(
    () => boardOrder(plan.value?.layouts ?? []),
    [plan.value],
  );
  const blockExport =
    !plan.value || incompletePanel || oversized || !ready || status !== 'saved';
  const boardIndex = boardPageIndex(boardPage, plan.value?.layouts.length ?? 0);
  function addUnit() {
    setError('');
    try {
      if (!rules.value || !settings.ready || settings.status === 'error')
        throw new Error(
          rules.error ||
            'Save valid manufacturing settings before generating panels.',
        );
      const id = Crypto.randomUUID();
      const input = Object.fromEntries(
        [
          'item',
          'unitName',
          'width',
          'height',
          'depth',
          'quantity',
          'doors',
          'opening',
          'doorType',
          'plyThickness',
          'innerLaminate',
          'outerLaminate',
          'innerLaminateThickness',
          'outerLaminateThickness',
          'unitEdgeBand',
          'shutterLaminateIn',
          'shutterLaminateOut',
          'shutterEdgeBand',
          'variant',
          'cornerLeftWidth',
          'cornerRightWidth',
          'cornerReturnDepth',
          'cornerPostWidth',
        ].map((key) => [key, data[key] ?? defaults[key]!]),
      ) as WorkspaceData;
      const generated = generateUnit(input, id, rules.value);
      if (
        panels.length + generated.length > 1000 ||
        [...panels, ...generated].reduce(
          (sum, panel) => sum + panel.quantity,
          0,
        ) > 5000
      )
        throw new Error(
          'Keep this production batch within 1,000 panel rows and 5,000 pieces.',
        );
      update(
        serializableData({
          panels: [...panels, ...generated],
          units: [...units, { id, input }],
        }),
      );
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  function addCustomPanel() {
    setError('');
    try {
      const panel = customFactoryPanel(data, `custom-${Crypto.randomUUID()}`);
      if (
        panels.length >= 1000 ||
        panels.reduce((sum, row) => sum + row.quantity, panel.quantity) > 5000
      )
        throw new Error(
          'Keep this production batch within 1,000 panel rows and 5,000 pieces.',
        );
      update(serializableData({ panels: [...panels, panel] }));
      setPanelPage(Math.floor(panels.length / 25));
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  function regenerate() {
    setError('');
    try {
      if (!rules.value || !units.length || settings.status === 'error')
        throw new Error(
          rules.error || 'No saved unit template is ready to regenerate.',
        );
      const isGenerated = (id: string) =>
        units.some((unit) => id.startsWith(`${unit.id}-`));
      const retained = panels.filter((panel) => !isGenerated(panel.id));
      const regenerated = units.flatMap((unit) =>
        generateUnit(unit.input, unit.id, rules.value!),
      );
      if (
        retained.length + regenerated.length > 1000 ||
        [...retained, ...regenerated].reduce(
          (sum, panel) => sum + panel.quantity,
          0,
        ) > 5000
      )
        throw new Error(
          'The new settings exceed this batch’s 1,000 rows or 5,000 pieces.',
        );
      update(
        serializableData({
          panels: [...retained, ...regenerated],
          panelInputs: Object.fromEntries(
            Object.entries(panelInputs).filter(([key]) => !isGenerated(key)),
          ),
        }),
      );
      setRegenerateConfirmation(false);
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  function editPanel(id: string, patch: Partial<CutlistPanel>) {
    update(
      serializableData({
        panels: panels.map((panel) =>
          panel.id === id
            ? { ...panel, ...patch, machiningReviewed: false }
            : panel,
        ),
      }),
    );
  }
  function editPanelNumber(
    panel: CutlistPanel,
    key: 'length' | 'width' | 'quantity' | 'L1' | 'L2' | 'W1' | 'W2',
    raw: string,
  ) {
    const patch: Partial<CutlistPanel> = !validPanelNumber(raw, key)
      ? {}
      : key === 'length' || key === 'width' || key === 'quantity'
        ? { [key]: Number(raw) }
        : {
            edgeBanding: {
              ...panel.edgeBanding,
              [key]: { ...panel.edgeBanding[key], thickness: Number(raw) },
            },
          };
    update(
      serializableData({
        panelInputs: { ...panelInputs, [`${panel.id}:${key}`]: raw },
        panels: panels.map((current) =>
          current.id === panel.id
            ? key === 'length' || key === 'width' || key === 'quantity'
              ? resizeFactoryPanel(current, patch)
              : { ...current, ...patch, machiningReviewed: false }
            : current,
        ),
      }),
    );
  }
  const panelIndex = Math.min(
    panelPage,
    Math.max(0, Math.ceil(panels.length / 25) - 1),
  );
  const panelStart = panelIndex * 25;
  const pagePanels = panels.slice(panelStart, panelStart + 25);
  const labels = useMemo(() => {
    if (!panels.length || incompletePanel || oversized)
      return { value: null, error: '' };
    try {
      return {
        value: factoryLabels(
          panels,
          labelPage,
          Number(data.labelWidth),
          Number(data.labelHeight),
          labelBatchCode(id),
        ),
        error: '',
      };
    } catch (cause) {
      return { value: null, error: calculationError(cause) };
    }
  }, [
    panels,
    labelPage,
    id,
    data.labelWidth,
    data.labelHeight,
    incompletePanel,
    oversized,
  ]);
  const displayWidth = Math.max(200, Math.min(540, width - 100));
  return (
    <Screen
      title="Interior cutlist"
      subtitle="Dimensions in mm. Generate panels, adjust factory sizes and plan boards on this device."
      actions={
        <Badge tone={status === 'error' ? 'danger' : 'warning'}>
          {status === 'saved' ? 'Local manufacturing draft' : status}
        </Badge>
      }
    >
      <DraftRecovery draft={draft} />
      <Card title="Cutlist batch">
        {ready && (
          <Field
            label="Batch name"
            value={String(data.title ?? '')}
            onChange={(title) => update({ title })}
          />
        )}
        <View style={ui.row}>
          <Button
            title="Saved cutlists"
            secondary
            disabled={!ready || status !== 'saved'}
            onPress={() => router.push('/modules/cutlist')}
          />
          <Button
            title="New cutlist"
            disabled={!ready || status !== 'saved'}
            onPress={() => {
              const next = 'batch-' + Crypto.randomUUID();
              router.push(batchPath('cutlist', next) as Href);
            }}
          />
        </View>
      </Card>
      <Card title="Manufacturing rules">
        <Button
          title="Manufacturing settings"
          secondary
          disabled={!ready || status !== 'saved'}
          onPress={() => router.push(batchPath('manufacturing', id) as Href)}
        />
        {rules.error && <Notice error>{rules.error}</Notice>}
        {!!units.length && (
          <Button
            title="Regenerate saved units with current settings"
            secondary
            disabled={!ready || !settings.ready || !rules.value}
            onPress={() => setRegenerateConfirmation(true)}
          />
        )}
        {regenerateConfirmation && (
          <>
            <Notice>
              Regeneration replaces manual dimensions, finishes, edge bands and
              panel removals for the saved units. Custom panels are kept.
            </Notice>
            <View style={ui.row}>
              <Button title="Replace generated panels" onPress={regenerate} />
              <Button
                title="Keep current factory edits"
                secondary
                onPress={() => setRegenerateConfirmation(false)}
              />
            </View>
          </>
        )}
      </Card>
      <Card title="Add a unit">
        <View style={ui.row}>
          {CUTLIST_ITEMS.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="radio"
              accessibilityLabel={item.label}
              accessibilityState={{ checked: data.item === item.key }}
              aria-checked={data.item === item.key}
              onPress={() =>
                update({
                  item: item.key,
                  width: String(item.defaults.width),
                  height: String(item.defaults.height),
                  depth: String(item.defaults.depth),
                  unitName: item.label,
                })
              }
              style={[s.choice, data.item === item.key && s.selected]}
            >
              <Text style={data.item === item.key ? s.selectedText : ui.body}>
                {item.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={ui.row}>
          {['standard', 'open', 'frame', 'corner'].map((variant) => (
            <Button
              key={variant}
              title={`${variant[0]!.toUpperCase()}${variant.slice(1)} unit`}
              secondary={data.variant !== variant}
              onPress={() => update({ variant })}
            />
          ))}
        </View>
        {data.variant === 'corner' && (
          <View style={ui.row}>
            {[
              ['cornerLeftWidth', 'Corner left width'],
              ['cornerRightWidth', 'Corner right width'],
              ['cornerReturnDepth', 'Corner return depth'],
              ['cornerPostWidth', 'Corner post width'],
            ].map(([key, title]) => (
              <Field
                key={key}
                label={`${title} (mm)`}
                numeric
                value={String(data[key!])}
                onChange={(value) => update({ [key!]: value })}
              />
            ))}
          </View>
        )}
        <View style={ui.row}>
          <Field
            label="Unit name"
            value={String(data.unitName)}
            onChange={(unitName) => update({ unitName })}
          />
          {[
            { key: 'width', label: 'Width (mm)' },
            { key: 'height', label: 'Height (mm)' },
            { key: 'depth', label: 'Depth (mm)' },
            { key: 'quantity', label: 'Units' },
            { key: 'plyThickness', label: 'Plywood (mm)' },
            { key: 'doors', label: 'Doors' },
          ].map((field) => (
            <Field
              key={field.key}
              label={field.label}
              numeric
              value={String(data[field.key])}
              onChange={(value) => update({ [field.key]: value })}
            />
          ))}
        </View>
        {data.item === 'wardrobe' && (
          <View style={ui.row}>
            {['hinged', 'sliding'].map((opening) => (
              <Button
                key={opening}
                title={`${opening[0]!.toUpperCase()}${opening.slice(1)} doors`}
                secondary={data.opening !== opening}
                onPress={() => update({ opening })}
              />
            ))}
            {['Laminate', 'Glass', 'PU'].map((doorType) => (
              <Button
                key={doorType}
                title={doorType}
                secondary={data.doorType !== doorType}
                onPress={() => update({ doorType })}
              />
            ))}
          </View>
        )}
        <View style={ui.row}>
          <Field
            label="Inner laminate"
            value={String(data.innerLaminate)}
            onChange={(innerLaminate) => update({ innerLaminate })}
          />
          <Field
            label="Inner laminate (mm)"
            numeric
            value={String(data.innerLaminateThickness)}
            onChange={(innerLaminateThickness) =>
              update({ innerLaminateThickness })
            }
          />
          <Field
            label="Outer laminate"
            value={String(data.outerLaminate)}
            onChange={(outerLaminate) => update({ outerLaminate })}
          />
          <Field
            label="Outer laminate (mm)"
            numeric
            value={String(data.outerLaminateThickness)}
            onChange={(outerLaminateThickness) =>
              update({ outerLaminateThickness })
            }
          />
          <Field
            label="Unit edge band (mm)"
            placeholder="Use manufacturing default"
            numeric
            value={String(data.unitEdgeBand ?? '')}
            onChange={(unitEdgeBand) => update({ unitEdgeBand })}
          />
        </View>
        {laminateShutters && (
          <View style={ui.row}>
            <Field
              label="Shutter inner laminate"
              placeholder="Use inner laminate"
              value={String(data.shutterLaminateIn ?? '')}
              onChange={(shutterLaminateIn) => update({ shutterLaminateIn })}
            />
            <Field
              label="Shutter outer laminate"
              placeholder="Use outer laminate"
              value={String(data.shutterLaminateOut ?? '')}
              onChange={(shutterLaminateOut) => update({ shutterLaminateOut })}
            />
            <Field
              label="Shutter edge band (mm)"
              placeholder="Use unit edge band"
              numeric
              value={String(data.shutterEdgeBand ?? '')}
              onChange={(shutterEdgeBand) => update({ shutterEdgeBand })}
            />
          </View>
        )}
        {settings.ready && laminates.length > 0 && (
          <Card title="Choose a saved laminate">
            <View style={ui.row}>
              {availableLaminateFaces.map((face) => (
                <Button
                  key={face[0]}
                  title={`Choose ${face[1]} laminate`}
                  secondary={selectedFace !== face}
                  onPress={() =>
                    setLaminateFace(selectedFace === face ? null : face)
                  }
                />
              ))}
            </View>
            {selectedFace && (
              <View style={ui.row}>
                {laminates.map((name) => (
                  <Button
                    key={name}
                    title={`Use ${name}`}
                    secondary
                    onPress={() => {
                      update({ [selectedFace[0]]: name });
                      setLaminateFace(null);
                    }}
                  />
                ))}
              </View>
            )}
          </Card>
        )}
        <Button
          title="Add unit and generate panels"
          disabled={!ready || !settings.ready || !rules.value}
          onPress={addUnit}
        />
        {error && <Notice error>{error}</Notice>}
      </Card>
      <Card title="Add a single panel">
        <Text style={ui.muted}>
          Enter finished factory dimensions. These exact sizes are retained
          without applying unit deductions again.
        </Text>
        <View style={ui.row}>
          {[
            ['customName', 'Custom panel name', false],
            ['customCode', 'Custom panel code', false],
            ['customLength', 'Custom panel length (mm)', true],
            ['customWidth', 'Custom panel width (mm)', true],
            ['customThickness', 'Custom panel thickness (mm)', true],
            ['customQuantity', 'Custom panel quantity', true],
          ].map(([key, title, numeric]) => (
            <Field
              key={String(key)}
              label={String(title)}
              numeric={numeric === true}
              value={String(data[String(key)])}
              onChange={(value) => update({ [String(key)]: value })}
            />
          ))}
        </View>
        <Button
          title="Add custom panel"
          disabled={!ready}
          onPress={addCustomPanel}
        />
      </Card>
      {plan.error && <Notice error>{plan.error}</Notice>}
      {!!panels.length && (
        <Card title={`Factory panels · ${panels.length} rows`}>
          <DocumentActions
            disabled={blockExport}
            document={{
              title: String(data.title || 'Factory cutlist'),
              subtitle:
                'DRAFT · All dimensions in mm · Face A = inner / Face B = outer',
              sections: [
                {
                  heading: `Board order · ${plan.value?.board.label ?? ''} · Trim ${data.trim} mm · Kerf ${data.kerf} mm`,
                  columns: [
                    'Board',
                    'Face A',
                    'Face B',
                    'Application',
                    'Match sides',
                    'Backing',
                    'Finish',
                    'Sheets',
                    'Pieces',
                  ],
                  rows: order.map(({ stock, sheets, pieces }) => [
                    `${stock.material} ${stock.thickness} mm`,
                    `${stock.innerLaminate} ${stock.innerLaminateThickness} mm`,
                    `${stock.outerLaminate} ${stock.outerLaminateThickness} mm`,
                    stock.laminateApplication,
                    stock.matchLaminateSides ? 'Yes' : 'No',
                    stock.backingThickness,
                    stock.finish,
                    sheets,
                    pieces,
                  ]),
                },
                {
                  heading: 'Factory panels',
                  columns: [
                    'Code',
                    'Panel',
                    'L',
                    'W',
                    'Qty',
                    'Thickness',
                    'Face A',
                    'Face B',
                    'Edges',
                  ],
                  rows: panels.map((panel) => [
                    panel.code,
                    panel.panel,
                    panel.length,
                    panel.width,
                    panel.quantity,
                    panel.thickness,
                    panel.innerLaminate,
                    panel.outerLaminate,
                    (['L1', 'L2', 'W1', 'W2'] as const)
                      .map(
                        (side) =>
                          `${side}: ${panel.edgeBanding[side].material} ${panel.edgeBanding[side].thickness}mm`,
                      )
                      .join(' · '),
                  ]),
                },
              ],
              footer:
                'Review dimensions, deductions, grain, hardware and machining before manufacture. This draft has not been released to production.',
            }}
          />
          {oversized && (
            <Notice error>
              Reduce this batch to 5,000 pieces before exporting.
            </Notice>
          )}
          {incompletePanel && (
            <Notice error>
              Check panel lengths and widths (up to 6,000 mm), whole quantities
              (1 to 5,000) and edge bands (0 to 10 mm) before exporting.
            </Notice>
          )}
          <ExportActions
            name={
              id === 'working-cutlist'
                ? 'Factory_cutlist.csv'
                : 'Factory_cutlist_' + id.slice(-8) + '.csv'
            }
            content={blockExport ? '' : factoryCsv(panels)}
            disabled={blockExport}
          />
          <Text style={ui.muted}>
            Decimal edits are retained in board layouts. Review machining and
            face orientation before production.
          </Text>
          <DocumentActions
            subject="machining sheet"
            document={factoryMachiningSheet(
              pagePanels,
              String(data.title || 'Factory cutlist'),
              `Panels ${panelStart + 1}–${panelStart + pagePanels.length} of ${panels.length}`,
            )}
            disabled={blockExport}
          />
          {pagePanels.map((panel) => (
            <View key={panel.id} style={s.panel}>
              <View style={ui.row}>
                <View style={{ flex: 1, minWidth: 180 }}>
                  <Text style={s.panelTitle}>
                    {panel.code} · {panel.panel}
                  </Text>
                  <Text style={ui.muted}>
                    {panel.item} · {panel.material} · {panel.thickness} mm
                  </Text>
                </View>
                <Button
                  title={`Details ${panel.code}`}
                  secondary
                  onPress={() =>
                    setDetail(detail === panel.id ? null : panel.id)
                  }
                />
              </View>
              <View style={ui.row}>
                <Field
                  label={`${panel.code} length`}
                  numeric
                  value={inputValue(panel, 'length')}
                  onChange={(value) => editPanelNumber(panel, 'length', value)}
                />
                <Field
                  label={`${panel.code} width`}
                  numeric
                  value={inputValue(panel, 'width')}
                  onChange={(value) => editPanelNumber(panel, 'width', value)}
                />
                <Field
                  label={`${panel.code} quantity`}
                  numeric
                  value={inputValue(panel, 'quantity')}
                  onChange={(value) =>
                    editPanelNumber(panel, 'quantity', value)
                  }
                />
              </View>
              {detail === panel.id && (
                <>
                  <View style={ui.row}>
                    <Field
                      label="Face A / inner laminate"
                      value={panel.innerLaminate}
                      onChange={(innerLaminate) =>
                        editPanel(panel.id, { innerLaminate })
                      }
                    />
                    <Field
                      label="Face B / outer laminate"
                      value={panel.outerLaminate}
                      onChange={(outerLaminate) =>
                        editPanel(panel.id, { outerLaminate })
                      }
                    />
                  </View>
                  <Text style={ui.section}>Edge band sides</Text>
                  {(['L1', 'L2', 'W1', 'W2'] as const).map((side) => (
                    <View style={ui.row} key={side}>
                      <Text style={ui.body}>{side}</Text>
                      <Field
                        label={`${side} material`}
                        value={panel.edgeBanding[side].material}
                        onChange={(material) =>
                          editPanel(panel.id, {
                            edgeBanding: {
                              ...panel.edgeBanding,
                              [side]: { ...panel.edgeBanding[side], material },
                            },
                          })
                        }
                      />
                      <Field
                        label={`${side} thickness`}
                        numeric
                        value={inputValue(panel, side)}
                        onChange={(thickness) =>
                          editPanelNumber(panel, side, thickness)
                        }
                      />
                    </View>
                  ))}
                  <Text style={ui.muted}>
                    {panel.fitMode} · Grain: {panel.grain}
                  </Text>
                  <View style={ui.row}>
                    {(['length', 'width', 'free', 'none'] as const).map(
                      (grain) => (
                        <Button
                          key={grain}
                          title={`Grain ${grain}`}
                          secondary={panel.grain !== grain}
                          onPress={() => editPanel(panel.id, { grain })}
                        />
                      ),
                    )}
                  </View>
                  <Text style={ui.body}>
                    Machining:{' '}
                    {panel.machining.length
                      ? panel.machining.map(machiningText).join('\n')
                      : 'None specified'}
                  </Text>
                  {!panel.machiningReviewed && !!panel.machining.length && (
                    <Notice>
                      Machining needs review against the current panel size and
                      fitting. Dimension edits do not move existing holes
                      automatically.
                    </Notice>
                  )}
                  <Text style={ui.body}>
                    Hardware:{' '}
                    {panel.hardwareItems.length
                      ? panel.hardwareItems
                          .map((item) => item.name + ' × ' + item.quantity)
                          .join(', ')
                      : 'None specified'}
                  </Text>
                  <Button
                    title={`Remove panel ${panel.code}`}
                    secondary
                    onPress={() =>
                      update(
                        serializableData({
                          panels: panels.filter((item) => item.id !== panel.id),
                          panelInputs: withoutPanelInputs(
                            panelInputs,
                            panel.id,
                          ),
                        }),
                      )
                    }
                  />
                </>
              )}
            </View>
          ))}
          <View style={ui.row}>
            <Button
              title="Previous panels"
              secondary
              disabled={!panelIndex}
              onPress={() => setPanelPage(Math.max(0, panelIndex - 1))}
            />
            <Text style={ui.muted}>Page {panelIndex + 1}</Text>
            <Button
              title="Next panels"
              secondary
              disabled={(panelIndex + 1) * 25 >= panels.length}
              onPress={() => setPanelPage(panelIndex + 1)}
            />
          </View>
        </Card>
      )}
      {!!panels.length && (
        <Card title="Panel labels">
          <View style={ui.row}>
            <Field
              label="Label width (mm)"
              numeric
              value={String(data.labelWidth)}
              onChange={(labelWidth) => update({ labelWidth })}
            />
            <Field
              label="Label height (mm)"
              numeric
              value={String(data.labelHeight)}
              onChange={(labelHeight) => update({ labelHeight })}
            />
          </View>
          <Text style={ui.muted}>
            Print up to 100 labels per batch. Use a taller label for detailed
            machining; select matching paper in the printer dialog.
          </Text>
          {labels.error && <Notice error>{labels.error}</Notice>}
          {!!labels.error && labelPage > 0 && (
            <Button
              title="Return to first labels"
              secondary
              onPress={() => setLabelPage(0)}
            />
          )}
          {labels.value && (
            <>
              <Text style={ui.body}>
                Labels {labels.value.first}–{labels.value.last} of{' '}
                {labels.value.total}
              </Text>
              <DocumentActions
                document={labels.value.document}
                disabled={blockExport}
              />
              <View style={ui.row}>
                <Button
                  title="Previous labels"
                  secondary
                  disabled={!labels.value.page}
                  onPress={() => setLabelPage(labels.value!.page - 1)}
                />
                <Button
                  title="Next labels"
                  secondary
                  disabled={labels.value.last >= labels.value.total}
                  onPress={() => setLabelPage(labels.value!.page + 1)}
                />
              </View>
            </>
          )}
        </Card>
      )}
      <Card title="Board optimization">
        <View style={ui.row}>
          {BOARD_SIZES.map((board) => (
            <Button
              key={board.key}
              title={board.label}
              secondary={data.boardKey !== board.key}
              onPress={() => {
                setBoardPage(0);
                update({ boardKey: board.key });
              }}
            />
          ))}
          <Field
            label="Board trim (mm)"
            numeric
            value={String(data.trim)}
            onChange={(trim) => update({ trim })}
          />
          <Field
            label="Saw kerf (mm)"
            numeric
            value={String(data.kerf)}
            onChange={(kerf) => update({ kerf })}
          />
        </View>
        {plan.value && (
          <>
            <Text testID="board-count" style={ui.body}>
              {plan.value.layouts.length} boards ·{' '}
              {panels.reduce((sum, panel) => sum + panel.quantity, 0)} pieces
            </Text>
            <Text testID="stock-count" style={ui.muted}>
              Board order · Stock groups {order.length}
            </Text>
            <View style={s.boardGrid}>
              {plan.value.layouts
                .slice(boardIndex * 4, (boardIndex + 1) * 4)
                .map((layout) => {
                  const scale = displayWidth / plan.value!.board.length;
                  return (
                    <View key={layout.board} style={{ gap: 10 }}>
                      <Text style={ui.body}>
                        Board {layout.board} · {layout.material}{' '}
                        {layout.thickness} mm
                      </Text>
                      <View
                        style={[
                          s.board,
                          {
                            width: displayWidth,
                            height: plan.value!.board.width * scale,
                          },
                        ]}
                      >
                        {layout.placements.map((piece) => (
                          <View
                            key={piece.id}
                            style={[
                              s.piece,
                              {
                                left: piece.x * scale,
                                top: piece.y * scale,
                                width: piece.length * scale,
                                height: piece.width * scale,
                              },
                            ]}
                          >
                            <Text numberOfLines={2} style={s.pieceText}>
                              {piece.code}
                              {'\n'}
                              {piece.panelLength} × {piece.panelWidth}
                            </Text>
                          </View>
                        ))}
                      </View>
                      <Text style={ui.muted}>
                        {layout.wastePercent.toFixed(1)}% waste ·{' '}
                        {layout.innerLaminate} / {layout.outerLaminate}
                      </Text>
                    </View>
                  );
                })}
            </View>
            {plan.value.layouts.length > 4 && (
              <View style={ui.row}>
                <Button
                  title="Previous boards"
                  secondary
                  disabled={!boardIndex}
                  onPress={() => setBoardPage(boardIndex - 1)}
                />
                <Button
                  title="Next boards"
                  secondary
                  disabled={(boardIndex + 1) * 4 >= plan.value.layouts.length}
                  onPress={() => setBoardPage(boardIndex + 1)}
                />
              </View>
            )}
          </>
        )}
      </Card>
    </Screen>
  );
}
const s = StyleSheet.create({
  choice: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    minHeight: 44,
  },
  selected: { borderColor: colors.primary, backgroundColor: '#fff0e7' },
  selectedText: { color: '#bb3c04', fontWeight: '600', fontSize: 14 },
  panel: {
    borderTopWidth: 1,
    borderColor: colors.border,
    paddingTop: 16,
    gap: 14,
  },
  panelTitle: { color: colors.foreground, fontWeight: '600', fontSize: 15 },
  boardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 24, marginTop: 12 },
  board: {
    position: 'relative',
    backgroundColor: '#f5e9d8',
    borderWidth: 1,
    borderColor: '#bca98d',
    overflow: 'hidden',
  },
  piece: {
    position: 'absolute',
    backgroundColor: '#fff9ee',
    borderWidth: 1,
    borderColor: '#8c785e',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  pieceText: { color: '#544534', fontSize: 9, textAlign: 'center' },
});
