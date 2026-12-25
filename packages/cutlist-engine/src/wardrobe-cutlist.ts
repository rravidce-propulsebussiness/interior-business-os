import {
  createCutlistPanel,
  cutlistDrawerPanels,
  cutlistPanels,
  edgeBandingDetails,
  edgeDetail,
  type CutlistBuildOptions,
  type CutlistItem,
  type CutlistPanel,
} from './interior-cutlist';

export type WardrobeShelf = {
  kind: 'loose' | 'fixed';
  bay: 'Full span' | 'Left' | 'Right' | 'Centre';
  height: number;
  width: number;
  depth: number;
};

export type WardrobeFiller = {
  position: 'Left' | 'Right' | 'Top' | 'Centre';
  height: number;
  width: number;
  quantity: number;
};

export type WardrobeEntry = {
  width: number;
  height: number;
  depth: number;
  quantity: number;
  shape: 'straight' | 'corner';
  cornerLeftWidth: number;
  cornerRightWidth: number;
  cornerReturnDepth: number;
  cornerPostWidth: number;
  opening: 'hinged' | 'sliding';
  doorType: 'Laminate' | 'Glass' | 'PU';
  doors: number;
  glassThickness: number;
  shelves: WardrobeShelf[];
  drawerType: 'none' | 'full' | 'half';
  drawers: number;
  drawerHeight: number;
  skirting: 'none' | 'front' | 'one-side' | 'both-sides';
  skirtingSide: 'Left' | 'Right';
  skirtingHeight: number;
  skirtingLength: number;
  fillers: WardrobeFiller[];
};

export function wardrobeDefaults(
  item: CutlistItem,
  options: CutlistBuildOptions,
): WardrobeEntry {
  return {
    ...item.defaults,
    quantity: 1,
    shape: 'straight',
    cornerLeftWidth: options.cornerLeftWidth,
    cornerRightWidth: options.cornerRightWidth,
    cornerReturnDepth: options.cornerReturnDepth,
    cornerPostWidth: options.cornerPostWidth,
    opening: 'hinged',
    doorType: 'Laminate',
    doors: 2,
    glassThickness: 6,
    shelves: [],
    drawerType: 'none',
    drawers: 1,
    drawerHeight: options.drawerHeight,
    skirting: 'none',
    skirtingSide: 'Left',
    skirtingHeight: options.skirtingHeight,
    skirtingLength: 0,
    fillers: [],
  };
}

