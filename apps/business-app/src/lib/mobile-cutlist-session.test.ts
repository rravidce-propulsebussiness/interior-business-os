import {
  createCutlistPanel,
  CUTLIST_ITEMS,
} from '../app/dashboard/execution/interior-cutlist';
import { describe, expect, it } from 'vitest';
import {
  openCutlistSession,
  openCutlistSetup,
} from '../app/dashboard/execution/phone-cutlist-session';
import { DEFAULT_CUTLIST_OPTIONS } from '../app/dashboard/execution/interior-cutlist';
import type { PhoneRow } from '../app/dashboard/phone-editor';

const id = '11111111-1111-4111-8111-111111111111';
const document = {
  projectName: 'Workshop',
  selectedProjectId: '',
  customerName: '',
  leadName: '',
  projectCode: '',
  contactPhone: '',
  siteAddress: '',
  buildOptions: DEFAULT_CUTLIST_OPTIONS,
  boardKey: '2440x1220',
  allowRotation: true,
  panels: [
    createCutlistPanel(CUTLIST_ITEMS[0]!, 'Shelf', 'S1', 600, 320, 2, 1),
  ],
};
function store() {
  let rows: PhoneRow[] = [];
  let full = false;
  const open = (version = 2) =>
    openCutlistSession(id, version, structuredClone(rows), async (update) => {
      const copy = structuredClone(rows);
      update(copy);
      if (full) throw Error('Full');
      rows = copy;
      return rows;
    });
  return {
    open,
    rows: () => rows,
    full: (value: boolean) => {
      full = value;
    },
  };
}
describe('saved interior project on phone', () => {
  it('recovers the last change without queueing on edit and submits atomically', async () => {
    const db = store();
    const session = db.open();
    await Promise.all([
      session.save(document),
      session.save({ ...document, allowRotation: false }),
    ]);
    expect(db.rows()).toMatchObject([
      { state: 'draft', input: { version: 2, cutlistParent: id } },
    ]);
    const restored = db.open();
    expect(restored.initial?.allowRotation).toBe(false);
    await restored.submit({ ...document, allowRotation: false });
    expect(db.rows()).toMatchObject([
      {
        key: id,
        state: 'pending',
        input: { id, version: 2, document: { allowRotation: false } },
      },
    ]);
    await restored.save(document);
    expect(db.rows().map((r) => r.state)).toEqual(['pending', 'draft']);
    expect(db.open().initial?.allowRotation).toBe(true);
  });
  it('protects changes made in another open view and detects version changes', async () => {
    const db = store();
    const first = db.open(),
      other = db.open();
    await first.save(document);
    await expect(other.submit(document)).rejects.toThrow(/changed/);
    const changed = db.open(3);
    expect(changed.stale).toBe(true);
    await expect(changed.save(document)).rejects.toThrow(/changed/);
    expect(db.rows()).toHaveLength(1);
  });
  it('keeps the prior copy through failed writes and retries', async () => {
    const db = store();
    const session = db.open();
    await session.save(document);
    db.full(true);
    await expect(session.submit(document)).rejects.toThrow('Full');
    expect(db.rows()[0]?.state).toBe('draft');
    db.full(false);
    await session.submit(document);
    expect(db.rows()[0]?.state).toBe('pending');
  });
  it('keeps a pending request intact when Save is pressed again', async () => {
    const db = store();
    const session = db.open();
    expect(await session.submit(document)).toBe(true);
    const pending = structuredClone(db.rows()[0]);
    const later = { ...document, projectName: 'Updated workshop' };
    expect(await session.submit(later)).toBe(false);
    expect(db.rows()[0]).toEqual(pending);
    expect(db.rows()).toHaveLength(2);
    expect(db.open().initial?.projectName).toBe(later.projectName);
    expect(db.open(3).stale).toBe(true);
    expect(db.open(3).initial?.projectName).toBe(later.projectName);
  });
  it('does not replace an uncertain submission', async () => {
    const db = store();
    await db.open().submit(document);
    db.rows()[0]!.state = 'review';
    await expect(db.open().submit(document)).rejects.toThrow(/changed/);
    expect(db.rows()[0]?.state).toBe('review');
  });
});

it('restores partial setup and queues only an explicit creation', async () => {
  let rows: PhoneRow[] = [];
  const open = (source = '') =>
    openCutlistSetup(source, rows, async (update) => {
      const copy = structuredClone(rows);
      update(copy);
      rows = copy;
      return rows;
    });
  const first = open();
  const other = open();
  const setup = { name: '', customer: 'Test', address: '', choice: '' };
  await first.save(setup);
  expect(open().initial).toEqual(setup);
  expect(open(id).initial).toBeUndefined();
  await expect(other.save(setup)).rejects.toThrow(/changed/);
  expect(rows[0]?.state).toBe('draft');
  const key = await first.create(document);
  expect(rows).toMatchObject([{ key, state: 'pending' }]);
  expect(open().initial).toBeUndefined();
  await expect(first.create(document)).rejects.toThrow(/changed/);
});

it('restores unit controls without submitting unfinished panels', async () => {
  const db = store();
  const session = db.open();
  const editor = {
    itemKey: CUTLIST_ITEMS[0]!.key,
    width: 1250,
    height: 2000,
    depth: 550,
    cabinetCount: 2,
    unitFinish: { edgeBandThickness: 1, shutterEdgeBandThickness: 2 },
    unitDraft: document.panels,
    selectedDraftId: document.panels[0]!.id,
    draftSource: 'previous',
    unitPickerOpen: false,
    singlePanelOpen: false,
  };
  await session.save(document, editor);
  expect(db.open().initialControls).toEqual(editor);
  await session.submit(document);
  const pending = db.rows().find((row) => row.state === 'pending');
  expect(pending?.input.document).toMatchObject({ panels: document.panels });
  expect(pending?.input).not.toHaveProperty('controls');
  expect(db.open().initialControls).toEqual(editor);
  await expect(
    session.save(document, { ...editor, width: -1 }),
  ).rejects.toThrow();
  expect(db.open().initialControls).toEqual(editor);
});
