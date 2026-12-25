import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import {
  projectDetail,
  projectId,
  photoId,
} from './project-workspace-fixture.mjs';

/** Exercise the actual shared QC controls. This bridge models only retained
 * storage/transport; independent PostgreSQL and Android tests own authority,
 * atomicity, file integrity and canonical finding creation. */
export async function checkProjectStageQc({ context, offline, dir, shell }) {
  const organizationId = 'c1000000-0000-4000-8000-000000000001';
  const userId = 'c2000000-0000-4000-8000-000000000002';
  const stageId = projectDetail.data.stages[0].id;
  const index = 0;
  const identity = { projectId, stageId, index };
  const owner = userId + ':' + organizationId;
  const generation = 'fixture-project-stage-qc';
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
  detail.data.stageExecution[0].status = 'ready_for_qc';
  detail.data.stageQc = {
    canReview: true,
    isOwner: true,
    inspectorAssigned: false,
    records: [],
  };
  detail.stageQcAccess = {
    schemaVersion: 1,
    complete: true,
    submit: true,
    upload: true,
  };
  detail.stageQcSources = [
    {
      stageId,
      stageTitle: detail.data.stages[0].title,
      index,
      title: detail.data.stages[0].inspectionTopics[index],
      fieldCheckId: 'c3000000-0000-4000-8000-000000000003',
      fieldStatus: 'passed',
      fieldActor: 'c4000000-0000-4000-8000-000000000004',
      context: stageId + ':' + 'a'.repeat(32),
      version: 2,
      status: 'ready_for_qc',
      decisions: ['passed', 'failed'],
      blockers: [],
    },
  ];
  detail.stageQcPhotos = [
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
  detail.stageQcReason = null;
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
  const blank = () => ({ decision: '', notes: '', onsite: false, photo: null });
  const source = () => detail.stageQcSources[0] ?? null;
  const target = () => {
    const current = source();
    if (!current) return null;
    const exact = { ...current };
    delete exact.decisions;
    delete exact.blockers;
    return exact;
  };
  const token = () => String(ticket).padStart(64, '0');
  const evidenceKey = (photo) =>
    photo.mediaId + ':' + photo.generation + ':' + photo.version;
  const canonical = (form) => ({
    ...structuredClone(form),
    notes: form.notes.replace(/^ +| +$/g, ''),
  });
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
    assert.ok(original, 'An absent check needs its retained original finding');
    const grant = detail.stageQcAccess.complete && detail.stageQcAccess.submit;
    const same = isDeepStrictEqual(original, current);
    const photo = slot?.values.photo;
    const photoCurrent =
      !photo ||
      photo.kind === 'upload' ||
      detail.stageQcPhotos.some((item) =>
        isDeepStrictEqual({ kind: 'existing', ...item }, photo),
      );
    const status = slot?.status ?? 'draft';
    const conflict = !grant || !current || !same || !photoCurrent;
    const canSave =
      grant && Boolean(current) && status === 'draft' && !conflict;
    const attachment = slot?.attachment ?? null;
    const decisions = current ? structuredClone(source().decisions) : [];
    const canUpload = canSave && detail.stageQcAccess.upload;
    const values = slot?.values;
    const canSubmit =
      canSave &&
      Boolean(
        values?.onsite &&
        decisions.includes(values.decision) &&
        photo &&
        (photo.kind === 'existing'
          ? photoCurrent
          : canUpload && attachment?.complete),
      );
    return {
      supported: true,
      ...identity,
      target: structuredClone(original),
      currentTarget: structuredClone(current),
      token: token(),
      values: structuredClone(values ?? null),
      currentValues: blank(),
      decisions,
      photos: current ? structuredClone(detail.stageQcPhotos) : [],
      status,
      conflict,
      message: conflict
        ? 'The original finding and photograph remain saved for comparison.'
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
        'Fixture storage is full. The earlier inspection remains saved.',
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
      projectStageQcDrafts: 1,
      projectStageQcAttachments: 1,
      projectStageQcCancellations: 1,
    };
    try {
      const input =
        request.projectStageQcDraft ?? request.projectStageQcAttachment;
      if (input) {
        assert.equal(request.generation, generation);
        traffic.push({
          channel: request.projectStageQcDraft ? 'draft' : 'attachment',
          ...structuredClone(input),
        });
        if (input.action === 'list') {
          reply.projectStageQcDraft = {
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
          if (request.projectStageQcAttachment) {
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
              reply.projectStageQcAttachment = view();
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
                throw Error('QC photograph chunk acknowledgement was lost.');
              }
              reply.projectStageQcAttachment = {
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
              reply.projectStageQcAttachment = view();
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
              reply.projectStageQcAttachment = {
                supported: true,
                ...identity,
                upload: input.upload,
                part: input.part,
                data: retained.parts[input.part].toString('base64'),
              };
            } else
              throw Error('Unexpected QC attachment action: ' + input.action);
          } else if (input.action === 'history') {
            reply.projectStageQcDraft = {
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
                throw Error('QC draft acknowledgement was lost.');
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
                  operation: 'stage_qc',
                  projectId,
                  target: structuredClone(slot.target),
                  values: canonical(slot.values),
                },
                projectStageQc: {
                  format: 1,
                  sourceId: 'fixture-qc-source',
                  epoch: 'fixture-qc-epoch',
                },
              });
              submissions++;
              ticket++;
              if (loseSubmit) {
                loseSubmit = false;
                throw Error('QC queue acknowledgement was lost.');
              }
            } else if (input.action === 'checkReceipt') {
              assert.equal(slot.status, 'review');
              lookups++;
              reply.projectStageQcDraft = { ...view(), receiptRequested: true };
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
              assert.deepEqual(input.values, blank());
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
                values: blank(),
                status: 'draft',
                submissionId: null,
                receipt: null,
                attachment: null,
              };
              ticket++;
            } else assert.equal(input.action, 'read');
            reply.projectStageQcDraft ??= view();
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
          'projectStageQcCommand',
          'operationCommand',
        ])
          assert.equal(
            key in request,
            false,
            'QC controls cannot mutate through a generic channel',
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
      projectStageQcSavedAvailable: Boolean(slot),
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(30000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('qcStore', async (request) => {
    const reply = handle(request);
    if (
      request.projectStageQcDraft?.action === 'save' &&
      request.projectStageQcDraft.values.notes === holdSaveNotes
    ) {
      holdSaveNotes = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    if (holdRestart && request.projectStageQcDraft?.action === 'start') {
      holdRestart = false;
      await new Promise((resolve) => {
        releaseRestart = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('qcModules', (request) => ({
    url: request.url,
    options: entries[request.url] ?? null,
  }));
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .qcStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (request.remember) return;
        void window
          .qcModules(request)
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
  const button = (name) => active().getByRole('button', { name, exact: true });
  const result = () =>
    active().getByRole('combobox', { name: 'Site QC result', exact: true });
  const notes = () =>
    active().getByRole('textbox', { name: 'Inspection remarks', exact: true });
  const photos = () =>
    active().getByRole('combobox', {
      name: 'Existing project photograph',
      exact: true,
    });
  const onsite = () =>
    active().getByRole('checkbox', {
      name: 'I personally visited the project site and inspected this item.',
      exact: true,
    });
  const wait = async (
    predicate,
    message = 'Expected retained QC acknowledgement',
  ) => {
    for (let attempt = 0; attempt < 175; attempt++) {
      if (await predicate()) return;
      await page.waitForTimeout(40);
    }
    assert.ok(await predicate(), message);
  };
  const ready = () => wait(async () => !(await notes().isDisabled()));
  const openFinding = async () => {
    await active()
      .locator('summary.pv2-qc-item-head')
      .filter({ hasText: 'Verify founding depth' })
      .click();
    await button('Review saved QC finding').click();
    await ready();
  };
  const review = async () => {
    await button('Review current QC source').click();
    await wait(
      async () => !(await button('Review current QC source').isDisabled()),
    );
  };
  const chooseResult = async (value) => {
    await ready();
    await result().selectOption(value);
    await wait(() => slot?.values.decision === value);
    await ready();
  };
  const writeNotes = async (value) => {
    await ready();
    await notes().fill(value);
    await wait(() => slot?.values.notes === value);
    await ready();
  };
  const confirmVisit = async () => {
    await ready();
    await onsite().check();
    await wait(() => slot?.values.onsite === true);
    await ready();
  };
  await page.goto(rootUrl, { waitUntil: 'domcontentloaded' });
  await active().locator('.pv2-qc-item').waitFor();
  assert.equal(
    traffic.length,
    0,
    'Closed QC controls never seed an inspection or photograph',
  );
  await openFinding();
  assert.equal(writes, 0);
  assert.equal(await result().inputValue(), '');
  assert.equal(await notes().inputValue(), '');
  assert.equal(await onsite().isChecked(), false);
  assert.equal(await photos().inputValue(), '');
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  const originalNotes =
    '  Measured founding depth\n\u00a0Retain these observations  ';
  await writeNotes(originalNotes);
  await chooseResult('passed');
  await photos().selectOption(evidenceKey(detail.stageQcPhotos[0]));
  await wait(() => slot?.values.photo?.kind === 'existing');
  await ready();
  assert.equal(
    await button('Queue saved QC finding').isDisabled(),
    true,
    'Selecting evidence never confirms an on-site visit',
  );
  await confirmVisit();
  const intermediate = originalNotes + '\nIntermediate edit awaiting its reply';
  holdSaveNotes = intermediate;
  await notes().fill(intermediate);
  await wait(() => typeof releaseSave === 'function');
  assert.equal(slot.values.notes, intermediate);
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  await notes().fill(originalNotes);
  assert.equal(await notes().inputValue(), originalNotes);
  releaseSave();
  releaseSave = undefined;
  await wait(
    async () =>
      slot.values.notes === originalNotes &&
      !(await button('Queue saved QC finding').isDisabled()),
    'Reversing to acknowledged remarks must be saved after the older in-flight edit',
  );
  assert.equal(await notes().inputValue(), originalNotes);
  full = true;
  await notes().fill('Visible unsaved tail after storage failure');
  await active()
    .getByText(
      'Fixture storage is full. The earlier inspection remains saved.',
      { exact: true },
    )
    .waitFor();
  assert.equal(slot.values.notes, originalNotes);
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  full = false;
  await review();
  await ready();
  assert.equal(await notes().inputValue(), originalNotes);
  loseSave = true;
  const recoveredNotes =
    originalNotes + '\nRetained despite lost acknowledgement';
  await notes().fill(recoveredNotes);
  await active()
    .getByText('QC draft acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(slot.values.notes, recoveredNotes);
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  await review();
  await ready();
  assert.equal(await notes().inputValue(), recoveredNotes);
  await page.reload();
  await openFinding();
  assert.equal(await notes().inputValue(), recoveredNotes);
  assert.equal(await result().inputValue(), 'passed');
  assert.equal(await onsite().isChecked(), true);
  const raw = structuredClone(slot.values);
  loseSubmit = true;
  await button('Queue saved QC finding').click();
  await active()
    .getByText('QC queue acknowledgement was lost.', { exact: true })
    .waitFor();
  assert.equal(submissions, 1);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].input.values, canonical(raw));
  assert.deepEqual(
    slot.values,
    raw,
    'Deriving a canonical command never rewrites the raw retained remarks',
  );
  assert.equal(await notes().isDisabled(), true);
  await review();
  await wait(
    async () => (await button('Queue saved QC finding').count()) === 0,
  );
  slot.status = 'review';
  rows[0].state = 'review';
  ticket++;
  await review();
  await button('Check original QC receipt').click();
  await wait(() => lookups === 1);
  assert.equal(submissions, 1);
  slot.status = 'done';
  rows[0].state = 'done';
  slot.receipt = {
    ok: true,
    operation: 'stage_qc',
    ...identity,
    submissionId: slot.submissionId,
    reviewId: 'c6000000-0000-4000-8000-000000000006',
    photoId,
    target: structuredClone(slot.target),
    values: canonical(slot.values),
    reworkRequired: false,
  };
  rows[0].receipt = structuredClone(slot.receipt);
  const originalSource = structuredClone(source()),
    originalPhoto = structuredClone(detail.stageQcPhotos[0]);
  detail.stageQcSources = [];
  detail.stageQcPhotos = [];
  update();
  await review();
  await review();
  assert.equal(await button('Start another QC finding').count(), 0);
  assert.deepEqual(slot.values, raw);
  assert.deepEqual(slot.receipt.values, canonical(raw));
  detail.stageQcSources = [{ ...originalSource, version: 4 }];
  detail.stageQcPhotos = [{ ...originalPhoto, version: 2 }];
  update();
  await review();
  await review();
  await button('Start another QC finding').waitFor();
  holdRestart = true;
  await button('Start another QC finding').click();
  await wait(() => typeof releaseRestart === 'function');
  assert.equal(
    await onsite().isChecked(),
    true,
    'Old confirmation stays visible until the durable blank restart is acknowledged',
  );
  assert.equal(await notes().inputValue(), recoveredNotes);
  assert.equal(await notes().isDisabled(), true);
  releaseRestart();
  releaseRestart = undefined;
  await wait(
    async () =>
      !(await notes().isDisabled()) && (await notes().inputValue()) === '',
  );
  assert.equal(await result().inputValue(), '');
  assert.equal(await onsite().isChecked(), false);
  assert.equal(await photos().inputValue(), '');
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  assert.equal(history.length, 1);
  assert.deepEqual(history[0].values, raw);

  await chooseResult('failed');
  const nextNotes =
    '  Correct the separately inspected item\nKeep original photo bytes  ';
  await writeNotes(nextNotes);
  await confirmVisit();
  const uploadBytes = Buffer.concat([png, Buffer.alloc(chunkSize + 17, 117)]);
  const upload = {
    name: 'site-తనిఖీ.png',
    mimeType: 'image/png',
    buffer: uploadBytes,
  };
  losePart = true;
  await active()
    .getByLabel('Inspection photograph', { exact: true })
    .setInputFiles(upload);
  await active()
    .getByText('QC photograph chunk acknowledgement was lost.', { exact: true })
    .waitFor();
  const uploadId = slot.attachment.key;
  assert.equal(slot.attachment.name, upload.name);
  assert.equal(slot.attachment.bytes, chunkSize);
  assert.equal(slot.attachment.complete, false);
  assert.equal(slot.values.notes, nextNotes);
  assert.equal(slot.values.photo.sha256, digest(uploadBytes));
  assert.equal(await button('Queue saved QC finding').isDisabled(), true);
  await page.reload();
  await openFinding();
  assert.equal(slot.attachment.key, uploadId);
  assert.equal(await notes().inputValue(), nextNotes);
  assert.equal(await onsite().isChecked(), true);
  const partsBefore = traffic.filter(
    (item) => item.channel === 'attachment' && item.action === 'part',
  ).length;
  await active()
    .getByLabel('Inspection photograph', { exact: true })
    .setInputFiles(upload);
  await wait(() => slot.attachment.complete);
  await ready();
  assert.equal(
    slot.attachment.key,
    uploadId,
    'Reselecting the exact interrupted file keeps its original import identity',
  );
  assert.equal(imports.size, 1);
  assert.equal(
    traffic.filter(
      (item) => item.channel === 'attachment' && item.action === 'part',
    ).length,
    partsBefore + 1,
    'The already retained first chunk is not restarted',
  );
  assert.equal(slot.attachment.bytes, uploadBytes.length);
  assert.deepEqual(Buffer.concat(imports.get(uploadId).parts), uploadBytes);
  const uploadRaw = structuredClone(slot.values);
  await button('Queue saved QC finding').click();
  await wait(() => submissions === 2);
  await wait(
    async () => (await button('Queue saved QC finding').count()) === 0,
  );
  assert.deepEqual(rows[1].input.values, canonical(uploadRaw));
  assert.deepEqual(slot.values, uploadRaw);
  assert.equal(
    detail.data.stageExecution[0].status,
    'ready_for_qc',
    'Queueing a failed finding does not fabricate a server stage transition',
  );
  assert.equal(detail.data.stageQc.records.length, 0);
  assert.deepEqual(rows[0].input.values, canonical(raw));
  assert.deepEqual(history[0].values, raw);
  assert.deepEqual(mutations, []);
  assert.deepEqual(errors, []);
  assert.equal(documents, 3);
  await page.close();
  console.log(
    (offline ? 'offline' : 'online') +
      ' retained on-site QC: blank confirmation, raw evidence restore, lost replies, exact receipt, removed source and resumable original photo import',
  );
}
