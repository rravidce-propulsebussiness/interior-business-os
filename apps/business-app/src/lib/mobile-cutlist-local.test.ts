import { describe, expect, it, vi } from 'vitest';
import type { PhoneRow } from '../app/dashboard/phone-editor';
import {
  createCutlistPanel,
  CUTLIST_ITEMS,
  DEFAULT_CUTLIST_OPTIONS,
} from '../app/dashboard/execution/interior-cutlist';
import {
  openLocalCutlistSession,
  type CutlistPromotion,
} from '../app/dashboard/execution/phone-cutlist-local';
import { wardrobeDefaults } from '../app/dashboard/execution/wardrobe-cutlist';

const id = '11111111-1111-4111-8111-111111111111';
const remote = '22222222-2222-4222-8222-222222222222';
const panel = createCutlistPanel(
  CUTLIST_ITEMS[0]!,
  'Shelf',
  'S1',
  600,
  320,
  2,
  1,
);
const document = {
  projectName: 'New workshop',
  selectedProjectId: '',
  customerName: '',
  leadName: '',
  projectCode: '',
  contactPhone: '',
  siteAddress: '',
  buildOptions: DEFAULT_CUTLIST_OPTIONS,
  boardKey: '2440x1220',
  allowRotation: true,
  panels: [],
};
const editor = {
  itemKey: CUTLIST_ITEMS[0]!.key,
  width: 1250,
  height: 2000,
  depth: 550,
  cabinetCount: 2,
  unitFinish: { edgeBandThickness: 1, shutterEdgeBandThickness: 2 },
  unitDraft: [panel],
  selectedDraftId: panel.id,
  draftSource: 'generated-from-previous-controls',
  unitPickerOpen: false,
  singlePanelOpen: false,
  wardrobe: {
    entry: {
      ...wardrobeDefaults(CUTLIST_ITEMS[0]!, DEFAULT_CUTLIST_OPTIONS),
      width: 1480,
      shelves: [
        {
          kind: 'loose' as const,
          bay: 'Right' as const,
          height: 400,
          width: 0,
          depth: 520,
        },
      ],
      fillers: [
        { position: 'Left' as const, height: 2100, width: 35, quantity: 1 },
      ],
    },
    finish: { innerLaminate: 'Oak laminate' },
    shelfType: 'loose' as const,
  },
  singlePanel: {
    name: 'Unfinished shelf',
    length: '620',
    width: '',
    quantity: '2',
  },
};

function store() {
  let rows: PhoneRow[] = [
    {
      key: id,
      kind: 'cutlist',
      state: 'pending',
      label: document.projectName,
      input: { document: structuredClone(document) },
    },
  ];
  let full = false;
  const promote = vi.fn<
    (input: CutlistPromotion) => Promise<{ remote: string }>
  >(async () => ({ remote }));
  return {
    open: () =>
      openLocalCutlistSession(
        id,
        structuredClone(rows),
        async (update) => {
          const candidate = structuredClone(rows);
          update(candidate);
          if (full) throw Error('Full');
          rows = candidate;
          return rows;
        },
        promote,
      ),
    rows: () => rows,
    promote,
    full: (value: boolean) => {
      full = value;
    },
    acknowledge: () => {
      rows[0]!.state = 'done';
      rows[0]!.remote = remote;
      rows[0]!.input = { id: remote, version: 1 };
    },
  };
}

