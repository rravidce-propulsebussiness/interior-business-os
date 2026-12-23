import type { PhoneRow } from '../phone-editor';
import type { InteriorDraft } from './interior-project';
import { z } from 'zod';
import {
  interiorDraftSchema,
  interiorOptionsSchema,
  interiorPanelSchema,
} from './interior-project-schema';
import {
  CUTLIST_ITEMS,
  type CutlistBuildOptions,
  type UnitFinish,
} from './interior-cutlist';
import type { WardrobeEntry } from './wardrobe-cutlist';

const dimension = z.number().finite().min(0).max(100000);
const laminate = z.string().max(2000).optional();
const unitFinish = z.object({
  innerLaminate: laminate,
  outerLaminate: laminate,
  shutterLaminateIn: laminate,
  shutterLaminateOut: laminate,
  edgeBandThickness: dimension.optional(),
  shutterEdgeBandThickness: dimension.optional(),
}) as z.ZodType<UnitFinish>;
const wardrobeEntry = z.object({
  width: dimension,
  height: dimension,
  depth: dimension,
  quantity: dimension,
  shape: z.enum(['straight', 'corner']),
  cornerLeftWidth: dimension,
  cornerRightWidth: dimension,
  cornerReturnDepth: dimension,
  cornerPostWidth: dimension,
  opening: z.enum(['hinged', 'sliding']),
  doorType: z.enum(['Laminate', 'Glass', 'PU']),
  doors: dimension,
  glassThickness: dimension,
  shelves: z
    .array(
      z.object({
        kind: z.enum(['loose', 'fixed']),
        bay: z.enum(['Full span', 'Left', 'Right', 'Centre']),
        height: dimension,
        width: dimension,
        depth: dimension,
      }),
    )
    .max(5000),
  drawerType: z.enum(['none', 'full', 'half']),
  drawers: dimension,
  drawerHeight: dimension,
  skirting: z.enum(['none', 'front', 'one-side', 'both-sides']),
  skirtingSide: z.enum(['Left', 'Right']),
  skirtingHeight: dimension,
  skirtingLength: dimension,
  fillers: z
    .array(
      z.object({
        position: z.enum(['Left', 'Right', 'Top', 'Centre']),
        height: dimension,
        width: dimension,
        quantity: dimension,
      }),
    )
    .max(5000),
}) satisfies z.ZodType<WardrobeEntry>;
const controls = z.object({
  itemKey: z.string().transform((value) => {
    if (!value) return '' as const;
    const item = CUTLIST_ITEMS.find((entry) => entry.key === value);
    if (!item) throw Error('Unknown unit type');
    return item.key;
  }),
  width: dimension,
  height: dimension,
  depth: dimension,
  cabinetCount: dimension,
  unitFinish,
  unitDraft: z.array(interiorPanelSchema).max(5000),
  selectedDraftId: z.string().max(2000),
  draftSource: z.string().max(500000),
  unitPickerOpen: z.boolean(),
  singlePanelOpen: z.boolean(),
  wardrobe: z
    .object({
      entry: wardrobeEntry,
      finish: unitFinish,
      shelfType: z.enum(['none', 'loose', 'fixed']),
    })
    .optional(),
  singlePanel: z
    .object({
      name: z.string().max(160),
      length: z.string().max(40),
      width: z.string().max(40),
      quantity: z.string().max(40),
    })
    .optional(),
});
export type UnitControls = z.infer<typeof controls>;
export type WardrobeControls = NonNullable<UnitControls['wardrobe']>;
export { controls as cutlistUnitControlsSchema };

type Write = (update: (rows: PhoneRow[]) => void) => Promise<PhoneRow[]>;
const conflict = 'This cutlist changed. Reopen it to check saved changes.';

function defaultRows(rows: PhoneRow[]) {
  const copies = rows.filter((row) => row.kind === 'defaults');
  const drafts = copies.filter((row) => row.state === 'draft');
  if (drafts.length > 1 || drafts[0]?.recovery) throw Error(conflict);
  return { draft: drafts[0], stamp: JSON.stringify(copies) };
}

