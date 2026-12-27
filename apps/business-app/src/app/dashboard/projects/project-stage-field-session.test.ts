import { afterEach, describe, expect, it, vi } from 'vitest';
import { projectStageFieldUsesPhoto } from './project-stage-field-schema';
import {
  newProjectStageFieldForm,
  openProjectStageFieldSaved,
  openProjectStageFieldSession,
  readProjectStageFieldHistory,
} from './project-stage-field-session';
import {
  projectStageFieldCommand,
  type ProjectStageFieldView,
} from './project-stage-field-model';
import type { ProjectStageFieldForm } from './project-stage-field-types';
import {
  readProjectStageFieldAttachment,
  PROJECT_STAGE_FIELD_CHUNK,
} from './project-stage-field-attachment';
import {
  bytes,
  doneView,
  form,
  nativeView,
  other,
  photo,
  projectId,
  submissionId,
  target,
  upload,
  source,
} from './project-stage-field.test-fixtures';

vi.mock('../phone-editor', () => ({
  openProjectStageFieldChannel: () => {
    throw Error('Native field capability missing');
  },
  openProjectStageFieldAttachmentChannel: () => {
    throw Error('Native photo capability missing');
  },
}));
afterEach(() => vi.unstubAllGlobals());

function native(initial = nativeView()) {
  let current = structuredClone(initial);
  let generation = 1;
  const chunks = new Map<number, string>();
  const ready = () => {
    current.canSubmit =
      current.status === 'draft' &&
      !current.conflict &&
      !!current.values &&
      !!projectStageFieldCommand(projectId, current.target, current.values) &&
      (!projectStageFieldUsesPhoto(current.target, current.values.action) ||
        current.values.photo?.kind !== 'upload' ||
        current.attachment?.complete === true);
  };
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        if (request.token !== current.token)
          throw Error('field source changed');
        current.token = (++generation).toString(16).padStart(64, '0');
      }
      if (request.action === 'save') {
        current.values = structuredClone(
          request.values,
        ) as ProjectStageFieldForm;
        if (current.values.photo?.kind !== 'upload') current.attachment = null;
        ready();
      }
      if (request.action === 'submit')
        Object.assign(current, {
          status: 'pending',
          canSave: false,
          canUpload: false,
          canSubmit: false,
          submissionId: request.submission,
        });
      if (['start', 'startFresh'].includes(String(request.action)))
        Object.assign(current, {
          target: current.currentTarget,
          values: structuredClone(current.currentValues),
          attachment: null,
          status: 'draft',
          conflict: false,
          canSave: true,
          canUpload: true,
          canSubmit: false,
          canStartCurrent: false,
          canStartFresh: false,
          submissionId: null,
          receipt: null,
        });
      if (request.action === 'history')
        return {
          supported: true,
          projectId,
          stageId: target.stageId,
          kind: target.kind,
          index: target.index,
          history: {
            items: [
              {
                id: 'c'.repeat(64),
                target,
                values: form(),
                attachment: null,
                status: 'draft',
              },
            ],
            next: null,
          },
        };
      return {
        ...structuredClone(current),
        ...(request.action === 'checkReceipt'
          ? { receiptRequested: true }
          : {}),
      };
    },
  );
  const attachment = {
    exchange: vi.fn(
      async (request: Record<string, unknown>): Promise<unknown> => {
        if (request.action === 'begin') {
          if (request.token !== current.token)
            throw Error('field source changed before photo import');
          const values = structuredClone(
            request.values,
          ) as ProjectStageFieldForm;
          if (values.photo?.kind !== 'upload')
            throw Error('Expected upload descriptor');
          if (current.attachment?.key !== request.upload) {
            chunks.clear();
            current.attachment = {
              key: String(request.upload),
              name: String(request.name),
              photo: values.photo,
              bytes: 0,
              complete: false,
            };
          }
          current.values = values;
          current.token = (++generation).toString(16).padStart(64, '0');
          ready();
          return structuredClone(current);
        }
        const part = Number(request.part);
        if (request.action === 'part') {
          chunks.set(part, String(request.data));
          current.attachment!.bytes = Math.min(
            current.attachment!.photo.byteSize,
            (part + 1) * PROJECT_STAGE_FIELD_CHUNK,
          );
          return {
            supported: true,
            projectId,
            stageId: target.stageId,
            kind: target.kind,
            index: target.index,
            upload: request.upload,
            part,
            bytes: current.attachment!.bytes,
            complete: false,
          };
        }
        if (request.action === 'seal') {
          current.attachment!.complete = true;
          current.token = (++generation).toString(16).padStart(64, '0');
          ready();
          return structuredClone(current);
        }
        if (request.action === 'read')
          return {
            supported: true,
            projectId,
            stageId: target.stageId,
            kind: target.kind,
            index: target.index,
            upload: request.upload,
            part,
            data: chunks.get(part),
          };
        throw Error('Unsupported photo action');
      },
    ),
  };
  return {
    exchange,
    attachment,
    chunks,
    get current() {
      return current;
    },
    set current(value: ProjectStageFieldView) {
      current = value;
    },
  };
}
const open = (n: ReturnType<typeof native>) =>
  openProjectStageFieldSession(
    projectId,
    target.stageId,
    target.kind,
    target.index,
    n,
    n.attachment,
  );

