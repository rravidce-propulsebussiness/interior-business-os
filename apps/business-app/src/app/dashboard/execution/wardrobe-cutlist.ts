import {
  createCutlistPanel,
  cutlistDrawerPanels,
  cutlistPanels,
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
  fit: CutlistBuildOptions['panelFitMode'];
  opening: 'hinged' | 'sliding';
  doorType: 'Laminate' | 'Glass' | 'PU';
  doors: number;
  glassThickness: number;
  ply: number;
  backing: number;
  inner: string;
  outer: string;
  carcassEdge: number;
  shutterInner: string;
  shutterOuter: string;
  shutterEdge: number;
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
    fit: options.panelFitMode,
    opening: 'hinged',
    doorType: 'Laminate',
    doors: 2,
    glassThickness: 6,
    ply: options.plyThickness,
    backing: options.backPanelThickness,
    inner: options.innerLaminate,
    outer: options.outerLaminate,
    carcassEdge: options.edgeBandThickness,
    shutterInner: options.shutterFinishSeparate
      ? options.shutterLaminateIn
      : options.innerLaminate,
    shutterOuter: options.shutterFinishSeparate
      ? options.shutterLaminateOut
      : options.outerLaminate,
    shutterEdge: options.shutterEdgeBandThickness,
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

const edgeSides = (material: string) => ({
  L1: material,
  L2: material,
  W1: material,
  W2: material,
});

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
    panelFitMode: entry.fit,
    construction: 'box',
    plyThickness: entry.ply,
    backingThickness: entry.backing,
    backPanelThickness: entry.backing,
    innerLaminate: entry.inner,
    outerLaminate: entry.outer,
    matchLaminateSides: false,
    edgeBandingMaterial: entry.outer,
    edgeBandingSideMaterials: edgeSides(entry.outer),
    edgeBandingPreset: entry.carcassEdge ? defaults.edgeBandingPreset : 'none',
    edgeBandThickness: entry.carcassEdge,
    shutterFinishSeparate: true,
    shutterLaminateIn: entry.shutterInner,
    shutterLaminateOut: entry.shutterOuter,
    shutterEdgeBandThickness: entry.shutterEdge,
    shutterEdgeBandMaterial: entry.shutterOuter,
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
    item, dimensions, entry.quantity, carcass,
    entry.doorType === 'Glass' ? entry.glassThickness : undefined,
  ).map(
    (panel) => {
      if (!/^WR-(COR-)?SH-/.test(panel.code)) return panel;
      const noHinges =
        entry.opening === 'sliding' || entry.doorType === 'Glass';
      const glass = entry.doorType === 'Glass';
      const laminate = entry.doorType === 'Laminate';
      const trim = {
        ...carcass,
        matchLaminateSides: false,
        innerLaminate: laminate ? entry.shutterInner : '',
        outerLaminate: laminate ? entry.shutterOuter : '',
        innerLaminateThickness: laminate ? carcass.shutterLaminateThickness : 0,
        outerLaminateThickness: laminate ? carcass.shutterLaminateThickness : 0,
        edgeBandThickness: entry.shutterEdge,
        edgeBandingMaterial: entry.shutterOuter,
        edgeBandingSideMaterials: edgeSides(entry.shutterOuter),
        edgeBandingPreset:
          laminate && entry.shutterEdge
            ? ('all' as const)
            : glass
              ? ('all' as const)
              : ('none' as const),
        panelClearanceRules: {},
      };
      const finish = createCutlistPanel(
        item,
        'Finish',
        panel.code,
        panel.length,
        panel.width,
        1,
        1,
        trim,
        glass
          ? 'Polished edge'
          : laminate
            ? '0.8 mm edge band'
            : 'No edge band',
      );
      return {
        ...panel,
        panel: `${entry.doorType} ${panel.panel.toLowerCase()}`,
        finish: entry.doorType,
        innerLaminate: finish.innerLaminate,
        outerLaminate: finish.outerLaminate,
        innerLaminateThickness: finish.innerLaminateThickness,
        outerLaminateThickness: finish.outerLaminateThickness,
        edge: finish.edge,
        edgeBanding: finish.edgeBanding,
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
    },
  );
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
              (op) => !/minifix|shelf pin/i.test(op.operation),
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
        innerLaminate: entry.outer,
        innerLaminateThickness: carcass.outerLaminateThickness,
        groovePreset: 'none',
      },
    ),
    panel: `${position} skirting`,
  }));
  const fillerRows = entry.fillers.map((filler, index) => {
    const shutterFinish = entry.doorType === 'Laminate';
    const material = shutterFinish ? entry.shutterOuter : entry.outer;
    const thickness = shutterFinish ? entry.shutterEdge : entry.carcassEdge;
    const laminateThickness = shutterFinish
      ? carcass.shutterLaminateThickness
      : carcass.outerLaminateThickness;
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
        edgeBandingSideMaterials: edgeSides(material),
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