// Defaults are preparation only. Keep the existing wire shape so the explicit
// Settings review can still submit them through the canonical company writer.
// The whole defaults inventory is pinned: promoting or completing a different
// copy must not let an older editor silently replace a newer preparation.
export function openCutlistDefaults(
  rows: PhoneRow[],
  companyOptions: CutlistBuildOptions,
  write: Write,
) {
  const first = defaultRows(rows);
  const initial = interiorOptionsSchema.parse(
    first.draft?.input ?? companyOptions,
  );
  const key = first.draft?.key ?? crypto.randomUUID();
  let stamp = first.stamp;
  let tail: Promise<void> = Promise.resolve();
  return {
    initial,
    save: async (options: CutlistBuildOptions) => {
      // Parse before waiting so a caller cannot change an already requested save.
      const input = interiorOptionsSchema.parse(options);
      const run = tail.then(async () => {
        let next = '';
        await write((current) => {
          const latest = defaultRows(current);
          if (latest.stamp !== stamp) throw Error(conflict);
          const row: PhoneRow = {
            key,
            label: 'Cutlist settings',
            kind: 'defaults',
            state: 'draft',
            input: { ...input },
          };
          if (latest.draft) current[current.indexOf(latest.draft)] = row;
          else current.push(row);
          next = defaultRows(current).stamp;
        });
        stamp = next;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}

function select(rows: PhoneRow[], id: string) {
  const copies = rows.filter(
    (row) => row.kind === 'cutlist' && row.input.cutlistParent === id,
  );
  const original = rows.find((row) => row.key === id);
  const copy = copies[0];
  if (
    copies.length > 1 ||
    (copy &&
      (copy.state !== 'draft' ||
        copy.recovery ||
        typeof copy.input.editToken !== 'string')) ||
    (original && (original.kind !== 'cutlist' || original.recovery))
  )
    throw Error(conflict);
  return {
    original,
    copy,
    stamp: JSON.stringify([
      original?.state,
      original?.input,
      copy?.input.editToken,
    ]),
  };
}

// Keep a single independent draft beside the last submitted operation. EditorStore
// also compares the encrypted queue version before committing either transition.
export function openCutlistSession(
  id: string,
  version: number,
  rows: PhoneRow[],
  write: Write,
) {
  const first = select(rows, id);
  const parent = first.original;
  const source = first.copy ?? (parent?.state === 'done' ? undefined : parent);
  const initial = source
    ? interiorDraftSchema.parse(source.input.document)
    : null;
  const initialControls = controls.optional().parse(first.copy?.input.controls);
  let stamp = first.stamp;
  let tail: Promise<void> = Promise.resolve();
  const base =
    first.copy?.input.version ??
    (parent?.state === 'done' ? version : parent?.input.version) ??
    version;
  const stale =
    base !== version ||
    !!(
      parent &&
      (parent.state === 'done'
        ? Number(parent.input.version) > version
        : parent.input.version !== version)
    );
  function persist(
    document: InteriorDraft,
    submit: boolean,
    editor?: UnitControls,
  ) {
    const run = tail.then(async () => {
      if (stale) throw Error(conflict);
      const validated = interiorDraftSchema.parse(document);
      let next = '';
      let queued = false;
      await write((current) => {
        const { stamp: latest, original, copy } = select(current, id);
        if (stamp !== latest) throw Error(conflict);
        // A pending request can be in flight even before its receipt arrives.
        // Keep subsequent edits separate until the saved version is reviewed.
        if (submit && original?.state !== 'pending') {
          if (original && original.state !== 'done') throw Error(conflict);
          queued = true;
          const row: PhoneRow = {
            kind: 'cutlist',
            key: id,
            state: 'pending',
            label: validated.projectName,
            input: { id, version, document: validated },
          };
          if (copy && !copy.input.controls)
            current.splice(current.indexOf(copy), 1);
          if (original) current[current.indexOf(original)] = row;
          else current.push(row);
        } else {
          const row: PhoneRow = {
            kind: 'cutlist',
            key: copy?.key ?? crypto.randomUUID(),
            state: 'draft',
            label: validated.projectName,
            input: {
              cutlistParent: id,
              controls: submit
                ? copy?.input.controls
                : controls.optional().parse(editor),
              version,
              editToken: crypto.randomUUID(),
              document: validated,
            },
          };
          if (copy) current[current.indexOf(copy)] = row;
          else current.push(row);
        }
        next = select(current, id).stamp;
      });
      stamp = next;
      return queued;
    });
    tail = run.then(
      () => {},
      () => {},
    );
    return run;
  }
  return {
    initial,
    initialControls,
    stale,
    save: async (document: InteriorDraft, editor?: UnitControls) => {
      await persist(document, false, editor);
    },
    submit: (document: InteriorDraft) => persist(document, true),
  };
}

type Setup = {
  choice: string;
  name: string;
  customer: string;
  address: string;
};

function setupRow(rows: PhoneRow[], source: string) {
  const matches = rows.filter(
    (r) => r.kind === 'cutlist' && r.input.setupSource === source,
  );
  const row = matches[0];
  if (matches.length > 1 || (row && (row.recovery || row.state !== 'draft')))
    throw Error(conflict);
  return row;
}

export function openCutlistSetup(
  source: string,
  rows: PhoneRow[],
  write: Write,
) {
  const original = setupRow(rows, source);
  const key = original?.key ?? crypto.randomUUID();
  const initial = original?.input.setup as Setup | undefined;
  if (
    original &&
    (!initial ||
      typeof initial.choice !== 'string' ||
      typeof initial.name !== 'string' ||
      typeof initial.customer !== 'string' ||
      typeof initial.address !== 'string' ||
      initial.name.length > 200 ||
      initial.customer.length > 200 ||
      initial.address.length > 2000)
  )
    throw Error(conflict);
  let token = original?.input.editToken;
  if (original && typeof token !== 'string') throw Error(conflict);
  let closed = false;
  let tail = Promise.resolve();
  function commit(row: PhoneRow) {
    const run = tail.then(async () => {
      if (closed) throw Error(conflict);
      await write((current) => {
        const existing = setupRow(current, source);
        if (
          existing?.input.editToken !== token ||
          (existing && existing.key !== key)
        )
          throw Error(conflict);
        if (existing) current[current.indexOf(existing)] = row;
        else current.push(row);
      });
      token = row.input.editToken;
      closed = row.state === 'pending';
    });
    tail = run.catch(() => {});
    return run;
  }
  return {
    initial,
    save: (setup: Setup) =>
      commit({
        kind: 'cutlist',
        key,
        state: 'draft',
        label: setup.name || 'New interior project',
        input: { setupSource: source, setup, editToken: crypto.randomUUID() },
      }),
    create: async (document: InteriorDraft) => {
      const validated = interiorDraftSchema.parse(document);
      await commit({
        kind: 'cutlist',
        key,
        state: 'pending',
        label: validated.projectName,
        input: { document: validated },
      });
      return key;
    },
  };
}
