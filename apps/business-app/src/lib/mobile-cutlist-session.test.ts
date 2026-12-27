import {
  createCutlistPanel,
  CUTLIST_ITEMS,
} from '../app/dashboard/execution/interior-cutlist';
import { describe, expect, it } from 'vitest';
import {
  openCutlistSession,
  openCutlistSetup,
  openCutlistDefaults,
} from '../app/dashboard/execution/phone-cutlist-session';
import { DEFAULT_CUTLIST_OPTIONS } from '../app/dashboard/execution/interior-cutlist';
import type { PhoneRow } from '../app/dashboard/phone-editor';
import { wardrobeDefaults } from '../app/dashboard/execution/wardrobe-cutlist';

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
    wardrobe: {
      entry: {
        ...wardrobeDefaults(CUTLIST_ITEMS[0]!, DEFAULT_CUTLIST_OPTIONS),
        width: 1480,
        shelves: [
          {
            kind: 'fixed' as const,
            bay: 'Left' as const,
            height: 450,
            width: 0,
            depth: 0,
          },
        ],
      },
      finish: { outerLaminate: 'Oak laminate' },
      shelfType: 'fixed' as const,
    },
    singlePanel: {
      name: 'Partial custom panel',
      length: '',
      width: '500',
      quantity: '',
    },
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

describe('saved workshop settings on phone', () => {
  function settingsStore(seed: PhoneRow[] = []) {
    let rows = structuredClone(seed);
    let full = false;
    const open = () =>
      openCutlistDefaults(
        structuredClone(rows),
        DEFAULT_CUTLIST_OPTIONS,
        async (update) => {
          const candidate = structuredClone(rows);
          update(candidate);
          if (full) throw Error('Full');
          rows = candidate;
          return rows;
        },
      );
    return {
      open,
      rows: () => rows,
      full: (value: boolean) => {
        full = value;
      },
    };
  }

  it('recovers changed rules without queueing a company change', async () => {
    const db = settingsStore();
    const first = db.open();
    expect(db.rows()).toEqual([]);
    await Promise.all([
      first.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 19 }),
      first.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 20 }),
    ]);
    expect(db.open().initial.plyThickness).toBe(20);
    expect(db.rows()).toHaveLength(1);
    expect(db.rows()[0]).toMatchObject({
      kind: 'defaults',
      state: 'draft',
      input: { plyThickness: 20 },
    });
    expect(Object.keys(db.rows()[0]!.input).sort()).toEqual(
      Object.keys(DEFAULT_CUTLIST_OPTIONS).sort(),
    );
  });

  it('protects a newer settings draft and a promoted draft from stale editors', async () => {
    const db = settingsStore();
    const first = db.open();
    const stale = db.open();
    await first.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 19 });
    await expect(stale.save(DEFAULT_CUTLIST_OPTIONS)).rejects.toThrow(
      /changed/,
    );
    const saved = structuredClone(db.rows()[0]);
    db.rows()[0]!.state = 'pending';
    await expect(first.save(DEFAULT_CUTLIST_OPTIONS)).rejects.toThrow(
      /changed/,
    );
    expect(db.rows()).toEqual([{ ...saved, state: 'pending' }]);
  });

  it('preserves submitted settings while independently preparing later changes', async () => {
    const pending: PhoneRow = {
      key: id,
      kind: 'defaults',
      state: 'review',
      label: 'Unconfirmed settings',
      input: { ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 19 },
    };
    const db = settingsStore([pending]);
    await db.open().save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 21 });
    expect(db.rows()[0]).toEqual(pending);
    expect(db.rows()[1]).toMatchObject({
      state: 'draft',
      input: { plyThickness: 21 },
    });
    expect(db.open().initial.plyThickness).toBe(21);
  });

  it('retains the earlier durable draft through full storage and invalid rules', async () => {
    const db = settingsStore();
    const session = db.open();
    await session.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 19 });
    const previous = structuredClone(db.rows());
    db.full(true);
    await expect(
      session.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 20 }),
    ).rejects.toThrow('Full');
    expect(db.rows()).toEqual(previous);
    db.full(false);
    await expect(
      session.save({ ...DEFAULT_CUTLIST_OPTIONS, sawKerf: NaN }),
    ).rejects.toThrow();
    expect(db.rows()).toEqual(previous);
    await session.save({ ...DEFAULT_CUTLIST_OPTIONS, plyThickness: 20 });
    expect(db.open().initial.plyThickness).toBe(20);
  });

  it('refuses malformed, recovered or duplicated drafts without replacing them', () => {
    const draft: PhoneRow = {
      key: id,
      kind: 'defaults',
      state: 'draft',
      label: 'Saved settings',
      input: { ...DEFAULT_CUTLIST_OPTIONS },
    };
    expect(() => settingsStore([{ ...draft, input: {} }]).open()).toThrow();
    expect(() =>
      settingsStore([
        {
          ...draft,
          recovery: { handle: 'held', state: 'draft', ambiguous: false },
        },
      ]).open(),
    ).toThrow(/changed/);
    expect(() =>
      settingsStore([draft, { ...draft, key: crypto.randomUUID() }]).open(),
    ).toThrow(/changed/);
  });
});
