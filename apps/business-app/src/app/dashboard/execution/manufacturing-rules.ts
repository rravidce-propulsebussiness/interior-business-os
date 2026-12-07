import type { CutlistBuildOptions, PanelHoleRule } from './interior-cutlist';

export type MachiningOperation = {
  type: 'drill' | 'groove' | 'routing';
  operation: string;
  face:
    | 'front'
    | 'back'
    | 'left'
    | 'right'
    | 'top'
    | 'bottom'
    | 'inside'
    | 'outside'
    | 'edge';
  x: number;
  y: number;
  diameter?: number;
  depth?: number;
  length?: number;
  tool?: string;
  referenceEdge?: string;
  surface?: 'A' | 'B' | 'L1' | 'L2' | 'W1' | 'W2';
  grooveWidth?: number;
  grooveAxis?: 'X' | 'Y';
  notes?: string;
};

export type HardwareInstruction = {
  type:
    'minifix' | 'dowel' | 'hinge' | 'drawer' | 'screw' | 'shelf_pin' | 'frame';
  name: string;
  quantity: number;
  notes: string;
};

function panelTemplateRule<T>(
  rules: Record<string, T>,
  itemKey: string,
  code: string,
): T | undefined {
  const prefix = itemKey + ':';
  const exactKey = prefix + code;
  if (Object.prototype.hasOwnProperty.call(rules, exactKey))
    return rules[exactKey];
  return Object.entries(rules)
    .filter(
      ([key]) =>
        key.startsWith(prefix) &&
        key.endsWith('*') &&
        (prefix + code).startsWith(key.slice(0, -1)),
    )
    .sort(([left], [right]) => right.length - left.length)[0]?.[1];
}

const drill = (
  operation: string,
  x: number,
  y: number,
  diameter: number,
  depth: number,
  face: MachiningOperation['face'] = 'front',
  notes?: string,
): MachiningOperation => {
  const operationRecord: MachiningOperation = {
    type: 'drill',
    operation,
    face,
    x: Math.round(x),
    y: Math.round(y),
    diameter,
    depth,
    tool: `${diameter} mm drill`,
  };
  if (notes) operationRecord.notes = notes;
  return operationRecord;
};

/**
 * Generates explicit factory/CNC instructions. The dimensions are defaults,
 * not vendor-locked values; each rule can be replaced by a hardware catalog
 * preset when the workshop uses a different fitting.
 */
