import { describe, expect, it } from 'vitest';
import {
  interiorDraftSchema,
  recoverInteriorDraft,
} from './interior-project-schema';
import {
  DEFAULT_CUTLIST_OPTIONS,
  CUTLIST_ITEMS,
  cutlistPanels,
} from './interior-cutlist';
const draft = {
  projectName: 'Kitchen project',
  selectedProjectId: '',
  customerName: '',
  leadName: '',
  projectCode: '',
  contactPhone: '',
  siteAddress: '',
  panels: [],
  buildOptions: DEFAULT_CUTLIST_OPTIONS,
  boardKey: '2440x1220',
  allowRotation: true,
};
describe('saved cutlist documents', () => {
  it('saves and restores generated panels without losing manufacturing or layout settings', () => {
    const panels = cutlistPanels(
      CUTLIST_ITEMS[0]!,
      { width: 1200, height: 2100, depth: 600 },
      1,
    );
    const document = { ...draft, panels, allowRotation: false };
    expect(
      interiorDraftSchema.parse(JSON.parse(JSON.stringify(document))),
    ).toEqual(document);
  });
  it('rejects invalid dimensions and non-finite settings', () => {
    expect(
      interiorDraftSchema.safeParse({
        ...draft,
        buildOptions: { ...DEFAULT_CUTLIST_OPTIONS, sawKerf: NaN },
      }).success,
    ).toBe(false);
    const panel = cutlistPanels(
      CUTLIST_ITEMS[0]!,
      { width: 1200, height: 2100, depth: 600 },
      1,
    )[0]!;
    expect(
      interiorDraftSchema.safeParse({
        ...draft,
        panels: [{ ...panel, length: -1 }],
      }).success,
    ).toBe(false);
  });
  it('does not accept a caller-supplied tenant or malformed source', () => {
    expect(
      interiorDraftSchema.safeParse({ ...draft, organization_id: 'other' })
        .success,
    ).toBe(false);
    expect(
      interiorDraftSchema.safeParse({
        ...draft,
        selectedProjectId: 'lead:other-company',
      }).success,
    ).toBe(false);
  });
});

describe('recovery drafts', () => {
  it('restores legacy project drafts with machining off by default', () => {
    const legacyOptions = Object.fromEntries(
      Object.entries(DEFAULT_CUTLIST_OPTIONS).filter(
        ([key]) =>
          ![
            'includeMachining',
            'edgeBandThicknessAffectsCutSize',
            'panelEdgeBandingRules',
            'panelGrooveRules',
            'dowelDiameter',
            'dowelDepth',
            'dowelEndOffset',
            'minifixCamEndOffset',
            'minifixCamSideOffset',
          ].includes(key),
      ),
    );
    const recovered = recoverInteriorDraft(() =>
      JSON.stringify({
        ...draft,
        buildOptions: legacyOptions,
      }),
    );
    expect(recovered?.buildOptions.includeMachining).toBe(false);
    expect(recovered?.buildOptions.edgeBandThicknessAffectsCutSize).toBe(false);
    expect(recovered?.buildOptions.panelEdgeBandingRules).toEqual({});
    expect(recovered?.buildOptions.panelGrooveRules).toEqual({});
    expect(recovered?.buildOptions.dowelDiameter).toBe(8);
  });
  it('retains the database project when browser storage is unavailable', () => {
    expect(
      recoverInteriorDraft(() => {
        throw new Error('Storage denied');
      }, draft),
    ).toEqual(draft);
  });
  it('ignores corrupt and incomplete cached documents', () => {
    expect(recoverInteriorDraft(() => '{broken', draft)).toEqual(draft);
    expect(recoverInteriorDraft(() => '{}', draft)).toEqual(draft);
  });
});