export function generateWardrobePanels(
  item: CutlistItem,
  entry: WardrobeEntry,
  defaults: CutlistBuildOptions,
): CutlistPanel[] {
  const dimensions = {
    width: entry.width,
    height: entry.height,
    depth: entry.depth,
  };
  const carcass = {
    ...defaults,
    unitVariant: entry.shape === 'corner' ? 'corner' : 'standard',
    cornerLeftWidth: entry.cornerLeftWidth,
    cornerRightWidth: entry.cornerRightWidth,
    cornerReturnDepth: entry.cornerReturnDepth,
    cornerPostWidth: entry.cornerPostWidth,
    cornerShutterCount: entry.doors,
    construction: 'box',
    shutterSide: 'none',
    shutterCount: entry.doors,
    shutterRowCount: 1,
    doorCount: entry.doors,
    doorStyle: entry.opening,
    slidingDoorCount: entry.doors === 3 ? 3 : 2,
    centerVerticalCount: 0,
    tieCount: 0,
    drawerCount: 0,
    fullDrawerCount: entry.drawerType === 'full' ? entry.drawers : 0,
    halfDrawerCount: entry.drawerType === 'half' ? entry.drawers : 0,
    drawerHeight: entry.drawerHeight,
    drawerDummyCount: 0,
    finish: 'Laminate',
  } satisfies CutlistBuildOptions;

  const sheets = cutlistPanels(
    item,
    dimensions,
    entry.quantity,
    carcass,
    entry.doorType === 'Glass' ? entry.glassThickness : undefined,
  ).map((panel) => {
    if (!/^WR-(COR-)?SH-/.test(panel.code)) return panel;
    const noHinges = entry.opening === 'sliding' || entry.doorType === 'Glass';
    const glass = entry.doorType === 'Glass';
    const laminate = entry.doorType === 'Laminate';
    const shutterFinish = carcass.shutterFinishSeparate
      ? {
          innerLaminate: carcass.shutterLaminateIn,
          outerLaminate: carcass.shutterLaminateOut,
          innerLaminateThickness: carcass.shutterLaminateThickness,
          outerLaminateThickness: carcass.shutterLaminateThickness,
        }
      : carcass;
    const edgeBandThickness = laminate
      ? (carcass.shutterEdgeBandThicknessOverride ?? carcass.edgeBandThickness)
      : carcass.edgeBandThickness;
    const trim = {
      ...carcass,
      innerLaminate: laminate ? shutterFinish.innerLaminate : '',
      outerLaminate: laminate ? shutterFinish.outerLaminate : '',
      innerLaminateThickness: laminate
        ? shutterFinish.innerLaminateThickness
        : 0,
      outerLaminateThickness: laminate
        ? shutterFinish.outerLaminateThickness
        : 0,
      edgeBandThickness,
      edgeBandingMaterial: shutterFinish.outerLaminate,
      matchLaminateSides: false,
      shutterFinishSeparate: false,
      edgeBandingPreset:
        laminate && edgeBandThickness
          ? ('all' as const)
          : glass
            ? ('all' as const)
            : ('none' as const),
    };
    const edge = glass
      ? 'Polished edge'
      : laminate
        ? 'Edge band'
        : 'No edge band';
    return {
      ...panel,
      panel: `${entry.doorType} ${panel.panel.toLowerCase()}`,
      finish: entry.doorType,
      innerLaminate: trim.innerLaminate,
      outerLaminate: trim.outerLaminate,
      innerLaminateThickness: trim.innerLaminateThickness,
      outerLaminateThickness: trim.outerLaminateThickness,
      edge: edgeDetail(
        item.key,
        panel.code,
        'Finish',
        edge,
        trim,
        panel.length,
        panel.width,
      ),
      edgeBanding: edgeBandingDetails(
        item.key,
        panel.code,
        'Finish',
        edge,
        trim,
        panel.length,
        panel.width,
      ),
      material: glass ? `${entry.glassThickness} mm glass` : panel.material,
      thickness: glass ? entry.glassThickness : panel.thickness,
      grain: glass ? ('none' as const) : panel.grain,
      hardware: glass ? 'Confirm glass system with supplier' : panel.hardware,
      hardwareItems: noHinges
        ? panel.hardwareItems.filter((op) => op.type !== 'hinge')
        : panel.hardwareItems,
      machining: glass
        ? []
        : noHinges
          ? panel.machining.filter(
              (op) => !op.operation.toLowerCase().includes('hinge'),
            )
          : panel.machining,
    };
  });
  const shelfRows = entry.shelves.map((shelf, index): CutlistPanel => {
    const title = shelf.kind === 'fixed' ? 'Fixed shelf' : 'Loose shelf';
    const panel = createCutlistPanel(
      item,
      title,
      `WR-SF-${shelf.kind === 'fixed' ? 'F' : 'L'}-${index + 1}`,
      shelf.width,
      shelf.depth,
      1,
      entry.quantity,
      carcass,
    );
    // Loose shelves use supports. Hole positions on the cabinet sides depend on
    // the actual fitting and bay, so the shelf itself gets no automatic bores.
    return {
      ...panel,
      panel: `${title} · ${shelf.bay} · ${shelf.height} mm from bottom`,
      hardwareItems:
        shelf.kind === 'fixed'
          ? panel.hardwareItems.filter((op) => op.type !== 'shelf_pin')
          : [
              {
                type: 'shelf_pin',
                name: 'Shelf support',
                quantity: 4,
                notes: `Place supports in the ${shelf.bay.toLowerCase()} bay at ${shelf.height} mm above the cabinet bottom. Check the support fitting before drilling the cabinet.`,
              },
            ],
      machining:
        shelf.kind === 'fixed'
          ? panel.machining.filter((op) => !op.operation.includes('Shelf pin'))
          : panel.machining.filter(
              (op) => !/minifix|dowel|shelf pin/i.test(op.operation),
            ),
    };
  });
  const skirtingRows = (
    entry.skirting === 'none'
      ? []
      : [
          { position: 'Front', length: entry.skirtingLength || entry.width },
          ...(entry.skirting === 'front'
            ? []
            : (entry.skirting === 'both-sides'
                ? ['Left', 'Right']
                : [entry.skirtingSide]
              ).map((position) => ({ position, length: entry.depth }))),
        ]
  ).map(({ position, length }) => ({
    ...createCutlistPanel(
      item,
      'Skirting',
      `WR-SKIRT-${position[0]}`,
      length,
      entry.skirtingHeight,
      1,
      entry.quantity,
      {
        ...carcass,
        innerLaminate: carcass.outerLaminate,
        innerLaminateThickness: carcass.outerLaminateThickness,
        groovePreset: 'none',
      },
    ),
    panel: `${position} skirting`,
  }));
  const fillerRows = entry.fillers.map((filler, index) => {
    const material = carcass.outerLaminate;
    const thickness = carcass.edgeBandThickness;
    const laminateThickness = carcass.outerLaminateThickness;
    const isTop = filler.position === 'Top';
    const panel = createCutlistPanel(
      item,
      'Filler',
      `WR-FILL-${filler.position.toUpperCase()}-${index + 1}`,
      isTop ? filler.width : filler.height,
      isTop ? filler.height : filler.width,
      filler.quantity,
      entry.quantity,
      {
        ...carcass,
        innerLaminate: material,
        outerLaminate: material,
        innerLaminateThickness: laminateThickness,
        outerLaminateThickness: laminateThickness,
        edgeBandingMaterial: material,
        edgeBandThickness: thickness,
        edgeBandingPreset: thickness ? 'all' : 'none',
        groovePreset: 'none',
      },
    );
    return { ...panel, panel: `${filler.position} filler` };
  });
  const drawerRows = cutlistDrawerPanels(
    item,
    dimensions,
    entry.quantity,
    carcass,
  ).map((panel) => {
    const isFront = panel.code.endsWith('-FRONT');
    const isBoxWall = /-(FRONT|BACK|SIDE)$/.test(panel.code);
    return {
      ...panel,
      hardwareItems: isFront
        ? panel.hardwareItems.filter((entry) => entry.type === 'drawer')
        : [],
      // The drawer uses the runner template. Keep configured grooves on box
      // walls, and keep carcass Minifix drilling off drawer parts.
      machining: isBoxWall
        ? panel.machining.filter((operation) => operation.type === 'groove')
        : [],
    };
  });
  return [
    ...sheets,
    ...shelfRows,
    ...drawerRows,
    ...skirtingRows,
    ...fillerRows,
  ];
}
