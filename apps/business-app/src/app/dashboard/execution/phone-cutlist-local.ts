import { z } from 'zod';
import type { PhoneRow } from '../phone-editor';
import type { InteriorDraft } from './interior-project';
import { interiorDraftSchema } from './interior-project-schema';
import {
  cutlistUnitControlsSchema,
  type UnitControls,
} from './phone-cutlist-session';

type Write = (update: (rows: PhoneRow[]) => void) => Promise<PhoneRow[]>;
export type CutlistPromotion = {
  key: string;
  parent: string;
  editToken: string;
  remote: string;
  version: number;
};
type Promote = (input: CutlistPromotion) => Promise<{ remote: string }>;
const creationSchema = z.object({ document: interiorDraftSchema }).strict();
const childSchema = z
  .object({
    localCutlistParent: z.uuid(),
    creation: creationSchema,
    editToken: z.uuid(),
    document: interiorDraftSchema,
    controls: cutlistUnitControlsSchema.optional(),
  })
  .strict();
const receiptSchema = z
  .object({ id: z.uuid(), version: z.number().int().positive() })
  .strict();
const changed =
  'This phone cutlist changed. Keep the form open and review the saved copy before continuing.';

function selected(rows: PhoneRow[], id: string) {
  z.uuid().parse(id);
  const parents = rows.filter((row) => row.key === id);
  const children = rows.filter(
    (row) => row.kind === 'cutlist' && row.input.localCutlistParent === id,
  );
  const parent = parents[0];
  const child = children[0];
  if (
    parents.length !== 1 ||
    !parent ||
    parent.kind !== 'cutlist' ||
    parent.recovery ||
    parent.file ||
    children.length > 1 ||
    (child &&
      (child.state !== 'draft' ||
        child.recovery ||
        child.file ||
        child.remote ||
        child.key === id))
  )
    throw Error(changed);
  if (child) {
    z.uuid().parse(child.key);
    childSchema.parse(child.input);
  }
  let receipt: { remote: string; version: number } | null = null;
  if (parent.state === 'done') {
    const saved = receiptSchema.parse(parent.input);
    if (!child || parent.remote !== saved.id) throw Error(changed);
    receipt = { remote: saved.id, version: saved.version };
  } else {
    if (
      !['pending', 'sending', 'review'].includes(parent.state) ||
      parent.remote
    )
      throw Error(changed);
    creationSchema.parse(parent.input);
    if (
      child &&
      JSON.stringify(parent.input) !== JSON.stringify(child.input.creation)
    )
      throw Error(changed);
  }
  // Keep the original request unchanged, including legacy default omissions.
  // Parsing its document is for the editor; it must not rewrite the proof.
  const creation = structuredClone(child?.input.creation ?? parent.input) as {
    document: InteriorDraft;
  };
  return {
    parent,
    child,
    creation,
    receipt,
    stamp: JSON.stringify(child ?? null),
  };
}

/** One independent raw draft follows an immutable phone creation. Native
 * admission proves the parent and keeps both rows through receipt cleanup. */
export function openLocalCutlistSession(
  id: string,
  rows: PhoneRow[],
  write: Write,
  promote: Promote,
) {
  const first = selected(rows, id);
  const key = first.child?.key ?? crypto.randomUUID();
  const creation = first.creation;
  const proof = JSON.stringify(creation);
  const initial = interiorDraftSchema.parse(
    first.child?.input.document ?? creation.document,
  );
  const initialControls = cutlistUnitControlsSchema
    .optional()
    .parse(first.child?.input.controls);
  let currentControls = initialControls;
  let stamp = first.stamp;
  let token = first.child?.input.editToken as string | undefined;
  let receipt = first.receipt;
  let state = first.parent.state;
  let tail = Promise.resolve();
  let attempted = 0;
  let durable = true;
  let closed = false;

  async function save(document: InteriorDraft, editor?: UnitControls) {
    const attempt = ++attempted;
    durable = false;
    const validated = interiorDraftSchema.parse(document);
    const controls = cutlistUnitControlsSchema.optional().parse(editor);
    const run = tail.then(async () => {
      if (closed) throw Error(changed);
      const editToken = crypto.randomUUID();
      let next = '';
      let acknowledgement: typeof receipt = null;
      let currentState = state;
      await write((current) => {
        const latest = selected(current, id);
        if (latest.stamp !== stamp || JSON.stringify(latest.creation) !== proof)
          throw Error(changed);
        const row: PhoneRow = {
          key,
          kind: 'cutlist',
          state: 'draft',
          label: validated.projectName,
          input: {
            localCutlistParent: id,
            creation,
            editToken,
            document: validated,
            ...(controls ? { controls } : {}),
          },
        };
        if (latest.child) current[current.indexOf(latest.child)] = row;
        else current.push(row);
        next = selected(current, id).stamp;
        acknowledgement = latest.receipt;
        currentState = latest.parent.state;
      });
      stamp = next;
      token = editToken;
      receipt = acknowledgement;
      state = currentState;
      currentControls = controls;
      if (attempt === attempted) durable = true;
    });
    tail = run.catch(() => {});
    return run;
  }

  return {
    initial,
    initialControls,
    get receipt() {
      return receipt;
    },
    get state() {
      return state;
    },
    // Persist the independent source before enabling unit controls. A creation
    // already acknowledged without a child must open its saved project instead.
    initialize: () => (first.child ? Promise.resolve() : save(initial)),
    save,
    saveDocument: async (document: InteriorDraft) => {
      await tail;
      if (!durable) throw Error('The latest unit changes are not saved yet.');
      await save(document, currentControls);
      return receipt;
    },
    promote: async () => {
      await tail;
      if (!durable || !token || !receipt || closed) throw Error(changed);
      const result = await promote({
        key,
        parent: id,
        editToken: token,
        ...receipt,
      });
      closed = true;
      return result;
    },
  };
}