describe('immutable retained field raw values and original receipts', () => {
  it('opens by exact source identity without writing or seeding a passed result, photo or onsite confirmation', async () => {
    const n = native({ ...nativeView(), values: null, canSubmit: false });
    const session = await open(n);
    expect(n.exchange.mock.calls).toEqual([
      [
        {
          action: 'read',
          projectId,
          stageId: target.stageId,
          kind: target.kind,
          index: 0,
        },
      ],
    ]);
    expect(session.view.values).toBeNull();
    expect(session.view.currentValues).toEqual(source().currentValues);
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('saves unfinished and invalid-submit raw text exactly without manufacturing a command', async () => {
    const n = native();
    const session = await open(n);
    const raw = {
      ...newProjectStageFieldForm(),
      note: '  ' + 'x'.repeat(2001) + '\u0000  ',
    };
    await session.save(raw);
    expect(session.view.values).toEqual(raw);
    expect(session.view.canSubmit).toBe(false);
    await expect(session.submit()).rejects.toThrow(/Save an allowed/);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
    ]);
  });
  it('serializes A to B to A and checks acknowledged content only after earlier saves settle', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    n.exchange.mockImplementation(async (r) => {
      if (
        r.action === 'save' &&
        (r.values as ProjectStageFieldForm).note === 'B'
      )
        await wait;
      return base(r);
    });
    const session = await open(n);
    const b = session.save({ ...form(), note: 'B' });
    const a = session.save(form());
    await Promise.resolve();
    expect(n.exchange).toHaveBeenCalledTimes(2);
    release();
    await Promise.all([b, a]);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'save',
      'save',
    ]);
    expect(n.current.values).toEqual(form());
    expect(session.view.values).toEqual(form());
  });
  it('restores exact raw note after navigation and queues only once after an explicit click', async () => {
    const n = native();
    const session = await open(n);
    const raw = { ...form(), note: '  Unchanged onsite measurements  ' };
    await session.save(raw);
    const restored = await open(n);
    expect(restored.view.values).toEqual(raw);
    const results = await Promise.allSettled([
      restored.submit(),
      restored.submit(),
      restored.submit(),
    ]);
    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'rejected',
    ]);
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
    expect(restored.view.status).toBe('pending');
    expect(restored.view.receipt).toBeNull();
  });
  it('does not queue an older acknowledged form after new raw text fails to save', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      if (r.action === 'save') throw Error('Storage full');
      return base(r);
    });
    const session = await open(n);
    await expect(
      session.save({ ...form(), note: 'New actual finding' }),
    ).rejects.toThrow(/Storage full/);
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(n.exchange).toHaveBeenCalledTimes(2);
  });
  it('requires explicit native reread after a lost queue acknowledgment and never re-arms it', async () => {
    const n = native();
    const base = n.exchange.getMockImplementation()!;
    n.exchange.mockImplementation(async (r) => {
      const reply = await base(r);
      if (r.action === 'submit')
        throw Error('Queue committed but response lost');
      return reply;
    });
    const session = await open(n);
    await expect(session.submit()).rejects.toThrow(/response lost/);
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect((await open(n)).view.status).toBe('pending');
    expect(
      n.exchange.mock.calls.filter(([r]) => r.action === 'submit'),
    ).toHaveLength(1);
  });
  it.each(['pending', 'sending', 'review', 'done'] as const)(
    'keeps a %s original read-only despite newer project state',
    async (status) => {
      const value =
        status === 'done'
          ? doneView()
          : {
              ...nativeView(),
              status,
              submissionId,
              canSave: false,
              canUpload: false,
              canSubmit: false,
            };
      const n = native(value);
      const session = await open(n);
      await expect(session.save(form())).rejects.toThrow(/retained/);
      await expect(session.submit()).rejects.toThrow(/retained/);
      expect(n.exchange).toHaveBeenCalledTimes(1);
    },
  );
  it('accepts exact raw receipt without rewriting the original work note', async () => {
    const session = await open(native(doneView()));
    expect(session.view.values?.note).toBe(form().note);
    expect(session.view.receipt?.values.note).toBe(form().note);
    expect(session.view.currentTarget).toBeNull();
  });
  it.each([
    { status: 'completed' },
    { photoId: other },
    { submissionId: other },
    { projectId: other },
    { index: 1 },
    { values: { ...doneView().receipt!.values, note: 'Replaced finding' } },
    { target: { ...target, actorId: submissionId } },
  ])('holds mismatched original acknowledgment %#', async (patch) => {
    const n = native();
    n.exchange.mockResolvedValue({
      ...doneView(),
      receipt: { ...doneView().receipt, ...patch },
    });
    await expect(open(n)).rejects.toThrow(/could not be confirmed/);
  });
  it('checks only the original uncertain receipt after its source disappears', async () => {
    const n = native({
      ...nativeView(),
      status: 'review',
      submissionId,
      currentTarget: null,
      actions: [],
      photos: [],
      canSave: false,
      canUpload: false,
      canSubmit: false,
      conflict: true,
    });
    const session = await open(n);
    await session.checkReceipt();
    expect(n.exchange.mock.calls[1]![0]).toEqual({
      action: 'checkReceipt',
      projectId,
      stageId: target.stageId,
      kind: target.kind,
      index: 0,
      token: nativeView().token,
    });
    expect(session.view.status).toBe('review');
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('starts a new blank inspection only after an acknowledged source advances and explicit restart returns', async () => {
    const changed = { ...target, version: target.version + 1 };
    const n = native({
      ...doneView(),
      currentTarget: changed,
      actions: source().actions,
      photos: [photo],
      canStartCurrent: true,
    });
    const session = await open(n);
    await session.startCurrent();
    expect(session.view.values).toEqual(source().currentValues);
    expect(session.view.attachment).toBeNull();
    expect(n.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'start',
      target: changed,
      values: source().currentValues,
    });
    await expect(session.submit()).rejects.toThrow(/Save an allowed/);
  });
  it('reads archive inventory without a current slot or write token', async () => {
    const n = native(doneView());
    const history = await readProjectStageFieldHistory(
      projectId,
      target.stageId,
      target.kind,
      0,
      '',
      n,
    );
    expect(history.items[0]?.values).toEqual(form());
    expect(n.exchange.mock.calls[0]![0]).toEqual({
      action: 'history',
      projectId,
      stageId: target.stageId,
      kind: target.kind,
      index: 0,
    });
  });

  it.each(['done', 'cancelled'] as const)(
    'does not describe an incomplete raw copy as a %s original finding',
    async (status) => {
      const exchange = vi.fn().mockResolvedValue({
        supported: true,
        projectId,
        stageId: target.stageId,
        kind: target.kind,
        index: target.index,
        history: {
          items: [
            {
              id: 'c'.repeat(64),
              status,
              target,
              values: { ...form(), action: '' },
              attachment: null,
            },
          ],
          next: null,
        },
      });
      await expect(
        readProjectStageFieldHistory(
          projectId,
          target.stageId,
          target.kind,
          target.index,
          '',
          {
            exchange,
          },
        ),
      ).rejects.toThrow(/could not be confirmed/);
      expect(exchange).toHaveBeenCalledTimes(1);
    },
  );
});

