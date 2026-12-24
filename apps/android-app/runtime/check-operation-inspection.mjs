import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Exercises the actual bundled UI with a synthetic native transport. Physical
 * storage, native dispatch, and canonical transactions have separate suites. */
export async function checkOperationInspection({
  context,
  offline,
  dir,
  shell,
}) {
  const compiled = await build({
    stdin: {
      contents: [
        'operation-inspection-ui.test-fixtures',
        'operation-inspection-model',
        'operation-inspection-form',
        'operation-inspection-command',
        'operation-inspection-native',
        'operation-inspection-review',
      ]
        .map(
          (name) =>
            `export * from '../../business-app/src/app/dashboard/operations/${name}.ts';`,
        )
        .join(''),
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const api = await import(
    'data:text/javascript;base64,' +
      Buffer.from(compiled.outputFiles[0].contents).toString('base64')
  );
  const {
    inspectionIds: ids,
    inspectionUiId: id,
    inspectionUiToken: contextToken,
    inspectionWorkspace,
    inspectionIdentity,
    inspectionView,
    inspectionReadyView,
    inspectionReceipt,
    inspectionQueuedRow,
    inspectionRecord,
    operationInspectionIndex,
    operationInspectionIdentityFrom,
    operationInspectionSubmission,
    operationInspectionLink,
    parseOperationInspectionRaw,
    operationInspectionEmptyChoices,
    sameOperationInspectionReview,
    decodeOperationInspectionView,
  } = api;
  let workspace = inspectionWorkspace();
  const owner = ids.actor + ':' + ids.organization,
    slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map(),
    store = { version: 0, rows: [] },
    traffic = [],
    requests = [],
    errors = [],
    network = [],
    moduleReads = [],
    digest = (value) =>
      createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    key = (identity) => {
      const value = operationInspectionIdentityFrom(identity);
      return [
        value.operation,
        value.projectId,
        value.mode,
        value.recordId,
      ].join(':');
    },
    clone = (value) => structuredClone(value),
    seedContext = clone(workspace);
  let version = 1,
    generation = 'inspection-fixture',
    documents = 0,
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    capacityRecord = null,
    holdNote = null,
    releaseSave;
  function view(identity) {
    const slot = slots.get(key(identity));
    const result = inspectionView(identity, workspace, {
      values: clone(slot?.values ?? null),
      review: clone(slot?.review ?? null),
      status: slot?.status ?? 'draft',
      submissionId: slot?.submissionId ?? null,
      receipt: clone(slot?.receipt ?? null),
    });
    if (identity.recordId === capacityRecord)
      Object.assign(result, {
        currentValues:
          identity.mode === 'creation' ? result.currentValues : null,
        currentReview: null,
        currentSource: null,
        currentTarget: null,
        currentChoices: operationInspectionEmptyChoices(),
        canReview: false,
        canSubmit: false,
        canStartCurrent: false,
        conflict: true,
        message:
          'This inspection is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source.',
      });
    result.token = digest([
      identity,
      result.currentReview,
      result.currentChoices,
      result.currentValues,
      slot ?? null,
    ]);
    return result;
  }
  const token = (identity) => view(identity).token;
  const strict = (identity) => {
    const slot = slots.get(key(identity));
    assert.ok(slot);
    return operationInspectionSubmission(identity, slot.values, slot.review);
  };
  function archive(identity, status) {
    const slot = slots.get(key(identity)),
      original = view(identity),
      items = histories.get(key(identity)) ?? [];
    const item = {
      id: digest([identity, items.length, status, slot]),
      status,
      values: clone(slot.values),
      review: clone(slot.review),
      source: clone(original.source),
      target: clone(original.target),
      submissionId: slot.submissionId ?? null,
      receipt: status === 'done' ? clone(slot.receipt) : null,
    };
    histories.set(key(identity), [...items, item]);
    return item.id;
  }
  const paginate = (items, cursor) => {
    const offset = Number(cursor ?? 0);
    return {
      items: clone(items.slice(offset, offset + 4)),
      nextCursor: offset + 4 < items.length ? String(offset + 4) : null,
    };
  };
  function cancellation(identity, submission) {
    if (cancellations.has(submission))
      return clone(cancellations.get(submission));
    const slot = slots.get(key(identity)),
      original = strict(identity);
    assert.equal(slot.submissionId, submission);
    return {
      supported: true,
      ...identity,
      key: submission,
      target: clone(original.command.target),
      source: clone(original.source),
      values: clone(slot.values),
      status: slot.status,
      token: digest([identity, submission, slot]),
      canCancel: slot.status === 'pending' && !slot.attempted,
      reason: slot.attempted
        ? 'May already have been dispatched.'
        : 'Native proof confirms this original was never dispatched.',
      archive: null,
      cancellation: null,
    };
  }
  const protectedIdentity = inspectionIdentity('inspection_approve'),
    protectedSeed = inspectionReadyView(protectedIdentity, seedContext),
    protectedReceipt = inspectionReceipt(
      protectedIdentity,
      protectedSeed.values,
      protectedSeed.review,
      id(110),
    ),
    protectedOriginal = {
      supported: true,
      ref: {
        family: 'operation_inspection',
        sourceMenu: 'a'.repeat(64),
        ...protectedIdentity,
      },
      token: 'b'.repeat(64),
      status: 'review',
      target: clone(protectedSeed.target),
      values: clone(protectedSeed.values),
      review: clone(protectedSeed.review),
      source: clone(protectedSeed.source),
      submissionId: id(110),
      receipt: null,
      attachments: null,
      readOnly: true,
      canSave: false,
      canSubmit: false,
      canCancel: false,
      canCheckReceipt: true,
      hasHistory: true,
      message: 'Exact original inspection only',
    },
    protectedHistory = Array.from({ length: 5 }, (_, n) => ({
      id: digest(['earlier inspection', n]),
      status: 'draft',
      target: clone(protectedSeed.target),
      values: {
        ...clone(protectedSeed.values),
        notes: '  Earlier inspection ' + n + '\nOriginal line  ',
      },
      review: clone(protectedSeed.review),
      source: clone(protectedSeed.source),
      submissionId: null,
      receipt: null,
      attachments: null,
    }));
  function legacy(family, status, number) {
    const creation = family === 'legacy_inspection_creation';
    return {
      supported: true,
      ref: {
        family,
        sourceMenu: 'a'.repeat(64),
        projectId: ids.project,
        key: id(number),
      },
      token: digest([family, status]),
      status,
      target: null,
      values: null,
      receipt: null,
      attachments: null,
      submissionId: id(number),
      readOnly: true,
      canSave: false,
      canSubmit: false,
      canCancel: false,
      canCheckReceipt: false,
      canRestore: false,
      canRequeue: false,
      hasHistory: false,
      legacyInput: {
        section: creation ? 'operation_create' : 'operations',
        values: {
          action: creation ? 'inspection_create' : 'inspection_save',
          input: creation
            ? {
                project_id: ids.project,
                template_id: ids.template,
                inspector_id: ids.actor,
                inspection_date: '2026-02-',
                notes: '  Original legacy inspection  ',
              }
            : {
                id: ids.inspection,
                version: '1',
                results: [
                  {
                    key: 'finish',
                    result: 'not_checked',
                    note: '  Untouched original note  ',
                  },
                ],
                notes: '  Original legacy inspection  ',
              },
        },
      },
      legacyAcknowledgment:
        status === 'done'
          ? {
              kind: 'stored_legacy_evidence',
              remoteId: ids.inspection,
              acknowledgedVersion: 2,
              receipt: { stored: 'legacy only' },
            }
          : null,
      message: 'Stored evidence only',
    };
  }
  const protectedOriginals = [
      protectedOriginal,
      legacy('legacy_inspection_record', 'done', 111),
      legacy('legacy_inspection_creation', 'draft', 112),
    ],
    protectedTitles = [
      'Earlier typed inspection original',
      'Legacy inspection record evidence',
      'Legacy inspection creation draft',
    ],
    chooserUrl =
      'https://local.test/dashboard/operations/command/inspection_create',
    creationUrl = chooserUrl + '?project=' + ids.project,
    commandUrl = (identity) =>
      'https://local.test' + operationInspectionLink(identity),
    detailUrl = (recordId) =>
      'https://local.test/dashboard/operations/project_inspections/' + recordId;
  function options(url) {
    const parsed = new URL(url),
      base = {
        version: String(version).padStart(64, '0'),
        verified: Date.now(),
        persistViews: true,
        shell: { ...shell, currentHref: '/dashboard/operations' },
      };
    if (parsed.href === chooserUrl)
      return {
        ...base,
        module: 'operation-inspection-project-chooser',
        props: {
          action: 'inspection_create',
          projects: [
            { id: ids.project, label: 'Authorized inspection project' },
          ],
          local: true,
        },
      };
    if (
      parsed.pathname.startsWith('/dashboard/operations/project_inspections/')
    ) {
      const recordId = parsed.pathname.split('/').at(-1),
        entry = workspace.records.find((item) => item.record.id === recordId);
      return {
        ...base,
        module: 'project_inspections',
        props: {
          entity: 'project_inspections',
          row: clone(
            entry?.record ?? { id: recordId, project_id: ids.project },
          ),
          inspectionWorkspace: clone(workspace),
        },
      };
    }
    const action = parsed.pathname.split('/').at(-1);
    if (
      !['inspection_create', 'inspection_save', 'inspection_approve'].includes(
        action,
      ) ||
      parsed.searchParams.get('project') !== ids.project
    )
      return null;
    const recordId =
      parsed.searchParams.get('draft') ?? parsed.searchParams.get('id');
    return {
      ...base,
      module: 'operation-inspection-workspaces:' + ids.project,
      props: {
        ...clone(workspace),
        action,
        identity: recordId
          ? {
              operation: action,
              projectId: ids.project,
              mode: parsed.searchParams.has('draft') ? 'creation' : 'record',
              recordId,
            }
          : null,
        predecessorId: parsed.searchParams.get('predecessor'),
      },
    };
  }
  async function handle(request) {
    requests.push(clone(request));
    const reply = {
      id: request.id,
      ok: true,
      generation,
      operationInspectionDrafts: 1,
      operationInspectionCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(field in request, false, 'No generic inspection mutation');
      const input =
        request.operationInspectionDraft ??
        request.operationInspectionCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current inspection read access was revoked');
        traffic.push(clone(input));
        const cursor = Object.hasOwn(input, 'cursor') ? ['cursor'] : [],
          fields =
            input.action === 'list'
              ? ['action', ...cursor]
              : request.protectedOriginal
                ? [
                    'action',
                    'ref',
                    ...(input.action === 'history'
                      ? cursor
                      : input.action === 'checkReceipt'
                        ? ['token']
                        : []),
                  ]
                : [
                    'action',
                    'operation',
                    'projectId',
                    'mode',
                    'recordId',
                    ...(request.operationInspectionCancellation
                      ? [
                          'key',
                          ...(input.action === 'cancel'
                            ? ['token', 'request', 'confirm']
                            : []),
                        ]
                      : ({
                          read: [],
                          history: cursor,
                          save: ['token', 'values'],
                          review: ['token', 'expectedReview'],
                          submit: ['target', 'token', 'submission'],
                          start: ['target', 'token', 'request', 'values'],
                          checkReceipt: ['token'],
                        }[input.action] ?? [])),
                  ];
        assert.deepEqual(
          Object.keys(input).sort(),
          fields.sort(),
          'Exact native inspection request fields',
        );
        if (request.protectedOriginal) {
          if (input.action === 'list')
            reply.protectedOriginal = {
              supported: true,
              saved: {
                items: protectedOriginals.map((original, n) => ({
                  ref: original.ref,
                  title: protectedTitles[n],
                  status: original.status,
                  hasHistory: original.hasHistory,
                })),
                nextCursor: null,
              },
            };
          else {
            const original = protectedOriginals.find((item) =>
              isDeepStrictEqual(item.ref, input.ref),
            );
            assert.ok(original);
            if (input.action === 'history') {
              if (input.cursor !== undefined)
                assert.ok(input.cursor.startsWith(original.token + ':'));
              const page = paginate(
                protectedHistory,
                input.cursor?.split(':').at(-1),
              );
              reply.protectedOriginal = {
                supported: true,
                ref: original.ref,
                history: {
                  ...page,
                  nextCursor:
                    page.nextCursor === null
                      ? null
                      : original.token + ':' + page.nextCursor,
                },
              };
            } else {
              if (input.action === 'checkReceipt') {
                assert.equal(original.ref.family, 'operation_inspection');
                assert.equal(input.token, original.token);
                assert.equal(original.canCheckReceipt, true);
                protectedLookups++;
                original.status = 'done';
                original.receipt = clone(protectedReceipt);
                original.canCheckReceipt = false;
              } else assert.equal(input.action, 'read');
              reply.protectedOriginal = {
                ...clone(original),
                ...(input.action === 'checkReceipt'
                  ? { receiptRequested: true }
                  : {}),
              };
            }
          }
        } else if (request.operationInspectionCancellation) {
          if (input.action === 'list')
            reply.operationInspectionCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const identity = operationInspectionIdentityFrom(input),
              before = cancellation(identity, input.key);
            if (input.action === 'inspect')
              reply.operationInspectionCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationInspectionCancellation = before;
              } else {
                assert.equal(before.canCancel, true);
                const terminal = {
                  ...before,
                  status: 'cancelled',
                  canCancel: false,
                  archive: archive(identity, 'cancelled'),
                  cancellation: input.request,
                };
                cancellations.set(input.key, terminal);
                slots.delete(key(identity));
                store.rows = store.rows.filter((row) => row.key !== input.key);
                store.version++;
                reply.operationInspectionCancellation = clone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationInspectionDraft = {
            supported: true,
            saved: paginate(
              [...new Set([...slots.keys(), ...histories.keys()])].map(
                (savedKey) => ({
                  ...identities.get(savedKey),
                  title:
                    'Original ' +
                    identities.get(savedKey).operation +
                    ' ' +
                    identities.get(savedKey).recordId,
                }),
              ),
              input.cursor,
            ),
          };
        else {
          const identity = operationInspectionIdentityFrom(input);
          assert.equal(identity.projectId, ids.project);
          identities.set(key(identity), identity);
          if (input.action === 'history')
            reply.operationInspectionDraft = {
              supported: true,
              ...identity,
              history: paginate(
                histories.get(key(identity)) ?? [],
                input.cursor,
              ),
            };
          else {
            if (input.action === 'save') {
              if (full)
                throw Error(
                  'Storage is full; the last confirmed inspection remains saved.',
                );
              assert.equal(view(identity).canSave, true);
              assert.equal(input.token, token(identity));
              assert.equal('target' in input, false);
              const values = parseOperationInspectionRaw(
                identity.operation,
                input.values,
              );
              assert.ok(values);
              const old = slots.get(key(identity));
              slots.set(key(identity), {
                values: clone(values),
                review: clone(old?.review ?? null),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'review') {
              const before = view(identity);
              assert.equal(before.canReview, true);
              assert.equal(input.token, before.token);
              assert.deepEqual(input.expectedReview, before.currentReview);
              archive(identity, 'draft');
              slots.get(key(identity)).review = clone(before.currentReview);
            } else if (input.action === 'submit') {
              const before = view(identity);
              assert.equal(before.canSubmit, true);
              assert.equal(input.token, before.token);
              assert.deepEqual(input.target, before.target);
              const slot = slots.get(key(identity));
              slot.status = 'pending';
              slot.submissionId = input.submission;
              submissions++;
              const row = inspectionQueuedRow(before, input.submission);
              row.label =
                'Original ' + identity.operation + ' ' + identity.recordId;
              store.rows.push(row);
              store.version++;
            } else if (input.action === 'start') {
              const before = view(identity);
              assert.equal(before.canStartCurrent, true);
              assert.equal(input.token, before.token);
              assert.deepEqual(input.values, before.currentValues);
              assert.deepEqual(
                input.target,
                operationInspectionSubmission(
                  identity,
                  before.currentValues,
                  before.currentReview,
                ).command.target,
              );
              assert.match(input.request, /^[a-f0-9-]{36}$/);
              archive(identity, 'done');
              slots.set(key(identity), {
                values: clone(before.currentValues),
                review: clone(before.currentReview),
                status: 'draft',
                submissionId: null,
                receipt: null,
              });
            } else if (input.action === 'checkReceipt') {
              const slot = slots.get(key(identity));
              assert.ok(slot?.attempted);
              assert.ok(['sending', 'review'].includes(slot.status));
              assert.equal(input.token, token(identity));
              lookups++;
              if (slot.serverReceipt) {
                slot.status = 'done';
                slot.receipt = clone(slot.serverReceipt);
                const row = store.rows.find(
                  (row) => row.key === slot.submissionId,
                );
                if (row) row.state = 'done';
                store.version++;
              }
            } else assert.equal(input.action, 'read');
            const result = view(identity);
            await decodeOperationInspectionView(result, identity);
            reply.operationInspectionDraft = {
              ...result,
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error(
            'Original inspection ' + input.action + ' response lost.',
          );
        }
      }
    } catch (error) {
      reply.ok = false;
      reply.message = error.message;
    }
    return {
      ...reply,
      version: store.version,
      rows: clone(store.rows),
      operationInspectionSavedAvailable: slots.size > 0 || histories.size > 0,
      operationInspectionCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('Inspection bundle page error: ' + error.message);
  });
  await page.exposeFunction('inspectionStore', async (request) => {
    const reply = await handle(request);
    if (
      request.operationInspectionDraft?.action === 'save' &&
      request.operationInspectionDraft.values.notes === holdNote
    ) {
      holdNote = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('inspectionModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .inspectionStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .inspectionModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      selected = options(url.href);
    if (selected) {
      documents++;
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<div id="workspace" data-editor-owner="${owner}"></div><script id="options" type="application/json">${JSON.stringify(selected)}</script><link rel="stylesheet" href="/workspace.css"><script src="/workspace.js"></script>`,
      });
    }
    if (/^\/workspace\.(js|css)$/.test(url.pathname))
      return route.fulfill({
        contentType: url.pathname.endsWith('js')
          ? 'text/javascript'
          : 'text/css',
        body: await readFile(new URL(url.pathname.slice(1), dir)),
      });
    network.push(request.method() + ' ' + url.href);
    return route.abort();
  });
  const wait = async (predicate, label = 'Inspection acknowledgment') => {
    for (let n = 0; n < 300; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first(),
    panel = (identity) =>
      main()
        .locator('[data-inspection-record="' + identity.recordId + '"]')
        .first(),
    button = (identity, name) =>
      panel(identity).getByRole('button', { name, exact: true }),
    input = (identity, name) =>
      panel(identity).getByRole('textbox', { name, exact: true }),
    ready = (identity) =>
      wait(
        async () =>
          !(await button(
            identity,
            'Review current inspection source',
          ).isDisabled()),
      ),
    fill = async (identity, name, value) => {
      await ready(identity);
      await input(identity, name).fill(value);
      await ready(identity);
    },
    choose = async (identity, name, value) => {
      await ready(identity);
      await panel(identity)
        .getByRole('combobox', { name, exact: true })
        .selectOption(value);
      await ready(identity);
    },
    saves = () =>
      page.getByRole('complementary', { name: 'Phone saves', exact: true }),
    summary = (locator, label) =>
      locator
        .locator('summary')
        .filter({ hasText: new RegExp('^' + label + '$') })
        .first();
  const open = async (identity, navigate = true) => {
    if (navigate)
      await page.goto(commandUrl(identity), { waitUntil: 'domcontentloaded' });
    await button(
      identity,
      identity.mode === 'creation'
        ? 'Open independent inspection preparation'
        : 'Open saved inspection command',
    ).click();
    await wait(() => slots.has(key(identity)));
    await ready(identity);
  };
  const capture = async (identity) => {
    await button(identity, 'Capture reviewed inspection source').click();
    await ready(identity);
    assert.ok(
      sameOperationInspectionReview(
        slots.get(key(identity)).review,
        view(identity).currentReview,
      ),
    );
  };
  const refresh = async (identity) => {
    // A changed module is shown first; a second explicit review confirms that
    // same current module before native source capture is offered.
    await button(identity, 'Review current inspection source').click();
    await ready(identity);
    await button(identity, 'Review current inspection source').click();
    await ready(identity);
  };
  const queue = async (identity) => {
    await button(identity, 'Queue saved inspection command').click();
    await ready(identity);
    assert.equal(slots.get(key(identity)).status, 'pending');
  };
  function prove(identity, createdId = id(300 + submissions)) {
    const slot = slots.get(key(identity));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = inspectionReceipt(
      identity,
      slot.values,
      slot.review,
      slot.submissionId,
      createdId,
    );
    store.rows.find((row) => row.key === slot.submissionId).state = 'review';
    store.version++;
    return slot;
  }
  async function receipt(identity, lost = false) {
    await button(identity, 'Read original inspection status').click();
    await ready(identity);
    if (lost) lose = 'checkReceipt';
    await button(identity, 'Check original inspection receipt').click();
    if (lost) {
      await panel(identity)
        .getByText('Original inspection checkReceipt response lost.', {
          exact: true,
        })
        .waitFor();
      await button(identity, 'Open saved inspection command')
        .or(button(identity, 'Open independent inspection preparation'))
        .click();
    }
    await ready(identity);
    await panel(identity)
      .getByText(/Original inspection .* confirmed as .* at version/)
      .waitFor();
  }
  function updateCanonical(slot, contextPart) {
    const record = clone(slot.serverReceipt.result.record),
      prior = workspace.records.find((entry) => entry.record.id === record.id),
      editable = ['draft', 'in_progress'].includes(record.status);
    const entry = {
      record,
      save: editable
        ? {
            operation: 'inspection_save',
            target: {
              inspectionId: record.id,
              version: record.version,
              context: contextToken(contextPart),
              selection: null,
            },
          }
        : null,
      approve: editable
        ? {
            operation: 'inspection_approve',
            target: {
              inspectionId: record.id,
              version: record.version,
              context: contextToken(contextPart + 1),
              selection: null,
            },
            documentCommitment:
              seedContext.records[0].approve.documentCommitment,
          }
        : null,
      blockers: editable ? [] : ['This inspection is final.'],
    };
    if (prior) workspace.records[workspace.records.indexOf(prior)] = entry;
    else workspace.records.push(entry);
    if (record.predecessor_id)
      workspace.choices.predecessors = workspace.choices.predecessors.filter(
        (choice) => choice.proof.id !== record.predecessor_id,
      );
    assert.ok(operationInspectionIndex(workspace));
    version++;
  }
  async function independent() {
    await main()
      .getByRole('button', {
        name: 'Start independent inspection preparation',
        exact: true,
      })
      .click();
    await wait(() => new URL(page.url()).searchParams.has('draft'));
    const identity = inspectionIdentity(
      'inspection_create',
      new URL(page.url()).searchParams.get('draft'),
    );
    await open(identity, false);
    return identity;
  }
  async function completeCreation(identity) {
    await choose(identity, 'Template', ids.template);
    await choose(identity, 'Inspector', ids.actor);
    await capture(identity);
  }
  try {
    await page.goto(chooserUrl, { waitUntil: 'domcontentloaded' });
    await main()
      .getByRole('heading', {
        name: 'Choose a project for the inspection',
        exact: true,
      })
      .waitFor();
    assert.equal(
      traffic.length,
      0,
      'Navigation does not grant inspection write or receipt authority.',
    );
    assert.equal(
      await main()
        .getByRole('textbox', {
          name: 'Search inspection projects',
          exact: true,
        })
        .getAttribute('maxlength'),
      '100',
    );
    await main()
      .getByRole('link', { name: 'Authorized inspection project', exact: true })
      .click();
    const first = await independent();
    assert.equal(documents, 1);
    await fill(first, 'Inspection date', '2026-02-');
    await fill(
      first,
      'Notes',
      '  First unfinished inspection 🧱\nSecond line  ',
    );
    const firstRaw = clone(slots.get(key(first)).values);
    assert.equal(slots.get(key(first)).review, null);
    assert.equal(
      await button(first, 'Queue saved inspection command').isDisabled(),
      true,
    );
    assert.equal(
      await input(first, 'Inspection date').getAttribute('type'),
      'text',
    );
    await capture(first);
    assert.equal(view(first).target, null);
    assert.equal(slots.get(key(first)).review.fragments.template, null);
    await page.reload();
    await open(first, false);
    assert.deepEqual(slots.get(key(first)).values, firstRaw);
    assert.equal(
      await input(first, 'Inspection date').inputValue(),
      '2026-02-',
    );
    await choose(first, 'Template', ids.template);
    await choose(first, 'Inspector', ids.actor);
    await choose(first, 'Area', ids.area);
    await choose(first, 'Work package', ids.package);
    await capture(first);
    assert.equal(
      view(first).target,
      null,
      'A full reference review does not normalize an unfinished date.',
    );
    const fullReview = clone(slots.get(key(first)).review);
    await fill(first, 'Inspection date', '');
    assert.deepEqual(slots.get(key(first)).review, fullReview);
    assert.equal(
      await button(first, 'Queue saved inspection command').isDisabled(),
      false,
    );

    await main()
      .getByRole('link', {
        name: 'Prepare another independent inspection',
        exact: true,
      })
      .click();
    const second = await independent();
    assert.notEqual(second.recordId, first.recordId);
    await completeCreation(second);
    await fill(second, 'Notes', '  Independent queued original  ');
    const secondRaw = clone(slots.get(key(second)).values);
    lose = 'submit';
    await button(second, 'Queue saved inspection command').click();
    await panel(second)
      .getByText('Original inspection submit response lost.', { exact: true })
      .waitFor();
    await button(second, 'Reopen retained inspection').click();
    await ready(second);
    assert.equal(submissions, 1);
    assert.equal(slots.get(key(second)).status, 'pending');
    assert.deepEqual(slots.get(key(first)).review, fullReview);
    const cancellationPanel = saves().getByRole('region', {
      name: 'Cancel never dispatched inspection',
      exact: true,
    });
    await cancellationPanel
      .getByRole('button', {
        name: 'Inspect unsent inspection cancellation',
        exact: true,
      })
      .click();
    await cancellationPanel.getByRole('checkbox').check();
    lose = 'cancel';
    await cancellationPanel
      .getByRole('button', {
        name: 'Cancel this unsent inspection command',
        exact: true,
      })
      .click();
    await cancellationPanel
      .getByText('Original inspection cancel response lost.', { exact: true })
      .waitFor();
    await cancellationPanel
      .getByRole('button', {
        name: 'Confirm the same inspection cancellation',
        exact: true,
      })
      .click();
    await wait(() => cancellations.size === 1);
    assert.deepEqual(
      traffic.filter((request) => request.action === 'cancel')[0],
      traffic.filter((request) => request.action === 'cancel')[1],
    );
    const secondArchive = clone(histories.get(key(second)).at(-1));
    assert.deepEqual(secondArchive.values, secondRaw);
    assert.equal(secondArchive.status, 'cancelled');

    await open(first);
    lose = 'save';
    await input(first, 'Notes').fill('  Lost inspection raw save  ');
    await panel(first)
      .getByText('Original inspection save response lost.', { exact: true })
      .waitFor();
    assert.equal(
      slots.get(key(first)).values.notes,
      '  Lost inspection raw save  ',
    );
    await button(first, 'Reopen retained inspection').click();
    await ready(first);
    full = true;
    await input(first, 'Notes').fill('  Visible unsaved inspection tail  ');
    await panel(first)
      .getByText(
        'Storage is full; the last confirmed inspection remains saved.',
        { exact: true },
      )
      .waitFor();
    assert.ok(
      (await panel(first).textContent()).includes(
        '  Visible unsaved inspection tail  ',
      ),
    );
    assert.equal(
      slots.get(key(first)).values.notes,
      '  Lost inspection raw save  ',
    );
    full = false;
    await button(first, 'Reopen retained inspection').click();
    await ready(first);
    await fill(first, 'Notes', '  A before serialized save  ');
    holdNote = 'B while save pending';
    await input(first, 'Notes').fill('B while save pending');
    await wait(() => typeof releaseSave === 'function');
    await input(first, 'Notes').fill('  A before serialized save  ');
    releaseSave();
    releaseSave = undefined;
    await ready(first);
    assert.equal(
      slots.get(key(first)).values.notes,
      '  A before serialized save  ',
    );
    await choose(first, 'Area', '');
    const beforeLostReview = clone(slots.get(key(first)).values),
      oldHistory = histories.get(key(first)).length;
    lose = 'review';
    await button(first, 'Capture reviewed inspection source').click();
    await panel(first)
      .getByText('Original inspection review response lost.', { exact: true })
      .waitFor();
    await button(first, 'Reopen retained inspection').click();
    await ready(first);
    assert.equal(histories.get(key(first)).length, oldHistory + 1);
    assert.deepEqual(slots.get(key(first)).values, beforeLostReview);
    assert.equal(slots.get(key(first)).review.fragments.area, null);

    const oldTemplateReview = clone(slots.get(key(first)).review),
      template = workspace.choices.templates[0];
    template.proof.version = 2;
    template.proof.context = contextToken(500);
    template.body.snapshot.version = 2;
    template.body.snapshot.name = 'Current revised inspection template';
    template.body.snapshot.checklist[0].label = 'Revised finish check';
    version++;
    await fill(first, 'Notes', '  Raw survives source change  ');
    assert.deepEqual(slots.get(key(first)).review, oldTemplateReview);
    assert.equal(
      await button(first, 'Queue saved inspection command').isDisabled(),
      true,
    );
    const beforeRefresh = clone(slots.get(key(first)).values),
      refreshDocuments = documents;
    await refresh(first);
    assert.equal(documents, refreshDocuments);
    assert.deepEqual(slots.get(key(first)).review, oldTemplateReview);
    await capture(first);
    assert.deepEqual(slots.get(key(first)).values, beforeRefresh);
    assert.equal(
      slots.get(key(first)).review.fragments.template.proof.version,
      2,
    );
    for (const selected of [ids.area, '', ids.area, '']) {
      await choose(first, 'Area', selected);
      await capture(first);
    }
    await summary(panel(first), 'Earlier inspection preparations').click();
    await button(first, 'Review earlier inspection preparations').click();
    await wait(
      async () => (await panel(first).getByRole('article').count()) === 4,
    );
    await button(first, 'More earlier inspection preparations').click();
    await wait(
      async () => (await panel(first).getByRole('article').count()) === 8,
    );
    assert.ok((await panel(first).textContent()).includes('2026-02-'));
    const beforeUnrelated = clone(slots.get(key(first))),
      unrelated = inspectionRecord({ id: id(504), number: 'INSP-2026-000504' });
    workspace.records.push({
      record: unrelated,
      save: null,
      approve: null,
      blockers: [],
    });
    version++;
    await refresh(first);
    assert.deepEqual(slots.get(key(first)), beforeUnrelated);
    assert.equal(
      await button(first, 'Queue saved inspection command').isDisabled(),
      false,
    );
    await queue(first);
    const firstCommit = prove(first);
    updateCanonical(firstCommit, 510);
    await receipt(first, true);
    assert.equal(
      firstCommit.receipt.result.record.template_snapshot.version,
      2,
    );
    assert.equal(
      firstCommit.receipt.result.record.inspection_date,
      '2026-12-24',
    );
    assert.equal(
      await button(first, 'Start from current inspection source').count(),
      0,
    );
    console.log(
      'Inspection preparation, raw recovery, review and cancellation passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );

    const save = inspectionIdentity('inspection_save');
    await open(save);
    assert.ok((await panel(save).textContent()).includes('Finish checked'));
    assert.equal(
      (await panel(save).textContent()).includes('Revised finish check'),
      false,
    );
    await fill(save, 'Checklist key 1', ' unfinished key ');
    await fill(save, 'Checklist note 1', '🧱'.repeat(2000));
    const savedRaw = clone(slots.get(key(save)).values);
    await page.reload();
    await open(save, false);
    assert.deepEqual(slots.get(key(save)).values, savedRaw);
    await fill(save, 'Checklist key 1', 'finish');
    await choose(save, 'Checklist result 1', 'pass');
    await fill(save, 'Notes', '');
    await capture(save);
    await queue(save);
    const savedCommit = prove(save);
    updateCanonical(savedCommit, 520);
    await receipt(save, true);
    assert.equal(
      savedCommit.receipt.result.record.notes,
      'Saved inspection notes',
    );
    assert.equal(
      savedCommit.receipt.result.record.checklist[0].note,
      '🧱'.repeat(2000),
    );
    assert.equal(savedCommit.receipt.result.record.status, 'in_progress');
    assert.equal(
      savedCommit.receipt.result.record.template_snapshot.version,
      1,
    );
    const acknowledged = clone(slots.get(key(save)));
    await refresh(save);
    await button(save, 'Start from current inspection source').click();
    await ready(save);
    assert.equal(histories.get(key(save)).at(-1).status, 'done');
    assert.deepEqual(
      histories.get(key(save)).at(-1).receipt,
      acknowledged.receipt,
    );
    assert.equal(view(save).target.version, 2);
    assert.equal('version' in slots.get(key(save)).values, false);

    for (const [n, decision] of [
      [21, 'passed'],
      [22, 'failed'],
      [23, 'requires_rework'],
    ]) {
      const approval = inspectionIdentity('inspection_approve', id(n));
      await page.goto(detailUrl(id(n)), { waitUntil: 'domcontentloaded' });
      const actions = page.getByRole('region', {
          name: 'Inspection actions',
          exact: true,
        }),
        actionDocuments = documents;
      await actions
        .getByRole('link', { name: 'Approve inspection', exact: true })
        .click();
      await open(approval, false);
      assert.equal(documents, actionDocuments);
      assert.equal(
        await panel(approval)
          .getByRole('combobox', { name: 'Decision', exact: true })
          .inputValue(),
        '',
        'A decision is never seeded implicitly.',
      );
      await choose(approval, 'Decision', decision);
      await capture(approval);
      assert.equal(
        await button(approval, 'Queue saved inspection command').isDisabled(),
        true,
        'Every final decision requires required checklist answers.',
      );
      await choose(
        approval,
        'Checklist result 1',
        decision === 'passed' ? 'pass' : 'fail',
      );
      if (decision === 'passed') {
        await choose(approval, 'Checklist result 2', 'fail');
        assert.equal(
          await button(approval, 'Queue saved inspection command').isDisabled(),
          true,
        );
      }
      await choose(approval, 'Checklist result 2', 'na');
      await fill(
        approval,
        'Checklist note 1',
        '  Original decision evidence ' + decision + '  ',
      );
      await fill(approval, 'Notes', '');
      await queue(approval);
      const committed = prove(approval);
      updateCanonical(committed, 530 + n);
      await receipt(approval);
      assert.equal(committed.receipt.result.record.status, decision);
      assert.equal(
        committed.receipt.result.record.document_snapshot.result,
        decision,
      );
      assert.deepEqual(
        committed.receipt.result.record.checklist,
        committed.receipt.result.record.document_snapshot.checklist,
      );
      assert.equal(
        committed.receipt.result.record.notes,
        committed.review.record.notes,
      );
      assert.equal(committed.receipt.result.record.approved_by, ids.actor);
      assert.ok(committed.receipt.result.documentWitness);
      assert.equal(
        committed.receipt.result.record.template_snapshot.version,
        1,
      );
    }

    await page.goto(detailUrl(ids.predecessor), {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('region', { name: 'Inspection actions', exact: true })
      .getByRole('link', { name: 'Reinspect', exact: true })
      .click();
    const reinspection = await independent();
    assert.equal(
      slots.get(key(reinspection)).values.predecessor_id,
      ids.predecessor,
    );
    assert.equal(slots.get(key(reinspection)).values.template_id, '');
    assert.equal(slots.get(key(reinspection)).values.inspector_id, '');
    await completeCreation(reinspection);
    assert.equal(
      slots.get(key(reinspection)).review.fragments.template.proof.version,
      2,
    );
    assert.equal(
      slots.get(key(reinspection)).review.fragments.predecessor.body
        .templateSnapshot.version,
      1,
    );
    assert.ok(
      (await panel(reinspection).textContent()).includes(
        'Reinspection keeps the predecessor’s checklist and requirements.',
      ),
    );
    const predecessorBefore = clone(
      workspace.records.find((entry) => entry.record.id === ids.predecessor),
    );
    await page.goto(creationUrl + '&predecessor=' + ids.predecessor, {
      waitUntil: 'domcontentloaded',
    });
    const competing = await independent();
    await completeCreation(competing);
    const competingOriginal = clone(slots.get(key(competing)));
    await open(reinspection);
    await queue(reinspection);
    const child = prove(reinspection);
    updateCanonical(child, 600);
    await receipt(reinspection);
    assert.equal(child.receipt.result.record.predecessor_id, ids.predecessor);
    assert.equal(child.receipt.result.record.template_snapshot.version, 1);
    assert.deepEqual(
      workspace.records.find((entry) => entry.record.id === ids.predecessor),
      predecessorBefore,
    );
    await open(competing);
    assert.deepEqual(slots.get(key(competing)), competingOriginal);
    assert.equal(
      await button(competing, 'Queue saved inspection command').isDisabled(),
      true,
    );
    assert.equal(
      slots.get(key(competing)).values.predecessor_id,
      ids.predecessor,
    );

    const attempted = inspectionIdentity('inspection_save', id(24));
    await open(attempted);
    await capture(attempted);
    await queue(attempted);
    const attemptedCommit = prove(attempted);
    await button(attempted, 'Read original inspection status').click();
    await ready(attempted);
    const queuedSummary = saves()
      .locator('summary')
      .filter({ hasText: /^Saved on this phone \(/ });
    if (!(await queuedSummary.evaluate((node) => node.parentElement.open)))
      await queuedSummary.click();
    const attemptedRow = saves()
        .locator('details > div')
        .filter({ hasText: 'Original inspection_save ' + attempted.recordId }),
      noCancel = attemptedRow.getByRole('region', {
        name: 'Cancel never dispatched inspection',
        exact: true,
      });
    await noCancel
      .getByRole('button', {
        name: 'Inspect unsent inspection cancellation',
        exact: true,
      })
      .click();
    await noCancel
      .getByText('May already have been dispatched.', { exact: true })
      .waitFor();
    assert.equal(
      await noCancel
        .getByRole('button', {
          name: 'Cancel this unsent inspection command',
          exact: true,
        })
        .count(),
      0,
    );
    await receipt(attempted);
    assert.equal(attemptedCommit.receipt.result.status, 'in_progress');
    assert.deepEqual(histories.get(key(second)).at(-1), secondArchive);
    console.log(
      'Inspection save, all final decisions, reinspection and original receipts passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );

    const readOnly = inspectionIdentity('inspection_save', id(25));
    await open(readOnly);
    await fill(readOnly, 'Notes', '  Independent read keeps raw editable  ');
    await capture(readOnly);
    const retainedReview = clone(slots.get(key(readOnly)).review),
      completeContext = clone(workspace);
    workspace = {
      ...workspace,
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creation: null,
      records: [],
      choices: operationInspectionEmptyChoices(),
      reason: 'Current inspection authoring source is incomplete.',
    };
    version++;
    assert.ok(operationInspectionIndex(workspace));
    await refresh(readOnly);
    await fill(
      readOnly,
      'Notes',
      '  Saved with independent read while authoring is unavailable  ',
    );
    assert.deepEqual(slots.get(key(readOnly)).review, retainedReview);
    assert.equal(
      await button(readOnly, 'Capture reviewed inspection source').isDisabled(),
      true,
    );
    assert.equal(
      await button(readOnly, 'Queue saved inspection command').isDisabled(),
      true,
    );
    workspace = completeContext;
    // A restored authoring grant receives fresh proofs even when every visible
    // field returns to its old value. Opening the page cannot adopt them into
    // the earlier stored review.
    workspace.creation.context = contextToken(900);
    let restoredProof = 901;
    for (const fragments of Object.values(workspace.choices)) {
      for (const fragment of fragments ?? []) {
        fragment.baseContext = workspace.creation.context;
        fragment.proof.context = contextToken(restoredProof++);
      }
    }
    for (const entry of workspace.records) {
      if (entry.save) entry.save.target.context = contextToken(restoredProof++);
      if (entry.approve)
        entry.approve.target.context = contextToken(restoredProof++);
    }
    assert.ok(operationInspectionIndex(workspace));
    version++;
    await page.goto(commandUrl(readOnly), { waitUntil: 'domcontentloaded' });
    await open(readOnly, false);
    assert.equal(
      await input(readOnly, 'Notes').inputValue(),
      '  Saved with independent read while authoring is unavailable  ',
    );
    assert.deepEqual(slots.get(key(readOnly)).review, retainedReview);
    assert.equal(
      await button(readOnly, 'Queue saved inspection command').isDisabled(),
      true,
    );
    assert.equal(
      await button(readOnly, 'Capture reviewed inspection source').isDisabled(),
      false,
    );

    capacityRecord = readOnly.recordId;
    await button(readOnly, 'Read original inspection status').click();
    await ready(readOnly);
    await panel(readOnly)
      .getByText(/^This inspection is too large to review here\./)
      .waitFor();
    await fill(
      readOnly,
      'Notes',
      '  Raw edits retained while the full current review is too large  ',
    );
    await panel(readOnly)
      .getByText(/^This inspection is too large to review here\./)
      .waitFor();
    assert.deepEqual(slots.get(key(readOnly)).review, retainedReview);
    assert.equal(
      await button(readOnly, 'Capture reviewed inspection source').isDisabled(),
      true,
    );
    assert.equal(
      await button(readOnly, 'Queue saved inspection command').isDisabled(),
      true,
    );
    capacityRecord = null;
    await button(readOnly, 'Read original inspection status').click();
    await ready(readOnly);

    const saved = saves().getByRole('region', {
      name: 'Saved inspection preparations',
      exact: true,
    });
    await saved
      .getByRole('button', {
        name: 'Find saved inspection preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 4);
    await saved
      .getByRole('button', {
        name: 'More saved inspection preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 8);
    await saved
      .getByRole('button', {
        name: 'More saved inspection preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 10);
    await saves()
      .getByRole('button', {
        name: 'Review cancelled inspection originals',
        exact: true,
      })
      .click();
    await saves()
      .getByText('Cancelled before dispatch · ' + ids.project, { exact: true })
      .waitFor();

    await summary(
      saves(),
      'Protected originals from earlier workspaces',
    ).click();
    await saves()
      .getByRole('button', { name: 'Find protected originals', exact: true })
      .click();
    const originalArticle = (title) =>
      saves()
        .getByRole('article')
        .filter({
          has: page.getByRole('heading', { name: title, exact: true }),
        });
    for (const title of protectedTitles.slice(1)) {
      const original = originalArticle(title);
      await original
        .getByRole('button', {
          name: 'Inspect protected original',
          exact: true,
        })
        .click();
      await original
        .getByRole('heading', {
          name: 'Original legacy inspection input',
          exact: true,
        })
        .waitFor();
      assert.ok(
        (await original.textContent()).includes(
          '  Original legacy inspection  ',
        ),
      );
      assert.equal(await original.locator('input,textarea,select').count(), 0);
      assert.equal(
        await original
          .getByRole('button', {
            name: /receipt|restore|requeue|cancel|submit/i,
          })
          .count(),
        0,
      );
      if (title.includes('record')) {
        assert.ok(
          (await original.textContent()).includes(
            '  Untouched original note  ',
          ),
        );
        assert.equal(
          (await original.textContent()).includes('"project_id"'),
          false,
        );
      }
    }
    const earlier = originalArticle(protectedTitles[0]);
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier
      .locator('[aria-label="Original inspection source"]')
      .waitFor();
    assert.equal(await earlier.locator('input,textarea,select').count(), 0);
    assert.equal(protectedLookups, 0);
    await earlier
      .getByRole('button', { name: 'Inspect original history', exact: true })
      .click();
    await wait(
      async () =>
        (await earlier
          .locator('summary')
          .filter({ hasText: /^Earlier original ·/ })
          .count()) === 4,
    );
    await earlier
      .getByRole('button', {
        name: 'Inspect more original history',
        exact: true,
      })
      .click();
    await wait(
      async () =>
        (await earlier
          .locator('summary')
          .filter({ hasText: /^Earlier original ·/ })
          .count()) === 5,
    );
    const protectedBefore = clone(protectedOriginal);
    lose = 'checkReceipt';
    await earlier
      .getByRole('button', { name: 'Check original receipt', exact: true })
      .click();
    await earlier
      .getByText(/^The receipt check response was not confirmed\./)
      .waitFor();
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier.getByText('Original status: done', { exact: true }).waitFor();
    assert.equal(protectedLookups, 1);
    assert.deepEqual(protectedOriginal.review, protectedBefore.review);
    assert.deepEqual(protectedOriginal.values, protectedBefore.values);
    allowed = false;
    await earlier
      .getByRole('button', { name: 'Read original status', exact: true })
      .click();
    await earlier
      .getByText('Current inspection read access was revoked', { exact: true })
      .waitFor();
    assert.equal(
      await earlier
        .getByRole('region', {
          name: 'Protected original details',
          exact: true,
        })
        .count(),
      0,
    );
    allowed = true;

    await open(readOnly);
    const retainedBeforeRevocation = clone(slots.get(key(readOnly)));
    generation = 'inspection-next-generation';
    await button(readOnly, 'Read original inspection status').click();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await wait(
      async () => (await panel(readOnly).getByRole('textbox').count()) === 0,
    );
    assert.deepEqual(slots.get(key(readOnly)), retainedBeforeRevocation);
    assert.deepEqual(histories.get(key(second)).at(-1), secondArchive);
    assert.equal(submissions, 8);
    assert.equal(lookups, 7);
    assert.equal(protectedLookups, 1);
    assert.equal(network.length, 0);
    assert.deepEqual(errors, []);
    assert.ok(moduleReads.includes(commandUrl(first)));
    assert.equal(
      requests.some(
        (request) =>
          request.rows ||
          request.part ||
          request.recovery ||
          request.operationCommand,
      ),
      false,
    );
    console.log(
      'Retained inspection packaged scenario passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );
  } catch (error) {
    console.error(
      'Inspection packaged failure at ' + page.url() + ': ' + error.message,
    );
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      )
        .replace(/🧱{8,}/g, '[retained Unicode note]')
        .slice(-3500),
    );
    throw error;
  } finally {
    if (process.env.OPERATION_INSPECTION_TRACE)
      await writeFile(
        process.env.OPERATION_INSPECTION_TRACE +
          (offline ? '-offline.json' : '-online.json'),
        JSON.stringify(
          {
            owner,
            requests: requests.flatMap((request) => {
              const field = [
                'operationInspectionDraft',
                'operationInspectionCancellation',
                'protectedOriginal',
              ].find((name) => Object.hasOwn(request, name));
              return field
                ? [
                    {
                      channel:
                        field === 'operationInspectionDraft'
                          ? 'draft'
                          : field === 'operationInspectionCancellation'
                            ? 'cancellation'
                            : 'protected',
                      payload: request[field],
                    },
                  ]
                : [];
            }),
          },
          null,
          2,
        ),
      );
    releaseSave?.();
    await page.close();
  }
}
