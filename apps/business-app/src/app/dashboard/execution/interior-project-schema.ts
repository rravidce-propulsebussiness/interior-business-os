import { z } from 'zod';
import type { InteriorDraft } from './interior-project';
import {
  DEFAULT_CUTLIST_OPTIONS,
  type CutlistBuildOptions,
  type CutlistPanel,
} from './interior-cutlist';
const text = z.string().max(2000);
const number = z.number().finite().min(0).max(100000);
const optionFields = Object.fromEntries(
  Object.entries(DEFAULT_CUTLIST_OPTIONS).map(([key, value]) => [
    key,
    typeof value === 'number'
      ? key === 'minifixCamEndOffset' ||
        key === 'minifixCamSideOffset' ||
        key === 'dowelDiameter' ||
        key === 'dowelDepth' ||
        key === 'dowelEndOffset'
        ? number.default(value)
        : number
      : typeof value === 'boolean'
        ? key === 'includeMachining' ||
          key === 'edgeBandThicknessAffectsCutSize'
          ? z.boolean().default(false)
          : z.boolean()
        : typeof value === 'string'
          ? text
          : key === 'laminateLibrary'
            ? z.array(text).max(1000)
            : key === 'shelfVerticalHeights'
              ? z.array(number).max(1000)
              : key === 'panelGrainRules'
                ? z.record(
                    z.string().max(100),
                    z.enum(['any', 'length', 'width', 'free']),
                  )
                : key === 'panelEdgeBandingRules'
                  ? z
                      .record(
                        z.string().max(100),
                        z
                          .object({
                            L1: z.object({
                              material: text,
                              thickness: number.optional(),
                            }),
                            L2: z.object({
                              material: text,
                              thickness: number.optional(),
                            }),
                            W1: z.object({
                              material: text,
                              thickness: number.optional(),
                            }),
                            W2: z.object({
                              material: text,
                              thickness: number.optional(),
                            }),
                          })
                          .strict(),
                      )
                      .default({})
                  : key === 'panelGrooveRules'
                    ? z
                        .record(
                          z.string().max(100),
                          z
                            .object({
                              enabled: z.boolean(),
                              surface: z.enum(['A', 'B']),
                              direction: z.enum(['X', 'Y']),
                              position: number,
                              startOffset: number,
                              endOffset: number,
                              grooveWidth: number,
                              depth: number,
                            })
                            .strict(),
                        )
                        .default({})
                    : key === 'panelClearanceRules'
                      ? z.record(
                          z.string().max(100),
                          z
                            .array(
                              z.object({
                                name: text,
                                L: number,
                                W: number,
                                Lply: number,
                                Wply: number,
                                Ledge: number.default(0),
                                Wedge: number.default(0),
                              }),
                            )
                            .max(100),
                        )
                      : key === 'panelHoleRules'
                        ? z
                            .record(
                              z.string().max(100),
                              z
                                .array(
                                  z
                                    .object({
                                      fitting: z.enum([
                                        'screw',
                                        'dowel',
                                        'minifix',
                                        'hinge',
                                        'shelf_pin',
                                        'other',
                                      ]),
                                      quantity: z
                                        .number()
                                        .finite()
                                        .int()
                                        .min(0)
                                        .max(1000),
                                      edge: z.enum([
                                        'top',
                                        'bottom',
                                        'left',
                                        'right',
                                      ]),
                                      surface: z.enum(['A', 'B']),
                                      startOffset: number,
                                      spacing: number,
                                      offsetFromEdge: number,
                                      diameter: number,
                                      depth: number,
                                    })
                                    .strict(),
                                )
                                .max(100),
                            )
                            .default({})
                        : // Per-side maps hold numbers (clearances) or material
                          // names (edgeBandingSideMaterials); each field keeps
                          // the type of its default.
                          z.object(
                            Object.fromEntries(
                              Object.entries(value).map(
                                ([field, fieldValue]) => [
                                  field,
                                  typeof fieldValue === 'string'
                                    ? text
                                    : number,
                                ],
                              ),
                            ),
                          ),
  ]),
);
export const interiorOptionsSchema = z
  .object(optionFields)
  .strict() as unknown as z.ZodType<CutlistBuildOptions>;
const hardware = z.object({
  type: z.enum([
    'minifix',
    'dowel',
    'hinge',
    'drawer',
    'screw',
    'shelf_pin',
    'frame',
  ]),
  name: text,
  quantity: number,
  notes: text,
});
const machining = z.object({
  type: z.enum(['drill', 'groove', 'routing']),
  operation: text,
  face: z.enum([
    'front',
    'back',
    'left',
    'right',
    'top',
    'bottom',
    'inside',
    'outside',
    'edge',
  ]),
  x: number,
  y: number,
  diameter: number.optional(),
  depth: number.optional(),
  length: number.optional(),
  tool: text.optional(),
  referenceEdge: text.optional(),
  surface: z.enum(['A', 'B', 'L1', 'L2', 'W1', 'W2']).optional(),
  grooveWidth: number.optional(),
  grooveAxis: z.enum(['X', 'Y']).optional(),
  notes: text.optional(),
});
export const interiorPanelSchema = z.object({
  id: text,
  item: text,
  panel: text,
  code: text,
  length: number.positive(),
  width: number.positive(),
  quantity: z.number().int().min(1).max(10000),
  material: text,
  thickness: number,
  edge: text,
  edgeBanding: z
    .record(
      z.enum(['L1', 'L2', 'W1', 'W2']),
      z.object({
        material: text,
        thickness: number,
        code: text.optional(),
        dimension: number.optional(),
      }),
    )
    .optional(),
  fitMode: z.enum(['inner-to-inner', 'outer-to-outer']).optional(),
  grain: z.enum(['length', 'width', 'free', 'none']),
  innerLaminate: text,
  innerLaminateThickness: number,
  outerLaminate: text,
  outerLaminateThickness: number,
  laminateApplication: z.enum(['pre-cut', 'post-cut']),
  matchLaminateSides: z.boolean(),
  backingThickness: number,
  construction: z.enum(['box', 'frame']),
  hardware: text,
  finish: text,
  doorCount: number,
  hardwareItems: z.array(hardware).max(1000),
  machining: z.array(machining).max(1000),
  machiningReviewed: z.boolean().optional(),
}) as unknown as z.ZodType<CutlistPanel>;

export const interiorDraftSchema = z
  .object({
    projectName: z.string().trim().min(1).max(200),
    selectedProjectId: z.union([
      z.literal(''),
      z.uuid(),
      z.string().regex(/^lead:[0-9a-f-]{36}$/),
    ]),
    customerName: text,
    leadName: text,
    projectCode: text,
    contactPhone: z.string().max(50),
    siteAddress: text,
    panels: z.array(interiorPanelSchema).max(5000),
    buildOptions: interiorOptionsSchema,
    boardKey: z
      .enum(['2440x1220', '1830x1220', '3050x1220', '2800x2070'])
      .or(z.string().regex(/^\d{3,4}x\d{3,4}$/)),
    allowRotation: z.boolean(),
  })
  .strict();

/** A blocked or damaged browser cache must never replace a saved project. */
export function recoverInteriorDraft(
  read: () => string | null,
  fallback?: InteriorDraft,
) {
  try {
    const raw = read();
    if (!raw) return fallback;
    const parsed = interiorDraftSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}