describe('isolated field photograph import and retained preview', () => {
  const photoForm = () => ({
    ...form(),
    action: 'complete' as const,
    measurements: [],
  });
  const identity = {
    projectId,
    stageId: target.stageId,
    kind: target.kind,
    index: 0,
  };
  const file = () =>
    new File(
      [bytes, new Uint8Array(PROJECT_STAGE_FIELD_CHUNK)],
      'Site 📷 photo.png',
      { type: 'image/png' },
    );
  it('stores full raw inspection at begin, imports exact immutable chunks and seals before queue admission', async () => {
    const n = native();
    const session = await open(n);
    const raw = { ...photoForm(), note: '  Measured in person  ' };
    await session.importPhoto(file(), raw);
    const calls = n.attachment.exchange.mock.calls.map(([r]) => r);
    expect(calls.map((r) => r.action)).toEqual([
      'begin',
      'part',
      'part',
      'seal',
    ]);
    expect(calls[0]).toMatchObject({
      ...identity,
      target,
      name: 'Site 📷 photo.png',
      values: {
        ...raw,
        photo: {
          kind: 'upload',
          filename: 'Site __ photo.png',
          byteSize: file().size,
        },
      },
    });
    expect(session.view.attachment).toMatchObject({
      name: 'Site 📷 photo.png',
      bytes: file().size,
      complete: true,
    });
    expect(session.view.values?.note).toBe(raw.note);
    expect(session.view.status).toBe('draft');
    expect(session.view.canSubmit).toBe(true);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual(['read']);
    const restored = await session.readPhoto(session.view.attachment!);
    expect(restored.name).toBe('Site 📷 photo.png');
    expect(await restored.arrayBuffer()).toEqual(await file().arrayBuffer());
  });
  it('restores a partially committed photograph and resumes the same UUID/hash at the native offset after reply loss', async () => {
    const n = native();
    const base = n.attachment.exchange.getMockImplementation()!;
    let lost = true;
    n.attachment.exchange.mockImplementation(async (r) => {
      const reply = await base(r);
      if (r.action === 'part' && lost) {
        lost = false;
        throw Error('Part committed but reply lost');
      }
      return reply;
    });
    const first = await open(n);
    await expect(first.importPhoto(file(), photoForm())).rejects.toThrow(
      /reply lost/,
    );
    expect(n.current.attachment?.bytes).toBe(PROJECT_STAGE_FIELD_CHUNK);
    expect(n.current.canSubmit).toBe(false);
    const key = n.current.attachment!.key;
    const hash = n.current.attachment!.photo.sha256;
    await expect(first.submit()).rejects.toThrow(/retained/);
    const reopened = await open(n);
    await reopened.importPhoto(file(), reopened.view.values!);
    expect(reopened.view.attachment).toMatchObject({
      key,
      complete: true,
      bytes: file().size,
      photo: { sha256: hash },
    });
    expect(
      n.attachment.exchange.mock.calls
        .filter(([r]) => r.action === 'part')
        .map(([r]) => r.part),
    ).toEqual([0, 1]);
    expect(
      n.attachment.exchange.mock.calls
        .filter(([r]) => r.action === 'begin')
        .map(([r]) => r.upload),
    ).toEqual([key, key]);
  });
  it('does not create generic queued files or submit a finding when photo storage fails', async () => {
    const n = native();
    n.attachment.exchange.mockRejectedValueOnce(Error('Isolated storage full'));
    const session = await open(n);
    await expect(session.importPhoto(file(), photoForm())).rejects.toThrow(
      /storage full/,
    );
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual(['read']);
  });
  it('cannot introduce an unimported upload descriptor through raw-save metadata', async () => {
    const n = native();
    const session = await open(n);
    await expect(
      session.save({ ...photoForm(), photo: upload }),
    ).rejects.toThrow(/dedicated import/);
    expect(n.exchange).toHaveBeenCalledTimes(1);
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('passes exact archive proof for every preview part and rejects altered bytes without a download result', async () => {
    const n = native();
    const session = await open(n);
    await session.importPhoto(file(), photoForm());
    const original = session.view.attachment!;
    const archive = 'd'.repeat(64);
    await readProjectStageFieldAttachment(
      identity,
      original,
      archive,
      n.attachment,
    );
    expect(
      n.attachment.exchange.mock.calls
        .filter(([r]) => r.action === 'read')
        .every(([r]) => r.archive === archive),
    ).toBe(true);
    n.chunks.set(0, Buffer.alloc(PROJECT_STAGE_FIELD_CHUNK).toString('base64'));
    await expect(session.readPhoto(original)).rejects.toThrow(/does not match/);
  });
  it('refuses a partial photograph preview without reading any bytes', async () => {
    const channel = { exchange: vi.fn() };
    await expect(
      readProjectStageFieldAttachment(
        identity,
        {
          key: other,
          name: upload.filename,
          photo: upload,
          bytes: 0,
          complete: false,
        },
        undefined,
        channel,
      ),
    ).rejects.toThrow(/partly saved/);
    expect(channel.exchange).not.toHaveBeenCalled();
  });
});

describe('saved field source discovery', () => {
  it('lists verified original stage/item names without a current source or queue row', async () => {
    const saved = {
      items: [
        {
          projectId,
          stageId: target.stageId,
          kind: target.kind,
          index: 0,
          stageTitle: target.stageTitle,
          title: target.title,
        },
      ],
      next: '4',
    };
    const exchange = vi.fn().mockResolvedValue({ supported: true, saved });
    const reader = openProjectStageFieldSaved({ exchange });
    expect(await reader.read()).toEqual(saved);
    await reader.read('4');
    expect(exchange.mock.calls).toEqual([
      [{ action: 'list' }],
      [{ action: 'list', cursor: '4' }],
    ]);
  });
  it.each(['01', '-1', 'another-project', '10000'])(
    'rejects unrelated cursor %s before native lookup',
    async (cursor) => {
      const exchange = vi.fn();
      await expect(
        openProjectStageFieldSaved({ exchange }).read(cursor),
      ).rejects.toThrow();
      expect(exchange).not.toHaveBeenCalled();
    },
  );
});

describe('field-specific source and evidence boundaries', () => {
  it('permits a partial unused upload in an immutable pause but never reads its bytes', async () => {
    const view = {
      ...nativeView(),
      values: { ...form(), photo: upload },
      attachment: {
        key: other,
        name: upload.filename,
        photo: upload,
        bytes: 0,
        complete: false,
      },
    };
    const n = native(view);
    const session = await open(n);
    await session.submit();
    expect(session.view.status).toBe('pending');
    expect(session.view.values?.photo).toEqual(upload);
    expect(session.view.attachment?.complete).toBe(false);
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('requires complete bytes when the same saved photograph becomes effective completion evidence', async () => {
    const n = native({
      ...nativeView(),
      values: {
        ...form(),
        action: 'complete',
        measurements: [],
        photo: upload,
      },
      attachment: {
        key: other,
        name: upload.filename,
        photo: upload,
        bytes: 0,
        complete: false,
      },
      canSubmit: false,
    });
    const session = await open(n);
    await expect(session.submit()).rejects.toThrow();
    expect(n.exchange).toHaveBeenCalledTimes(1);
  });
  it('adopts only an exact reconciled receipt and never manufactures a new source status', async () => {
    const n = native({
      ...nativeView(),
      status: 'review',
      submissionId,
      canSave: false,
      canUpload: false,
      canSubmit: false,
    });
    const session = await open(n);
    n.current = doneView();
    await session.checkReceipt();
    expect(session.view.status).toBe('done');
    expect(session.view.receipt).toEqual(doneView().receipt);
    expect(session.view.currentTarget).toBeNull();
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual([
      'read',
      'checkReceipt',
    ]);
  });
  it('fails closed on the other writer at the same project, stage and index', async () => {
    const n = native();
    n.exchange.mockResolvedValue({
      ...nativeView(),
      kind: 'activity',
      target: { ...target, kind: 'activity' },
      currentTarget: { ...target, kind: 'activity' },
    });
    await expect(open(n)).rejects.toThrow();
    expect(n.exchange).toHaveBeenCalledTimes(1);
  });
  it('preserves reviewed current measurements and crew when starting an explicitly newer source', async () => {
    const seed = {
      ...source().currentValues,
      crew: 'Original current crew',
      measurements: [{ label: 'Width', value: '12.50', unit: 'mm' }],
    };
    const n = native({
      ...doneView(),
      currentTarget: { ...target, version: target.version + 1 },
      currentValues: seed,
      actions: source().actions,
      photos: [photo],
      canStartCurrent: true,
    });
    const session = await open(n);
    await session.startCurrent();
    expect(session.view.values).toEqual(seed);
    expect(session.view.values?.action).toBe('');
    expect(session.view.values?.photo).toBeNull();
    expect(n.exchange.mock.calls[1]?.[0].values).toEqual(seed);
  });
});
