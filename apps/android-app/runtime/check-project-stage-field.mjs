import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  projectDetail,
  projectId,
  photoId,
} from './project-workspace-fixture.mjs';

/** Exercise the actual shared field controls. This bridge models only retained
 * storage/transport; independent PostgreSQL and Android tests own authority,
 * atomicity, file integrity and canonical finding creation. */
export async function checkProjectStageField({ context, offline, dir, shell }) {
  const organizationId = 'c1000000-0000-4000-8000-000000000001';
  const userId = 'c2000000-0000-4000-8000-000000000002';
  const stageId = projectDetail.data.stages[0].id;
  const index = 0;
  const identity = { projectId, stageId, kind: 'work', index };
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-project-stage-field';
  const rootUrl =
    'https://local.test/dashboard/projects/' + projectId + '/timeline';
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  );
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const chunkSize = 192 * 1024;
  const detail = structuredClone(projectDetail);
  detail.data.org = organizationId;
  detail.data.flow.userId = userId;
  detail.data.stageExecution[0].status = 'in_progress';
  detail.data.stageProgress.work = [
    { stage_id: stageId, index, status: 'in_progress' },
  ];
  detail.data.stageQc = {
    canReview: true,
    isOwner: true,
    inspectorAssigned: false,
    records: [],
  };
  detail.stageFieldAccess = {
    schemaVersion: 1,
    complete: true,
    submit: true,
    upload: true,
  };
  const blank = () => ({
    action: '',
    note: '',
    measurements: [],
    userId: '',
    crew: '',
    reason: '',
    changeOrderId: '',
    title: '',
    photo: null,
  });
  const workSource = {
    stageId,
    stageTitle: detail.data.stages[0].title,
    kind: 'work',
    index,
    title: detail.data.stages[0].activities[index],
    context: stageId + ':' + 'a'.repeat(32),
    version: 2,
    stageStatus: 'in_progress',
    status: 'in_progress',
    recordId: null,
    actorId: null,
    assigneeId: null,
    photo: null,
    actions: ['pause', 'measure', 'complete', 'assign', 'skip', 'add_optional'],
    blockers: [],
    currentValues: blank(),
  };
  detail.stageFieldSources = [
    workSource,
    {
      ...structuredClone(workSource),
      kind: 'activity',
      actions: ['done', 'reopen'],
    },
    {
      ...structuredClone(workSource),
      kind: 'check',
      title: detail.data.stages[0].inspectionTopics[0],
      status: 'pending',
      actions: ['done', 'failed', 'reopen'],
    },
  ];
  detail.stageFieldPhotos = [
    {
      mediaId: photoId,
      generation: 'c5000000-0000-4000-8000-000000000005',
      version: 1,
      filename: 'foundation-progress.png',
      mime: 'image/png',
      byteSize: png.length,
      sha256: digest(png),
    },
  ];
  detail.stageFieldReason = null;
  const entries = {};
  let version = 0,
    ticket = 0,
    documents = 0,
    writes = 0,
    submissions = 0,
    lookups = 0;
  let slot = null,
    full = false,
    loseSave = false,
    loseSubmit = false,
    losePart = false;
  let holdRestart = false,
    releaseRestart;
  let holdSaveNotes = null,
    releaseSave;
  const rows = [],
    history = [],
    traffic = [],
    mutations = [],
    errors = [];
  const imports = new Map();
  const source = () => detail.stageFieldSources[0] ?? null;
  const target = () => {
    const current = source();
    if (!current) return null;
    const exact = { ...current };
    delete exact.actions;
    delete exact.currentValues;
    delete exact.blockers;
    return exact;
  };
  const token = () => String(ticket).padStart(64, '0');
  const evidenceKey = (photo) =>
    photo.mediaId + ':' + photo.generation + ':' + photo.version;
  const canonical = (form) => structuredClone(form);
  function update() {
    entries[rootUrl] = {
      module: 'project-workspaces:' + projectId,
      version: String(++version).padStart(64, '0'),
      verified: Date.now(),
      persistViews: true,
      props: structuredClone(detail),
      shell: { ...shell, currentHref: '/dashboard/projects' },
    };
    ticket++;
  }
  update();
  function view() {
    const current = target(),
      original = slot?.target ?? current;
    assert.ok(
      original,
      'An absent field source needs its retained original command',
    );
    const grant =
      detail.stageFieldAccess.complete && detail.stageFieldAccess.submit;
    const same = isDeepStrictEqual(original, current);
    const photo = slot?.values.photo;
    const photoCurrent =
      !photo ||
      photo.kind === 'upload' ||
      detail.stageFieldPhotos.some((item) =>
        isDeepStrictEqual({ kind: 'existing', ...item }, photo),
      );
    const status = slot?.status ?? 'draft';
    const conflict = !grant || !current || !same || !photoCurrent;
    const canSave =
      grant && Boolean(current) && status === 'draft' && !conflict;
    const attachment = slot?.attachment ?? null;
    const actions = current ? structuredClone(source().actions) : [];
    const canUpload = canSave && detail.stageFieldAccess.upload;
    const values = slot?.values;
    // Native command validation is covered separately. This transport model
    // requires the selected evidence only for the action that consumes it.
    const usesPhoto = values?.action === 'complete';
    const canSubmit =
      canSave &&
      Boolean(actions.includes(values?.action)) &&
      (!['measure', 'complete'].includes(values?.action) ||
        values.measurements.every(
          (row) =>
            row.value.trim() === '' ||
            (/^-?\d{1,7}(\.\d{1,3})?$/.test(row.value.trim()) &&
              row.label.trim().length >= 2),
        )) &&
      (!usesPhoto ||
        Boolean(
          photo &&
          (photo.kind === 'existing'
            ? photoCurrent
            : canUpload && attachment?.complete),
        ));
    return {
      supported: true,
      ...identity,
      target: structuredClone(original),
      currentTarget: structuredClone(current),
      token: token(),
      values: structuredClone(values ?? null),
      currentValues: structuredClone(source()?.currentValues ?? blank()),
      actions,
      photos: current ? structuredClone(detail.stageFieldPhotos) : [],
      status,
      conflict,
      message: conflict
        ? 'The original field command and photograph remain saved for comparison.'
        : '',
      canSave,
      canUpload,
      canSubmit,
      canStartCurrent: Boolean(grant && current && status === 'done' && !same),
      canStartFresh: Boolean(
        grant && current && slot && status === 'draft' && conflict,
      ),
      submissionId: slot?.submissionId ?? null,
      receipt: structuredClone(slot?.receipt ?? null),
      attachment: structuredClone(attachment),
    };
  }
  function save(values) {
    assert.equal(view().canSave, true);
    if (full)
      throw Error(
        'Fixture storage is full. The earlier field command remains saved.',
      );
    slot = {
      target: structuredClone(target()),
      values: structuredClone(values),
      status: 'draft',
      submissionId: null,
      receipt: null,
      attachment:
        values.photo?.kind === 'upload' ? (slot?.attachment ?? null) : null,
    };
    ticket++;
    writes++;
  }
  function handle(request) {
    assert.equal(request.owner, owner);
    const reply = {
      id: request.id,
      ok: true,
      generation,
      projectStageFieldDrafts: 1,
      projectStageFieldAttachments: 1,
      projectStageFieldCancellations: 1,
    };
    try {
      const input =
        request.projectStageFieldDraft ?? request.projectStageFieldAttachment;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push({
          channel: request.projectStageFieldDraft ? 'draft' : 'attachment',
          ...structuredClone(input),
        });
        if (input.action === 'list') {
          reply.projectStageFieldDraft = {
            supported: true,
            saved: {
              items: slot
                ? [
                    {
                      ...identity,
                      stageTitle: slot.target.stageTitle,
                      title: slot.target.title,
                    },
                  ]
                : [],
              next: null,
            },
          };
        } else {
          for (const [key, value] of Object.entries(identity))
            assert.equal(input[key], value);
          if (request.projectStageFieldAttachment) {
            if (input.action === 'begin') {
              assert.equal(view().canUpload, true);
              assert.equal(input.token, token());
              assert.deepEqual(input.target, target());
              assert.match(input.upload, /^[a-f0-9-]{36}$/);
              const prior = imports.get(input.upload);
              if (prior) {
                assert.equal(prior.name, input.name);
                assert.deepEqual(prior.photo, input.values.photo);
              }
              save(input.values);
              if (!prior)
                imports.set(input.upload, {
                  name: input.name,
                  photo: structuredClone(input.values.photo),
                  parts: [],
                  complete: false,
                });
              const retained = imports.get(input.upload);
              slot.attachment = {
                key: input.upload,
                name: input.name,
                photo: structuredClone(retained.photo),
                bytes: retained.parts.reduce(
                  (sum, part) => sum + part.length,
                  0,
                ),
                complete: retained.complete,
              };
              reply.projectStageFieldAttachment = view();
            } else if (input.action === 'part') {
              const retained = imports.get(input.upload);
              assert.ok(retained && slot?.attachment?.key === input.upload);
              const bytes = Buffer.from(input.data, 'base64');
              assert.ok(bytes.length > 0 && bytes.length <= chunkSize);
              assert.ok(input.part <= retained.parts.length);
              if (input.part < retained.parts.length)
                assert.deepEqual(bytes, retained.parts[input.part]);
              else retained.parts.push(bytes);
              slot.attachment.bytes = retained.parts.reduce(
                (sum, part) => sum + part.length,
                0,
              );
              assert.ok(slot.attachment.bytes <= retained.photo.byteSize);
              ticket++;
              if (losePart) {
                losePart = false;
                throw Error('field photograph chunk acknowledgement was lost.');
              }
              reply.projectStageFieldAttachment = {
                supported: true,
                ...identity,
                upload: input.upload,
                part: input.part,
                bytes: slot.attachment.bytes,
                complete: false,
              };
            } else if (input.action === 'seal') {
              const retained = imports.get(input.upload);
              assert.ok(retained && slot?.attachment?.key === input.upload);
              const bytes = Buffer.concat(retained.parts);
              assert.equal(bytes.length, retained.photo.byteSize);
              assert.equal(digest(bytes), retained.photo.sha256);
              retained.complete = true;
              slot.attachment.complete = true;
              ticket++;
              reply.projectStageFieldAttachment = view();
            } else if (input.action === 'read') {
              const retained = imports.get(input.upload);
              assert.ok(retained?.complete);
              assert.ok(
                slot?.attachment?.key === input.upload ||
                  history.some(
                    (copy) =>
                      copy.id === input.archive &&
                      copy.attachment?.key === input.upload,
                  ),
              );
              reply.projectStageFieldAttachment = {
                supported: true,
                ...identity,
                upload: input.upload,
                part: input.part,
                data: retained.parts[input.part].toString('base64'),
              };
            } else
              throw Error(
                'Unexpected field attachment action: ' + input.action,
              );
          } else if (input.action === 'history') {
            reply.projectStageFieldDraft = {
              supported: true,
              ...identity,
              history: { items: structuredClone(history), next: null },
            };
          } else {
            if (
              [
                'save',
                'submit',
                'start',
                'startFresh',
                'checkReceipt',
              ].includes(input.action)
            )
              assert.equal(input.token, token());
            if (input.action === 'save') {
              assert.deepEqual(input.target, target());
              save(input.values);
              if (loseSave) {
                loseSave = false;
                throw Error('field draft acknowledgement was lost.');
              }
            } else if (input.action === 'submit') {
              assert.equal(view().canSubmit, true);
              assert.deepEqual(input.target, target());
              assert.match(input.submission, /^[a-f0-9-]{36}$/);
              slot.status = 'pending';
              slot.submissionId = input.submission;
              rows.push({
                key: input.submission,
                kind: 'site',
                state: 'pending',
                created: Date.now(),
                input: {
                  operation: 'stage_field',
                  projectId,
                  target: structuredClone(slot.target),
                  values: canonical(slot.values),
                },
                projectStageField: {
                  format: 1,
                  sourceId: 'fixture-field-source',
                  epoch: 'fixture-field-epoch',
                },
              });
              submissions++;
              ticket++;
              if (loseSubmit) {
                loseSubmit = false;
                throw Error('field queue acknowledgement was lost.');
              }
            } else if (input.action === 'checkReceipt') {
              assert.equal(slot.status, 'review');
              lookups++;
              reply.projectStageFieldDraft = {
                ...view(),
                receiptRequested: true,
              };
            } else if (
              input.action === 'start' ||
              input.action === 'startFresh'
            ) {
              assert.equal(
                input.action === 'start'
                  ? view().canStartCurrent
                  : view().canStartFresh,
                true,
              );
              assert.deepEqual(input.target, target());
              assert.deepEqual(input.values, source().currentValues);
              assert.match(input.restart, /^[a-f0-9-]{36}$/);
              history.push({
                id: digest(input.restart),
                status: slot.status,
                target: structuredClone(slot.target),
                values: structuredClone(slot.values),
                attachment: structuredClone(slot.attachment),
              });
              slot = {
                target: structuredClone(target()),
                values: structuredClone(source().currentValues),
                status: 'draft',
                submissionId: null,
                receipt: null,
                attachment: null,
              };
              ticket++;
            } else assert.equal(input.action, 'read');
            reply.projectStageFieldDraft ??= view();
          }
        }
      } else {
        for (const key of [
          'enqueue',
          'save',
          'remove',
          'file',
          'fileRead',
          'recover',
          'recovery',
          'projectStageFieldCommand',
          'operationCommand',
        ])
          assert.equal(
            key in request,
            false,
            'field controls cannot mutate through a generic channel',
          );
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      rows: structuredClone(rows),
      version: ticket,
      projectStageFieldSavedAvailable: Boolean(slot),
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('fieldStore', async (request) => {
    const reply = handle(request);
    if (
      request.projectStageFieldDraft?.action === 'save' &&
      request.projectStageFieldDraft.values.note === holdSaveNotes
    ) {
      holdSaveNotes = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    if (holdRestart && request.projectStageFieldDraft?.action === 'start') {
      holdRestart = false;
      await new Promise((resolve) => {
        releaseRestart = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('fieldModules', (request) => ({
    url: request.url,
    options: entries[request.url] ?? null,
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .fieldStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        void window
          .fieldModules(request)
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()))
      mutations.push({ method: request.method(), url: url.href });
    if (url.href === rootUrl) {
      documents++;
      return route.fulfill({
        contentType: 'text/html',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(entries[rootUrl])}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        body: await readFile(new URL(url.pathname.slice(1), dir)),
        contentType: url.pathname.endsWith('js')
          ? 'application/javascript'
          : 'text/css',
      });
    if (
      url.pathname ===
      '/dashboard/projects/' + projectId + '/site/media/' + photoId
    )
      return route.fulfill({ contentType: 'image/png', body: png });
    errors.push(url.href);
    return route.abort();
  });
  const active = () => page.locator('main.pv2-page:visible');
  const work = () =>
    active()
      .locator('article.pf-work')
      .filter({ hasText: 'Excavate foundation trenches' });
  const button = (name) => work().getByRole('button', { name, exact: true });
  const result = () =>
    work().getByRole('combobox', { name: 'Field action', exact: true });
  const notes = () =>
    work().getByRole('textbox', { name: 'Work note', exact: true });
  const photos = () =>
    work().getByRole('combobox', {
      name: 'Existing field photograph',
      exact: true,
    });
  const measurement = (key) =>
    work().getByRole('textbox', {
      name: 'Measurement ' + key + ' 1',
      exact: true,
    });
  const wait = async (
    predicate,
    message = 'Expected retained field acknowledgement',
  ) => {
    for (let attempt = 0; attempt < 175; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () => wait(async () => !(await notes().isDisabled()));
  const openFinding = async () => {
    await button('Review saved field command').click();
    await ready();
  };
  const review = async () => {
    await button('Review current field source').click();
    await wait(
      async () => !(await button('Review current field source').isDisabled()),
    );
  };
  const chooseResult = async (value) => {
    await ready();
    await result().selectOption(value);
    await wait(() => slot?.values.action === value);
    await ready();
  };
  const writeNotes = async (value) => {
    await ready();
    await notes().fill(value);
    await wait(() => slot?.values.note === value);
    await ready();
  };
  const writeMeasurement = async (key, value) => {
    await ready();
    await measurement(key).fill(value);
    await wait(() => slot?.values.measurements[0]?.[key] === value);
    await ready();
  };
  await page.goto(rootUrl, { waitUntil: 'domcontentloaded' });
  await work().waitFor();
  assert.equal(
    traffic.length,
    0,
    'Closed field controls never seed a command or photograph',
  );
  await openFinding();
  assert.equal(writes, 0);
  assert.equal(await result().inputValue(), '');
  assert.equal(await notes().inputValue(), '');
  assert.equal(await photos().inputValue(), '');
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  const originalNotes =
    '  Measured founding depth\n\u00a0Retain these observations  ';
  await writeNotes(originalNotes);
  await chooseResult('complete');
  await button('Add measurement').click();
  await wait(() => slot?.values.measurements.length === 1);
  await writeMeasurement('label', '  Foundation depth  ');
  await writeMeasurement('value', '1e');
  await writeMeasurement('unit', 'mm');
  await photos().selectOption(evidenceKey(detail.stageFieldPhotos[0]));
  await wait(() => slot?.values.photo?.kind === 'existing');
  await ready();
  assert.equal(
    await button('Queue saved field command').isDisabled(),
    true,
    'An unfinished measurement is retained but cannot complete work',
  );
  await page.reload();
  await openFinding();
  assert.equal(await measurement('value').inputValue(), '1e');
  assert.equal(await notes().inputValue(), originalNotes);
  await writeMeasurement('value', ' 00012.300 ');
  await wait(
    async () => !(await button('Queue saved field command').isDisabled()),
  );
  const intermediate = originalNotes + '\nIntermediate edit awaiting its reply';
  holdSaveNotes = intermediate;
  await notes().fill(intermediate);
  await wait(() => typeof releaseSave === 'function');
  assert.equal(slot.values.note, intermediate);
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  await notes().fill(originalNotes);
  assert.equal(await notes().inputValue(), originalNotes);
  releaseSave();
  releaseSave = undefined;
  await wait(
    async () =>
      slot.values.note === originalNotes &&
      !(await button('Queue saved field command').isDisabled()),
    'Reversing to acknowledged raw text must save after the older in-flight edit',
  );
  full = true;
  await notes().fill('Visible unsaved tail after storage failure');
  await work()
    .getByText(
      'Fixture storage is full. The earlier field command remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(slot.values.note, originalNotes);
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  full = false;
  await review();
  await ready();
  assert.equal(await notes().inputValue(), originalNotes);
  loseSave = true;
  const recoveredNotes =
    originalNotes + '\nRetained despite lost acknowledgement';
  await notes().fill(recoveredNotes);
  await work()
    .getByText('field draft acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(slot.values.note, recoveredNotes);
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  await review();
  await ready();
  assert.equal(await notes().inputValue(), recoveredNotes);
  await page.reload();
  await openFinding();
  assert.equal(await notes().inputValue(), recoveredNotes);
  assert.equal(await result().inputValue(), 'complete');
  assert.equal(await measurement('value').inputValue(), ' 00012.300 ');
  const raw = structuredClone(slot.values);
  loseSubmit = true;
  await button('Queue saved field command').click();
  await work()
    .getByText('field queue acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 1);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].input.values, raw);
  assert.deepEqual(
    slot.values,
    raw,
    'Queueing preserves the exact raw form, including untrimmed measurements',
  );
  assert.equal(await notes().isDisabled(), true);
  await review();
  await wait(
    async () => (await button('Queue saved field command').count()) === 0,
  );
  slot.status = 'review';
  rows[0].state = 'review';
  ticket++;
  await review();
  await button('Check original field receipt').click();
  await wait(() => lookups === 1);
  assert.equal(submissions, 1);
  slot.status = 'done';
  rows[0].state = 'done';
  slot.receipt = {
    ok: true,
    operation: 'stage_field',
    ...identity,
    submissionId: slot.submissionId,
    recordId: null,
    resultIndex: index,
    status: 'completed',
    photoId,
    target: structuredClone(slot.target),
    values: structuredClone(raw),
  };
  rows[0].receipt = structuredClone(slot.receipt);
  const originalSources = structuredClone(detail.stageFieldSources),
    originalPhoto = structuredClone(detail.stageFieldPhotos[0]);
  detail.stageFieldSources = [];
  detail.stageFieldPhotos = [];
  update();
  await review();
  await review();
  assert.equal(await button('Start another field command').count(), 0);
  assert.deepEqual(slot.values, raw);
  assert.deepEqual(slot.receipt.values, raw);
  detail.stageFieldSources = originalSources.map((item) => ({
    ...item,
    version: 4,
  }));
  detail.stageFieldPhotos = [{ ...originalPhoto, version: 2 }];
  const seedNote = 'Current source retained from the server';
  detail.stageFieldSources[0].currentValues.note = seedNote;
  update();
  await review();
  await review();
  await button('Start another field command').waitFor();
  holdRestart = true;
  await button('Start another field command').click();
  await wait(() => typeof releaseRestart === 'function');
  assert.equal(
    await notes().inputValue(),
    recoveredNotes,
    'The original command stays visible until durable replacement acknowledgement',
  );
  assert.equal(await notes().isDisabled(), true);
  releaseRestart();
  releaseRestart = undefined;
  await wait(
    async () =>
      !(await notes().isDisabled()) &&
      (await notes().inputValue()) === seedNote,
  );
  assert.equal(await result().inputValue(), '');
  assert.equal(await photos().inputValue(), '');
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].values, raw);
  await chooseResult('complete');
  const nextNotes =
    '  Correct the separately measured work\nKeep original photo bytes  ';
  await writeNotes(nextNotes);
  const uploadBytes = Buffer.concat([png, Buffer.alloc(chunkSize + 17, 117)]);
  const upload = {
    name: 'site-తనిఖీ.png',
    mimeType: 'image/png',
    buffer: uploadBytes,
  };
  losePart = true;
  await work()
    .getByLabel('Field photograph', { exact: true })
    .setInputFiles(upload);
  await work()
    .getByText('field photograph chunk acknowledgement was lost.', {
      exact: true,
    })
    .waitFor();
  const uploadId = slot.attachment.key;
  assert.equal(slot.attachment.name, upload.name);
  assert.equal(slot.attachment.bytes, chunkSize);
  assert.equal(slot.attachment.complete, false);
  assert.equal(slot.values.note, nextNotes);
  assert.equal(slot.values.photo.sha256, digest(uploadBytes));
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  await page.reload();
  await openFinding();
  assert.equal(slot.attachment.key, uploadId);
  assert.equal(await notes().inputValue(), nextNotes);
  await chooseResult('pause');
  await wait(
    async () => !(await button('Queue saved field command').isDisabled()),
  );
  assert.equal(
    slot.attachment.complete,
    false,
    'An unrelated pause retains the selected partial photo without requiring an upload',
  );
  await chooseResult('complete');
  assert.equal(await button('Queue saved field command').isDisabled(), true);
  const partsBefore = traffic.filter(
    (item) => item.channel === 'attachment' && item.action === 'part',
  ).length;
  await work()
    .getByLabel('Field photograph', { exact: true })
    .setInputFiles(upload);
  await wait(() => slot.attachment.complete);
  await ready();
  assert.equal(
    slot.attachment.key,
    uploadId,
    'Reselecting an interrupted file keeps its original import identity',
  );
  assert.equal(imports.size, 1);
  assert.equal(
    traffic.filter(
      (item) => item.channel === 'attachment' && item.action === 'part',
    ).length,
    partsBefore + 1,
    'The retained first chunk is not restarted',
  );
  assert.equal(slot.attachment.bytes, uploadBytes.length);
  assert.deepEqual(Buffer.concat(imports.get(uploadId).parts), uploadBytes);
  const uploadRaw = structuredClone(slot.values);
  await button('Queue saved field command').click();
  await wait(() => submissions === 2);
  await wait(
    async () => (await button('Queue saved field command').count()) === 0,
  );
  assert.deepEqual(rows[1].input.values, uploadRaw);
  assert.deepEqual(slot.values, uploadRaw);
  assert.equal(
    detail.data.stageExecution[0].status,
    'in_progress',
    'Queueing completion never fabricates a canonical stage transition',
  );
  assert.equal(detail.data.stageProgress.work[0].status, 'in_progress');
  assert.equal(detail.data.stageQc.records.length, 0);
  assert.deepEqual(rows[0].input.values, raw);
  assert.deepEqual(history[0].values, raw);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 4);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' retained field command: raw measurements, lost replies, exact receipt, removed source and resumable photo with action-specific upload',
  );
}