describe('new phone cutlist after its creation was queued', () => {
  it('initializes a separate durable draft and recovers unfinished unit controls', async () => {
    const db = store();
    const original = structuredClone(db.rows()[0]);
    const session = db.open();
    await session.initialize();
    expect(db.rows()).toHaveLength(2);
    await session.save(document, editor);
    const recovered = db.open();
    expect(recovered.initialControls).toEqual(editor);
    expect(recovered.initial.panels).toEqual([]);
    expect(db.rows()[0]).toEqual(original);
    expect(db.rows()[1]).toMatchObject({
      kind: 'cutlist',
      state: 'draft',
      input: {
        localCutlistParent: id,
        creation: original!.input,
        document: { panels: [] },
      },
    });
    expect(db.promote).not.toHaveBeenCalled();
  });

  it('keeps later committed panels separate and never resubmits a pending creation', async () => {
    const db = store();
    const original = structuredClone(db.rows()[0]);
    const session = db.open();
    await session.initialize();
    await session.save(document, editor);
    expect(
      await session.saveDocument({ ...document, panels: [panel] }),
    ).toBeNull();
    expect(db.open().initial.panels).toEqual([panel]);
    expect(db.open().initialControls).toEqual(editor);
    expect(db.rows()[0]).toEqual(original);
    expect(db.rows().map((row) => row.state)).toEqual(['pending', 'draft']);
    await expect(session.promote()).rejects.toThrow(/changed/);
    expect(db.promote).not.toHaveBeenCalled();
  });

  it.each(['sending', 'review'] as const)(
    'keeps the source %s while allowing independent local work',
    async (state) => {
      const db = store();
      const session = db.open();
      await session.initialize();
      db.rows()[0]!.state = state;
      const source = structuredClone(db.rows()[0]);
      await session.save({ ...document, panels: [panel] }, editor);
      expect(session.state).toBe(state);
      expect(db.rows()[0]).toEqual(source);
      expect(db.open().initial.panels).toEqual([panel]);
      await expect(session.promote()).rejects.toThrow(/changed/);
      expect(db.promote).not.toHaveBeenCalled();
    },
  );

  it('retains the last durable copy on full storage and refuses to move failed unit text', async () => {
    const db = store();
    const session = db.open();
    await session.initialize();
    await session.save(document, editor);
    db.acknowledge();
    const current = db.open();
    const previous = structuredClone(db.rows());
    db.full(true);
    await expect(
      current.save(document, { ...editor, width: 1900 }),
    ).rejects.toThrow('Full');
    expect(db.rows()).toEqual(previous);
    await expect(current.promote()).rejects.toThrow(/changed/);
    await expect(current.saveDocument(document)).rejects.toThrow(/not saved/);
    expect(db.promote).not.toHaveBeenCalled();
    db.full(false);
    await expect(
      current.save(document, { ...editor, width: NaN }),
    ).rejects.toThrow();
    await expect(current.promote()).rejects.toThrow(/changed/);
    expect(db.rows()).toEqual(previous);
    await current.save(document, { ...editor, width: 1900 });
    expect(db.open().initialControls?.width).toBe(1900);
    expect(await current.promote()).toEqual({ remote });
  });

  it('requires explicit promotion of an acknowledged creation and closes its old editor', async () => {
    const db = store();
    const session = db.open();
    await session.initialize();
    await session.save({ ...document, panels: [panel] }, editor);
    db.acknowledge();
    const reopened = db.open();
    expect(reopened.receipt).toEqual({ remote, version: 1 });
    expect(reopened.initial.panels).toEqual([panel]);
    expect(db.promote).not.toHaveBeenCalled();
    await reopened.promote();
    expect(db.promote).toHaveBeenCalledWith({
      key: db.rows()[1]!.key,
      parent: id,
      editToken: db.rows()[1]!.input.editToken,
      remote,
      version: 1,
    });
    await expect(reopened.save(document, editor)).rejects.toThrow(/changed/);
    expect(db.rows()[1]!.state).toBe('draft');
  });

  it('keeps the draft open if native promotion rejects a changed server version', async () => {
    const db = store();
    await db.open().initialize();
    db.acknowledge();
    const session = db.open();
    db.promote.mockRejectedValueOnce(Error('Current project changed'));
    const previous = structuredClone(db.rows());
    await expect(session.promote()).rejects.toThrow('Current project changed');
    expect(db.rows()).toEqual(previous);
    await session.save(document, editor);
    expect(db.open().initialControls).toEqual(editor);
  });

  it('does not seed an old editor after the original creation was acknowledged', async () => {
    const db = store();
    const session = db.open();
    db.acknowledge();
    await expect(session.initialize()).rejects.toThrow(/changed/);
    expect(db.rows()).toHaveLength(1);
    expect(db.rows()[0]!.state).toBe('done');
  });

  it('rejects competing draft writers and a changed original creation', async () => {
    const db = store();
    const session = db.open();
    const stale = db.open();
    await session.initialize();
    await expect(stale.initialize()).rejects.toThrow(/changed/);
    const other = db.open();
    await session.save(document, editor);
    await expect(other.save(document)).rejects.toThrow(/changed/);
    db.rows()[0]!.input = {
      document: { ...document, projectName: 'Changed source' },
    };
    await expect(session.save(document)).rejects.toThrow(/changed/);
    expect(db.rows()[1]!.input.document).toMatchObject({
      projectName: 'New workshop',
    });
  });

  it('freezes requested values before another queued edit changes its object', async () => {
    const db = store();
    const session = db.open();
    await session.initialize();
    const mutable = { ...document, panels: [structuredClone(panel)] };
    const saved = session.save(mutable, editor);
    mutable.panels[0]!.length = 999;
    await saved;
    expect(db.open().initial.panels[0]!.length).toBe(panel.length);
  });
});
