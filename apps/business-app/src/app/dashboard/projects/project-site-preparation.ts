import {
  access,
  hasPhone,
  phoneState,
  readAttachment,
  type PhoneRow,
} from '../phone-editor';

export type SiteTarget =
  | {
      operation: 'materials';
      projectId: string;
      stageId: string;
      index: number;
      workTitle: string;
    }
  | { operation: 'curing'; projectId: string; planId: string; roundAt: string }
  | { operation: 'plan'; projectId: string };

export type SiteValues = Record<string, string>;
const conflict =
  'Saved work changed. Reopen the form and review the phone copy.';
const held =
  'A submission is already saved for review or sync. Check its status before starting another.';
const owner = () =>
  document.querySelector<HTMLElement>('[data-editor-owner]')?.dataset
    .editorOwner;
const labels = {
  materials: 'Materials request',
  curing: 'Curing round',
  plan: 'Curing plan',
};

function select(rows: PhoneRow[], target: SiteTarget) {
  const matches = rows.filter((row) => {
    if (
      row.kind !== 'site' ||
      row.input.projectId !== target.projectId ||
      row.input.operation !== target.operation ||
      row.state === 'done'
    )
      return false;
    if (target.operation === 'materials') {
      const ref = row.input.target as { stageId: string; index: number };
      return ref?.stageId === target.stageId && ref.index === target.index;
    }
    if (target.operation === 'curing') {
      const fields = row.input.values as SiteValues;
      return (
        fields?.plan_id === target.planId && fields.round_at === target.roundAt
      );
    }
    return true;
  });
  if (matches.some((row) => row.state !== 'draft')) throw Error(held);
  if (matches.length > 1) throw Error(conflict);
  const row = matches[0];
  if (
    row &&
    (row.input.localPreparation !== true ||
      row.input.preparationVersion !== 1 ||
      row.recovery ||
      (target.operation === 'materials' &&
        row.input.workTitle !== target.workTitle))
  )
    throw Error(conflict);
  return row;
}

// The draft and its queued command occupy the same encrypted row. The native
// store serializes read/modify/write and checks the generation on commit.
export async function openSitePreparation(target: SiteTarget) {
  const account = owner();
  if (!account || !hasPhone()) throw Error('Phone storage unavailable.');
  const store = await phoneState();
  if (!store.generation || account !== owner()) throw Error(conflict);
  const original = select(store.rows, target);
  const key = original?.key ?? crypto.randomUUID();
  let expected = original && JSON.stringify(original);
  const initial = original?.input.values as SiteValues | undefined;
  if (
    original &&
    (!initial ||
      Array.isArray(initial) ||
      typeof initial !== 'object' ||
      !Object.values(initial).every((value) => typeof value === 'string'))
  )
    throw Error(conflict);
  if (original?.file) {
    if (target.operation !== 'curing') throw Error(conflict);
    await readAttachment(original);
  }
  if (account !== owner()) throw Error(conflict);
  let closed = false;
  let failed = false;
  let chain = Promise.resolve();
  let latest = 0;
  const write = (values: SiteValues, submit: boolean, photo?: File) => {
    if (closed || failed) return Promise.reject(Error(conflict));
    if (submit) closed = true;
    const snapshot = { ...values };
    const version = ++latest;
    const task = chain.then(async () => {
      if (!submit && !photo && version < latest && !closed) return;
      if (account !== owner() || !hasPhone()) throw Error(conflict);
      if (
        photo &&
        (target.operation !== 'curing' ||
          !photo.size ||
          photo.size > 8 * 1024 * 1024 ||
          !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type))
      )
        throw Error('Select a JPEG, PNG or WebP photo up to 8 MB.');
      if (target.operation === 'curing') {
        snapshot.plan_id = target.planId;
        snapshot.round_at = target.roundAt;
      }
      if (JSON.stringify(snapshot).length > 64000)
        throw Error('The phone draft is too large.');
      const descriptor = photo
        ? { name: photo.name, size: photo.size, type: photo.type }
        : undefined;
      let next: PhoneRow | undefined;
      await access(
        (rows, current) => {
          if (account !== owner() || current.generation !== store.generation)
            throw Error(conflict);
          const before = select(rows, target);
          if (
            (before && JSON.stringify(before)) !== expected ||
            rows.some((row) => row.key === key && row !== before)
          )
            throw Error(conflict);
          if (photo && !current.attachmentIntegrity)
            throw Error('Update Android to retain a verified photo.');
          const file = descriptor ?? before?.file;
          next = {
            key,
            kind: 'site',
            state: submit ? 'pending' : 'draft',
            created: before?.created ?? Date.now(),
            label: labels[target.operation],
            ...(file ? { file } : {}),
            input: {
              projectId: target.projectId,
              operation: target.operation,
              target:
                target.operation === 'materials'
                  ? { stageId: target.stageId, index: target.index }
                  : {},
              values: snapshot,
              ...(!submit
                ? {
                    localPreparation: true,
                    preparationVersion: 1,
                    ...(target.operation === 'materials'
                      ? { workTitle: target.workTitle }
                      : {}),
                  }
                : {}),
            },
          };
          if (before) rows[rows.indexOf(before)] = next;
          else rows.push(next);
        },
        photo && descriptor
          ? {
              key,
              blob: photo,
              descriptor,
              scope: ['site', target.projectId, target.operation, key],
            }
          : undefined,
      );
      if (!next || owner() !== account) throw Error(conflict);
      expected = JSON.stringify(next);
    });
    chain = task;
    void task.catch(() => {
      failed = true;
    });
    return task;
  };
  return { key, initial, photoName: original?.file?.name, write };
}