export function manufacturingForPanel(
  itemKey: string,
  panelName: string,
  length: number,
  width: number,
  options: CutlistBuildOptions,
  panelCode = '',
): {
  hardwareItems: HardwareInstruction[];
  machining: MachiningOperation[];
} {
  const hardwareItems: HardwareInstruction[] = [];
  const machining: MachiningOperation[] = [];
  const addHardware = (
    type: HardwareInstruction['type'],
    name: string,
    quantity: number,
    notes: string,
  ) => hardwareItems.push({ type, name, quantity, notes });

  const isShutter = panelName.toLowerCase().includes('shutter');
  const isSide = panelName.toLowerCase().includes('side');
  const isShelf = panelName.toLowerCase().includes('shelf');
  const isTopBottom =
    panelName.toLowerCase().includes('top') ||
    panelName.toLowerCase().includes('bottom');

  if (isSide || isTopBottom || isShelf) {
    const camFace: MachiningOperation['face'] =
      options.panelFitMode === 'outer-to-outer' ? 'outside' : 'inside';
    const connectorFace: MachiningOperation['face'] =
      options.panelFitMode === 'outer-to-outer' ? 'bottom' : 'top';
    const camCount = isSide ? 4 : 0;
    if (camCount) {
      addHardware(
        'minifix',
        'Minifix cam body',
        camCount,
        'Select the cam body that matches the workshop fitting.',
      );
    }
    for (let index = 0; index < camCount; index += 1) {
      const end = options.minifixCamEndOffset;
      const side = options.minifixCamSideOffset;
      const x = index % 2 === 0 ? end : Math.max(0, length - end);
      const y = index < 2 ? side : Math.max(0, width - side);
      machining.push(
        drill(
          'Minifix cam hole',
          x,
          y,
          options.minifixCamDiameter,
          options.minifixCamDepth,
          camFace,
          'Verify the cam hole against the selected fitting datasheet.',
        ),
      );
    }
    if (isTopBottom || isShelf) {
      addHardware(
        'minifix',
        'Minifix connector screw',
        2,
        'Mating connector holes for the side-panel cam bodies.',
      );
      addHardware(
        'dowel',
        'Wooden dowel',
        4,
        'Two at each side joint; confirm the workshop size and bore positions before drilling.',
      );
      machining.push(
        drill(
          'Minifix connector hole',
          options.holeEdgeOffset,
          width / 2,
          options.minifixConnectorDiameter,
          options.minifixConnectorDepth,
          connectorFace,
          'Default 5 mm connector drilling; set the edge offset from the fitting datasheet.',
        ),
        drill(
          'Minifix connector hole',
          Math.max(options.holeEdgeOffset, length - options.holeEdgeOffset),
          width / 2,
          options.minifixConnectorDiameter,
          options.minifixConnectorDepth,
          connectorFace,
          'Default 5 mm connector drilling; set the edge offset from the fitting datasheet.',
        ),
      );
      const nearSide = Math.min(options.holeEdgeOffset, length / 2);
      const farSide = Math.max(nearSide, length - options.holeEdgeOffset);
      const dowelFront = Math.min(options.dowelEndOffset, width / 2);
      const dowelBack = Math.max(dowelFront, width - options.dowelEndOffset);
      const dowelPositions: Array<[number, number]> = [
        [nearSide, dowelFront],
        [nearSide, dowelBack],
        [farSide, dowelFront],
        [farSide, dowelBack],
      ];
      for (const [x, y] of dowelPositions) {
        machining.push(
          drill(
            'Wooden dowel hole',
            x,
            y,
            options.dowelDiameter,
            options.dowelDepth,
            connectorFace,
            'Draft dowel bore; confirm fitting size and edge positions against the workshop drawing.',
          ),
        );
      }
    }
  }

  if (isShelf) {
    addHardware(
      'shelf_pin',
      'Shelf pin',
      4,
      'Verify the shelf support pattern against the selected fitting.',
    );
    for (const position of [
      [options.holeEdgeOffset, options.holeEdgeOffset],
      [
        options.holeEdgeOffset,
        Math.max(options.holeEdgeOffset, width - options.holeEdgeOffset),
      ],
      [
        Math.max(options.holeEdgeOffset, length - options.holeEdgeOffset),
        options.holeEdgeOffset,
      ],
      [
        Math.max(options.holeEdgeOffset, length - options.holeEdgeOffset),
        Math.max(options.holeEdgeOffset, width - options.holeEdgeOffset),
      ],
    ]) {
      const x = position[0] ?? 0;
      const y = position[1] ?? 0;
      machining.push(
        drill(
          'Shelf pin hole',
          x,
          y,
          options.shelfPinDiameter,
          options.shelfPinDepth,
          'front',
          `System ${options.system32Pitch} shelf support pattern`,
        ),
      );
    }
  }

  if (isShutter) {
    const hingeCount = length > 1200 ? 3 : 2;
    addHardware(
      'hinge',
      `${options.hardware} soft-close hinge`,
      hingeCount,
      'Verify the hinge cup and mounting plate against the selected fitting.',
    );
    const positions =
      hingeCount === 3
        ? [100, length / 2, Math.max(100, length - 100)]
        : [100, Math.max(100, length - 100)];
    for (const y of positions) {
      machining.push(
        drill(
          'Hinge cup hole',
          35,
          y,
          options.hingeCupDiameter,
          options.hingeCupDepth,
          'back',
          '35 mm cup drilling; set hinge offset from the door edge.',
        ),
        drill('Hinge fixing pilot', 48, y - 16, 2.5, 10, 'back'),
        drill('Hinge fixing pilot', 48, y + 16, 2.5, 10, 'back'),
      );
    }
  }

  if (panelName.toLowerCase().includes('drawer')) {
    addHardware(
      'drawer',
      `${options.hardware} drawer connector`,
      2,
      'Use drawer-system drilling template.',
    );
    machining.push(
      drill('Drawer front connector', 80, width / 2, 5, 12, 'back'),
      drill(
        'Drawer front connector',
        Math.max(80, length - 80),
        width / 2,
        5,
        12,
        'back',
      ),
    );
  }

  if (options.construction === 'frame' && (isSide || isTopBottom)) {
    addHardware(
      'frame',
      'Frame joint screw',
      4,
      'Frame-work joint; confirm screw specification with workshop.',
    );
  }

  if (itemKey === 'kitchen_base' && isSide) {
    addHardware(
      'screw',
      'Wall/carcass screw',
      2,
      'Kitchen base fixing allowance.',
    );
  }

  const panelGrooveRule = panelCode
    ? panelTemplateRule(options.panelGrooveRules, itemKey, panelCode)
    : undefined;
  if (panelGrooveRule) {
    if (panelGrooveRule.enabled) {
      const alongX = panelGrooveRule.direction === 'X';
      machining.push({
        type: 'groove',
        operation: 'Panel groove',
        face: panelGrooveRule.surface === 'A' ? 'inside' : 'outside',
        surface: panelGrooveRule.surface,
        grooveAxis: panelGrooveRule.direction,
        x: alongX ? panelGrooveRule.startOffset : panelGrooveRule.position,
        y: alongX ? panelGrooveRule.position : panelGrooveRule.startOffset,
        depth: panelGrooveRule.depth,
        grooveWidth: panelGrooveRule.grooveWidth,
        length: Math.max(
          0,
          (alongX ? length : width) -
            panelGrooveRule.startOffset -
            panelGrooveRule.endOffset,
        ),
        tool: `${panelGrooveRule.grooveWidth} mm router`,
        notes:
          'Position and end offsets are measured in mm from the marked zero corner on the selected face.',
      });
    }
  } else if (options.groovePreset !== 'none') {
    const grooveLength = Math.max(0, length - 2 * options.grooveOffset);
    const faces =
      options.groovePreset === 'groove-2side'
        ? (['back', 'front'] as const)
        : options.groovePreset === 'groove-side'
          ? (['left'] as const)
          : (['back'] as const);
    for (const face of faces) {
      machining.push({
        type: 'groove',
        operation:
          options.groovePreset === 'half-groove' ? 'Half groove' : 'Groove',
        face,
        x: Math.round(options.grooveOffset),
        y: Math.round(width / 2),
        depth: options.grooveDepth,
        grooveWidth: options.grooveWidth,
        length: Math.round(grooveLength),
        tool: `${options.grooveWidth} mm router`,
        notes:
          'Legacy company default groove. Confirm the groove side, width and depth against the workshop drawing.',
      });
    }
  }

  const configuredHoleRules = panelCode
    ? panelTemplateRule(options.panelHoleRules, itemKey, panelCode)
    : undefined;
  if (configuredHoleRules !== undefined) {
    const fittingDetails: Record<
      PanelHoleRule['fitting'],
      { label: string; hardwareType: HardwareInstruction['type'] }
    > = {
      screw: { label: 'Screw fitting', hardwareType: 'screw' },
      dowel: { label: 'Wood dowel', hardwareType: 'dowel' },
      minifix: { label: 'Minifix fitting', hardwareType: 'minifix' },
      hinge: { label: 'Hinge', hardwareType: 'hinge' },
      shelf_pin: { label: 'Shelf pin', hardwareType: 'shelf_pin' },
      other: { label: 'Other fitting', hardwareType: 'screw' },
    };
    const configuredOperations = configuredHoleRules.flatMap((rule) => {
      const count = Math.max(0, Math.min(1000, Math.round(rule.quantity)));
      const fitting = fittingDetails[rule.fitting];
      return Array.from({ length: count }, (_, index) => {
        const alongEdge = rule.startOffset + index * rule.spacing;
        let x = alongEdge;
        let y = rule.offsetFromEdge;
        if (rule.edge === 'bottom') {
          y =
            rule.surface === 'A'
              ? width - rule.offsetFromEdge
              : rule.offsetFromEdge;
        } else if (rule.edge === 'top') {
          y =
            rule.surface === 'A'
              ? rule.offsetFromEdge
              : width - rule.offsetFromEdge;
        } else if (rule.edge === 'left') {
          x = rule.offsetFromEdge;
          y = alongEdge;
        } else if (rule.edge === 'right') {
          x = length - rule.offsetFromEdge;
          y = alongEdge;
        }
        return drill(
          fitting.label + ' hole',
          x,
          y,
          rule.diameter,
          rule.depth,
          rule.surface === 'A' ? 'inside' : 'outside',
          'Measured from the marked corner along the selected panel edge.',
        );
      }).map((operation, index) => ({
        ...operation,
        surface: rule.surface,
        referenceEdge: rule.edge,
        notes:
          'Hole ' +
          (index + 1) +
          ' of ' +
          count +
          ' · ' +
          rule.startOffset +
          ' mm from the marked corner · ' +
          rule.spacing +
          ' mm spacing · ' +
          rule.offsetFromEdge +
          ' mm in from ' +
          rule.edge +
          '.',
      }));
    });
    const configuredHardware = configuredHoleRules
      .filter((rule) => rule.quantity > 0)
      .map((rule) => ({
        type: fittingDetails[rule.fitting].hardwareType,
        name: fittingDetails[rule.fitting].label,
        quantity: Math.round(rule.quantity),
        notes: 'Configured in Cutlist Settings for this panel template.',
      }));
    const retainedGrooves = machining.filter(
      (operation) =>
        operation.type === 'groove' &&
        (options.includeMachining || operation.operation === 'Panel groove'),
    );
    machining.splice(
      0,
      machining.length,
      ...configuredOperations,
      ...retainedGrooves,
    );
    hardwareItems.splice(0, hardwareItems.length, ...configuredHardware);
  } else if (panelGrooveRule && !options.includeMachining) {
    const retainedGrooves = machining.filter(
      (operation) =>
        operation.type === 'groove' && operation.operation === 'Panel groove',
    );
    machining.splice(0, machining.length, ...retainedGrooves);
  }

  return {
    hardwareItems,
    machining:
      options.includeMachining ||
      configuredHoleRules !== undefined ||
      Boolean(panelGrooveRule)
        ? machining
        : [],
  };
}
