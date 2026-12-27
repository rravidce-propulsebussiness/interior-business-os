import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  newProjectStageQcForm,
  openProjectStageQcSaved,
  openProjectStageQcSession,
  readProjectStageQcHistory,
} from './project-stage-qc-session';
import {
  projectStageQcCommand,
  type ProjectStageQcView,
} from './project-stage-qc-model';
import type { ProjectStageQcForm } from './project-stage-qc-types';
import {
  readProjectStageQcAttachment,
  PROJECT_STAGE_QC_CHUNK,
} from './project-stage-qc-attachment';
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
} from './project-stage-qc.test-fixtures';

vi.mock('../phone-editor', () => ({
  openProjectStageQcChannel: () => {
    throw Error('Native QC capability missing');
  },
  openProjectStageQcAttachmentChannel: () => {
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
      !!projectStageQcCommand(projectId, current.target, current.values) &&
      (current.values.photo?.kind === 'existing' ||
        current.attachment?.complete === true);
  };
  const exchange = vi.fn(
    async (request: Record<string, unknown>): Promise<unknown> => {
      if (
        ['save', 'submit', 'start', 'startFresh'].includes(
          String(request.action),
        )
      ) {
        if (request.token !== current.token) throw Error('QC source changed');
        current.token = (++generation).toString(16).padStart(64, '0');
      }
      if (request.action === 'save') {
        current.values = structuredClone(request.values) as ProjectStageQcForm;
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
          values: newProjectStageQcForm(),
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
            throw Error('QC source changed before photo import');
          const values = structuredClone(request.values) as ProjectStageQcForm;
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
            (part + 1) * PROJECT_STAGE_QC_CHUNK,
          );
          return {
            supported: true,
            projectId,
            stageId: target.stageId,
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
    set current(value: ProjectStageQcView) {
      current = value;
    },
  };
}
const open = (n: ReturnType<typeof native>) =>
  openProjectStageQcSession(
    projectId,
    target.stageId,
    target.index,
    n,
    n.attachment,
  );

describe('immutable retained QC raw values and original receipts', () => {
  it('opens by exact source identity without writing or seeding a passed result, photo or onsite confirmation', async () => {
    const n = native({ ...nativeView(), values: null, canSubmit: false });
    const session = await open(n);
    expect(n.exchange.mock.calls).toEqual([
      [{ action: 'read', projectId, stageId: target.stageId, index: 0 }],
    ]);
    expect(session.view.values).toBeNull();
    expect(session.view.currentValues).toEqual(newProjectStageQcForm());
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('saves unfinished and invalid-submit raw text exactly without manufacturing a command', async () => {
    const n = native();
    const session = await open(n);
    const raw = {
      ...newProjectStageQcForm(),
      notes: '  ' + 'x'.repeat(2001) + '\u0000  ',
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
      if (r.action === 'save' && (r.values as ProjectStageQcForm).notes === 'B')
        await wait;
      return base(r);
    });
    const session = await open(n);
    const b = session.save({ ...form(), notes: 'B' });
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
  it('restores exact raw notes after navigation and queues only once after an explicit click', async () => {
    const n = native();
    const session = await open(n);
    const raw = { ...form(), notes: '  Unchanged onsite measurements  ' };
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
      session.save({ ...form(), notes: 'New actual finding' }),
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
  it('accepts the canonical trimmed receipt while preserving the full original raw remarks', async () => {
    const session = await open(native(doneView()));
    expect(session.view.values?.notes).toBe('  Exact original remarks  ');
    expect(session.view.receipt?.values.notes).toBe('Exact original remarks');
    expect(session.view.currentTarget).toBeNull();
  });
  it.each([
    { reworkRequired: true },
    { photoId: other },
    { submissionId: other },
    { projectId: other },
    { index: 1 },
    { values: { ...doneView().receipt!.values, notes: 'Replaced finding' } },
    { target: { ...target, fieldActor: submissionId } },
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
      decisions: [],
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
      decisions: ['passed', 'failed'],
      photos: [photo],
      canStartCurrent: true,
    });
    const session = await open(n);
    await session.startCurrent();
    expect(session.view.values).toEqual(newProjectStageQcForm());
    expect(session.view.attachment).toBeNull();
    expect(n.exchange.mock.calls[1]![0]).toMatchObject({
      action: 'start',
      target: changed,
      values: newProjectStageQcForm(),
    });
    await expect(session.submit()).rejects.toThrow(/Save an allowed/);
  });
  it('reads archive inventory without a current slot or write token', async () => {
    const n = native(doneView());
    const history = await readProjectStageQcHistory(
      projectId,
      target.stageId,
      0,
      '',
      n,
    );
    expect(history.items[0]?.values).toEqual(form());
    expect(n.exchange.mock.calls[0]![0]).toEqual({
      action: 'history',
      projectId,
      stageId: target.stageId,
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
        index: target.index,
        history: {
          items: [
            {
              id: 'c'.repeat(64),
              status,
              target,
              values: { ...form(), onsite: false },
              attachment: null,
            },
          ],
          next: null,
        },
      });
      await expect(
        readProjectStageQcHistory(projectId, target.stageId, target.index, '', {
          exchange,
        }),
      ).rejects.toThrow(/could not be confirmed/);
      expect(exchange).toHaveBeenCalledTimes(1);
    },
  );
});

describe('isolated QC photograph import and retained preview', () => {
  const identity = { projectId, stageId: target.stageId, index: 0 };
  const file = () =>
    new File(
      [bytes, new Uint8Array(PROJECT_STAGE_QC_CHUNK)],
      'Site 📷 photo.png',
      { type: 'image/png' },
    );
  it('stores full raw inspection at begin, imports exact immutable chunks and seals before queue admission', async () => {
    const n = native();
    const session = await open(n);
    const raw = { ...form(), notes: '  Measured in person  ' };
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
    expect(session.view.values?.notes).toBe(raw.notes);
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
    await expect(first.importPhoto(file(), form())).rejects.toThrow(
      /reply lost/,
    );
    expect(n.current.attachment?.bytes).toBe(PROJECT_STAGE_QC_CHUNK);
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
    await expect(session.importPhoto(file(), form())).rejects.toThrow(
      /storage full/,
    );
    await expect(session.submit()).rejects.toThrow(/retained/);
    expect(n.exchange.mock.calls.map(([r]) => r.action)).toEqual(['read']);
  });
  it('cannot introduce an unimported upload descriptor through raw-save metadata', async () => {
    const n = native();
    const session = await open(n);
    await expect(session.save({ ...form(), photo: upload })).rejects.toThrow(
      /dedicated import/,
    );
    expect(n.exchange).toHaveBeenCalledTimes(1);
    expect(n.attachment.exchange).not.toHaveBeenCalled();
  });
  it('passes exact archive proof for every preview part and rejects altered bytes without a download result', async () => {
    const n = native();
    const session = await open(n);
    await session.importPhoto(file(), form());
    const original = session.view.attachment!;
    const archive = 'd'.repeat(64);
    await readProjectStageQcAttachment(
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
    n.chunks.set(0, Buffer.alloc(PROJECT_STAGE_QC_CHUNK).toString('base64'));
    await expect(session.readPhoto(original)).rejects.toThrow(/does not match/);
  });
  it('refuses a partial photograph preview without reading any bytes', async () => {
    const channel = { exchange: vi.fn() };
    await expect(
      readProjectStageQcAttachment(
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

describe('saved QC source discovery', () => {
  it('lists verified original stage/item names without a current source or queue row', async () => {
    const saved = {
      items: [
        {
          projectId,
          stageId: target.stageId,
          index: 0,
          stageTitle: target.stageTitle,
          title: target.title,
        },
      ],
      next: '4',
    };
    const exchange = vi.fn().mockResolvedValue({ supported: true, saved });
    const reader = openProjectStageQcSaved({ exchange });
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
        openProjectStageQcSaved({ exchange }).read(cursor),
      ).rejects.toThrow();
      expect(exchange).not.toHaveBeenCalled();
    },
  );
});
