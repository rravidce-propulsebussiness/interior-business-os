import * as Crypto from 'expo-crypto';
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
  CUTLIST_ITEMS,
  type CutlistPanel,
} from '@business-os/cutlist-engine';
import { useDraft } from '../data/use-draft';
import type { WorkspaceData } from '../data/workspace-types';
import {
  boardPlan,
  calculationError,
  generateUnit,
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

const emptyPanels: CutlistPanel[] = [];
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
  boardKey: '2440x1220',
  trim: '10',
  kerf: '3',
  panels: [],
  panelInputs: {},
};
export default function Cutlist() {
  const { data, update, ready, status } = useDraft(
    'cutlist',
    'working-cutlist',
    defaults,
  );
  const { width } = useWindowDimensions();
  const [error, setError] = useState('');
  const [panelPage, setPanelPage] = useState(0);
  const [boardPage, setBoardPage] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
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
  const validNumber = (value: string, key: string) =>
    /^\d+(?:\.\d*)?$/.test(value) &&
    Number.isFinite(Number(value)) &&
    (['L1', 'L2', 'W1', 'W2'].includes(key)
      ? Number(value) >= 0 && Number(value) <= 10
      : Number(value) > 0) &&
    (key !== 'quantity' || Number.isSafeInteger(Number(value)));
  const incompletePanel = panels.some((panel) =>
    (['length', 'width', 'quantity', 'L1', 'L2', 'W1', 'W2'] as const).some(
      (key) => !validNumber(inputValue(panel, key), key),
    ),
  );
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
  function addUnit() {
    setError('');
    try {
      update(
        serializableData({
          panels: [...panels, ...generateUnit(data, Crypto.randomUUID())],
        }),
      );
    } catch (cause) {
      setError(calculationError(cause));
    }
  }
  function editPanel(id: string, patch: Partial<CutlistPanel>) {
    update(
      serializableData({
        panels: panels.map((panel) =>
          panel.id === id ? { ...panel, ...patch } : panel,
        ),
      }),
    );
  }
  function editPanelNumber(
    panel: CutlistPanel,
    key: 'length' | 'width' | 'quantity' | 'L1' | 'L2' | 'W1' | 'W2',
    raw: string,
  ) {
    const patch: Partial<CutlistPanel> = !validNumber(raw, key)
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
          current.id === panel.id ? { ...current, ...patch } : current,
        ),
      }),
    );
  }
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
      <Card title="Add a unit">
        <View style={ui.row}>
          {CUTLIST_ITEMS.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="radio"
              accessibilityLabel={item.label}
              accessibilityState={{ checked: data.item === item.key }}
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
        </View>
        <Button
          title="Add unit and generate panels"
          disabled={!ready}
          onPress={addUnit}
        />
        {error && <Notice error>{error}</Notice>}
      </Card>
      {!!panels.length && (
        <Card title={`Factory panels · ${panels.length} rows`}>
          <DocumentActions
            disabled={incompletePanel}
            document={{
              title: String(data.title || 'Factory cutlist'),
              subtitle:
                'DRAFT · All dimensions in mm · Face A = inner / Face B = outer',
              sections: [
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
          <Text style={ui.muted}>
            Decimal edits are retained in board layouts. Review machining and
            face orientation before production.
          </Text>
          {panels.slice(panelPage * 25, (panelPage + 1) * 25).map((panel) => (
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
                  <Text style={ui.body}>
                    Machining:{' '}
                    {panel.machining.length
                      ? JSON.stringify(panel.machining)
                      : 'None specified'}
                  </Text>
                  <Text style={ui.body}>
                    Hardware:{' '}
                    {panel.hardwareItems.length
                      ? JSON.stringify(panel.hardwareItems)
                      : 'None specified'}
                  </Text>
                  <Button
                    title={`Remove panel ${panel.code}`}
                    secondary
                    onPress={() =>
                      update(
                        serializableData({
                          panels: panels.filter((item) => item.id !== panel.id),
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
              disabled={!panelPage}
              onPress={() => setPanelPage((value) => Math.max(0, value - 1))}
            />
            <Text style={ui.muted}>Page {panelPage + 1}</Text>
            <Button
              title="Next panels"
              secondary
              disabled={(panelPage + 1) * 25 >= panels.length}
              onPress={() => setPanelPage((value) => value + 1)}
            />
          </View>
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
        {plan.error && <Notice error>{plan.error}</Notice>}
        {plan.value && (
          <>
            <Text testID="board-count" style={ui.body}>
              {plan.value.layouts.length} boards ·{' '}
              {panels.reduce((sum, panel) => sum + panel.quantity, 0)} pieces
            </Text>
            <View style={s.boardGrid}>
              {plan.value.layouts
                .slice(boardPage * 4, (boardPage + 1) * 4)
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
                  disabled={!boardPage}
                  onPress={() => setBoardPage((value) => value - 1)}
                />
                <Button
                  title="Next boards"
                  secondary
                  disabled={(boardPage + 1) * 4 >= plan.value.layouts.length}
                  onPress={() => setBoardPage((value) => value + 1)}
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
