import type { PhoneRow } from '../phone-editor';
import type { InteriorDraft } from './interior-project';
import { interiorDraftSchema } from './interior-project-schema';

type Write = (update: (rows: PhoneRow[]) => void) => Promise<PhoneRow[]>;
const conflict = 'This cutlist changed. Reopen it to check saved changes.';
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
  function persist(document: InteriorDraft, submit: boolean) {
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
          if (copy) current.splice(current.indexOf(copy), 1);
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
    stale,
    save: async (document: InteriorDraft) => {
      await persist(document, false);
    },
    submit: (document: InteriorDraft) => persist(document, true),
  };
}
