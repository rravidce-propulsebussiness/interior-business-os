import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Exercises the actual bundled UI with a synthetic native transport. Physical
 * storage, native dispatch, and canonical transactions have separate suites. */
export async function checkOperationSnag({ context, offline, dir, shell }) {
  const compiled = await build({
    stdin: {
      contents: [
        'operation-snag-ui.test-fixtures',
        'operation-snag-model',
        'operation-snag-form',
        'operation-snag-command',
        'operation-snag-native',
        'operation-snag-review',
        'operation-snag-types',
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
    snagIds: ids,
    snagUiId: id,
    snagUiToken: contextToken,
    snagWorkspace,
    snagIdentity,
    snagView,
    snagReadyView,
    snagReceipt,
    snagQueuedRow,
    snagContext,
    snagCapacityFixture,
    OPERATION_SNAG_ACTIONS,
    operationSnagIndex,
    operationSnagIdentityFrom,
    operationSnagSubmission,
    operationSnagLink,
    parseOperationSnagRaw,
    operationSnagEmptyChoices,
    sameOperationSnagReview,
    decodeOperationSnagView,
  } = api;
  let workspace = snagWorkspace();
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
      const value = operationSnagIdentityFrom(identity);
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
    generation = 'snag-fixture',
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    capacityRecord = null,
    holdTitle = null,
    releaseSave;
  function view(identity) {
    const slot = slots.get(key(identity));
    const result = snagView(identity, workspace, {
      values: clone(slot?.values ?? null),
      review: clone(slot?.review ?? null),
      status: slot?.status ?? 'draft',
      submissionId: slot?.submissionId ?? null,
      receipt: clone(slot?.receipt ?? null),
    });
    if (
      !slot &&
      [...cancellations.values()].some((entry) => key(entry) === key(identity))
    )
      Object.assign(result, {
        canSave: false,
        canReview: false,
        canSubmit: false,
        canStartCurrent: identity.mode === 'record' && !!result.currentValues,
        canStartFresh: false,
        message:
          'This snag preparation was cancelled. Start another preparation explicitly.',
      });
    if (identity.recordId === capacityRecord)
      Object.assign(result, {
        currentValues:
          identity.mode === 'creation' ? result.currentValues : null,
        currentReview: null,
        currentSource: null,
        currentTarget: null,
        currentChoices: operationSnagEmptyChoices(),
        canReview: false,
        canSubmit: false,
        canStartCurrent: false,
        conflict: true,
        message:
          'This snag is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source.',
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
    return operationSnagSubmission(identity, slot.values, slot.review);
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
  const protectedIdentity = snagIdentity('snag_closed'),
    protectedSeed = snagReadyView(protectedIdentity, seedContext),
    protectedReceipt = snagReceipt(
      protectedIdentity,
      protectedSeed.values,
      protectedSeed.review,
      id(110),
    ),
    protectedOriginal = {
      supported: true,
      ref: {
        family: 'operation_snag',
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
      message: 'Exact original snag only',
    },
    protectedHistory = Array.from({ length: 5 }, (_, n) => ({
      id: digest(['earlier snag', n]),
      status: 'draft',
      target: clone(protectedSeed.target),
      values: {
        ...clone(protectedSeed.values),
        verification: '  Earlier snag ' + n + '\nOriginal line  ',
      },
      review: clone(protectedSeed.review),
      source: clone(protectedSeed.source),
      submissionId: null,
      receipt: null,
      attachments: null,
    }));
  function legacy(status, number) {
    return {
      supported: true,
      ref: {
        family: 'legacy_snag_record',
        sourceMenu: 'a'.repeat(64),
        projectId: ids.project,
        key: id(number),
      },
      token: digest(['legacy-snag', status]),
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
        section: 'operations',
        values: {
          action: 'snag_closed',
          input: {
            id: protectedIdentity.recordId,
            version: '1',
            status: 'closed',
            resolution: '',
            verification: '  Original legacy snag  ',
          },
        },
      },
      legacyAcknowledgment:
        status === 'done'
          ? {
              kind: 'stored_legacy_evidence',
              remoteId: protectedIdentity.recordId,
              acknowledgedVersion: 2,
              receipt: { stored: 'legacy only' },
            }
          : null,
      message: 'Stored evidence only',
    };
  }
  const protectedOriginals = [
      protectedOriginal,
      legacy('done', 111),
      legacy('draft', 112),
    ],
    protectedTitles = [
      'Earlier typed snag original',
      'Legacy snag record evidence',
      'Legacy snag record draft',
    ],
    registerUrl = 'https://local.test/dashboard/operations/project_snags',
    chooserUrl = 'https://local.test/dashboard/operations/command/snag_create',
    creationUrl = chooserUrl + '?project=' + ids.project,
    commandUrl = (identity) =>
      'https://local.test' + operationSnagLink(identity),
    detailUrl = (recordId) =>
      'https://local.test/dashboard/operations/project_snags/' + recordId;
  function options(url) {
    const parsed = new URL(url),
      base = {
        version: String(version).padStart(64, '0'),
        verified: Date.now(),
        persistViews: true,
        shell: { ...shell, currentHref: '/dashboard/operations' },
      };
    if (parsed.pathname === '/dashboard/operations/project_snags')
      return {
        ...base,
        module: 'project_snags',
        props: {
          entity: 'project_snags',
          ...(parsed.searchParams.has('project')
            ? { project: parsed.searchParams.get('project') }
            : {}),
          result: {
            rows: workspace.records.map((entry) => ({
              id: entry.record.id,
              number: entry.record.number,
              title: entry.record.title,
              status: entry.record.status,
              priority: entry.record.priority,
            })),
            total: workspace.records.length,
            page: 1,
          },
          actions: { snag: ['snag_create'] },
          snagWorkspace: clone(workspace),
        },
      };
    if (parsed.href === chooserUrl)
      return {
        ...base,
        module: 'operation-snag-scope-chooser',
        props: {
          action: 'snag_create',
          projects: [{ id: ids.project, label: 'Authorized snag project' }],
          local: true,
        },
      };
    if (parsed.pathname.startsWith('/dashboard/operations/project_snags/')) {
      const recordId = parsed.pathname.split('/').at(-1),
        entry = workspace.records.find((item) => item.record.id === recordId);
      return {
        ...base,
        module: 'project_snags',
        props: {
          entity: 'project_snags',
          row: clone(
            entry?.record ?? { id: recordId, project_id: ids.project },
          ),
          snagWorkspace: clone(workspace),
        },
      };
    }
    const action = parsed.pathname.split('/').at(-1);
    if (
      !OPERATION_SNAG_ACTIONS.includes(action) ||
      parsed.searchParams.get('project') !== ids.project
    )
      return null;
    const recordId =
      parsed.searchParams.get('draft') ?? parsed.searchParams.get('id');
    return {
      ...base,
      module: 'operation-snag-workspaces:' + ids.project,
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
      },
    };
  }
  async function handle(request) {
    requests.push(clone(request));
    const reply = {
      id: request.id,
      ok: true,
      generation,
      operationSnagDrafts: 1,
      operationSnagCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(field in request, false, 'No generic snag mutation');
      const input =
        request.operationSnagDraft ??
        request.operationSnagCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current snag read access was revoked');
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
                    ...(request.operationSnagCancellation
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
                          start: [
                            'token',
                            'request',
                            'values',
                            'expectedReview',
                          ],
                          checkReceipt: ['token'],
                        }[input.action] ?? [])),
                  ];
        assert.deepEqual(
          Object.keys(input).sort(),
          fields.sort(),
          'Exact native snag request fields',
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
                assert.equal(original.ref.family, 'operation_snag');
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
        } else if (request.operationSnagCancellation) {
          if (input.action === 'list')
            reply.operationSnagCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const identity = operationSnagIdentityFrom(input),
              before = cancellation(identity, input.key);
            if (input.action === 'inspect')
              reply.operationSnagCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationSnagCancellation = before;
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
                reply.operationSnagCancellation = clone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationSnagDraft = {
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
          const identity = operationSnagIdentityFrom(input);
          assert.equal(identity.projectId, ids.project);
          identities.set(key(identity), identity);
          if (input.action === 'history')
            reply.operationSnagDraft = {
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
                  'Storage is full; the last confirmed snag remains saved.',
                );
              assert.equal(view(identity).canSave, true);
              assert.equal(input.token, token(identity));
              assert.equal('target' in input, false);
              const values = parseOperationSnagRaw(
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
              const row = snagQueuedRow(before, input.submission);
              row.label =
                'Original ' + identity.operation + ' ' + identity.recordId;
              store.rows.push(row);
              store.version++;
            } else if (input.action === 'start') {
              const before = view(identity);
              assert.equal(before.canStartCurrent, true);
              assert.equal(input.token, before.token);
              assert.deepEqual(input.values, before.currentValues);
              assert.deepEqual(input.expectedReview, before.currentReview);
              assert.equal('target' in input, false);
              assert.match(input.request, /^[a-f0-9-]{36}$/);
              if (before.status === 'done') archive(identity, 'done');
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
            await decodeOperationSnagView(result, identity);
            reply.operationSnagDraft = {
              ...result,
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error('Original snag ' + input.action + ' response lost.');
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
      operationSnagSavedAvailable: slots.size > 0 || histories.size > 0,
      operationSnagCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('Snag bundle page error: ' + error.message);
  });
  await page.exposeFunction('snagStore', async (request) => {
    const reply = await handle(request);
    if (
      request.operationSnagDraft?.action === 'save' &&
      request.operationSnagDraft.values.title === holdTitle
    ) {
      holdTitle = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('snagModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.addInitScript(() => {
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .snagStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .snagModules(request)
            .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
  });
  await page.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url()),
      selected = options(url.href);
    if (selected) {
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
  const wait = async (predicate, label = 'Snag acknowledgment') => {
    for (let n = 0; n < 300; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first(),
    panel = (identity) =>
      main()
        .locator('[data-snag-record="' + identity.recordId + '"]')
        .first(),
    button = (identity, name) =>
      panel(identity).getByRole('button', { name, exact: true }),
    input = (identity, name) =>
      panel(identity).getByRole('textbox', { name, exact: true }),
    ready = (identity) =>
      wait(
        async () =>
          !(await button(identity, 'Review current snag source').isDisabled()),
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
        ? 'Open independent snag preparation'
        : 'Open saved snag command',
    ).click();
    await wait(() => slots.has(key(identity)));
    await ready(identity);
  };
  const capture = async (identity) => {
    await button(identity, 'Capture reviewed snag source').click();
    await ready(identity);
    assert.ok(
      sameOperationSnagReview(
        slots.get(key(identity)).review,
        view(identity).currentReview,
      ),
    );
  };
  const refresh = async (identity) => {
    // A changed module is shown first; a second explicit review confirms that
    // same current module before native source capture is offered.
    await button(identity, 'Review current snag source').click();
    await ready(identity);
    await button(identity, 'Review current snag source').click();
    await ready(identity);
  };
  const queue = async (identity) => {
    await button(identity, 'Queue saved snag command').click();
    await ready(identity);
    assert.equal(slots.get(key(identity)).status, 'pending');
  };
  function prove(identity, createdId = id(300 + submissions)) {
    const slot = slots.get(key(identity));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = snagReceipt(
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
    await button(identity, 'Read original snag status').click();
    await ready(identity);
    if (lost) lose = 'checkReceipt';
    await button(identity, 'Check original snag receipt').click();
    if (lost) {
      await panel(identity)
        .getByText('Original snag checkReceipt response lost.', {
          exact: true,
        })
        .waitFor();
      await button(identity, 'Open saved snag command')
        .or(button(identity, 'Open independent snag preparation'))
        .click();
    }
    await ready(identity);
    await panel(identity)
      .getByText(/Original snag .* confirmed as .* at version/)
      .waitFor();
  }
  function updateCanonical(slot, nextToken = 500 + submissions) {
    const record = clone(slot.serverReceipt.result.record),
      entry = snagContext(record).records[0];
    for (const authority of entry.actions) {
      authority.target.context = contextToken(nextToken++);
      if (authority.operation === 'snag_assign') {
        authority.baseContext = workspace.assignmentContext;
        for (const fragment of Object.values(authority.keptReferences))
          if (fragment) {
            fragment.baseContext = workspace.assignmentContext;
            fragment.proof.context = contextToken(nextToken++);
          }
      }
    }
    const offset = workspace.records.findIndex(
      (item) => item.record.id === record.id,
    );
    if (offset < 0) workspace.records.push(entry);
    else workspace.records[offset] = entry;
    version++;
    assert.ok(operationSnagIndex(workspace));
  }
  async function independent() {
    await main()
      .getByRole('button', {
        name: 'Start independent snag preparation',
        exact: true,
      })
      .click();
    await wait(() => new URL(page.url()).searchParams.has('draft'));
    const identity = snagIdentity(
      'snag_create',
      new URL(page.url()).searchParams.get('draft'),
    );
    await open(identity, false);
    return identity;
  }
  async function completeCreation(
    identity,
    text = '  Door gap after offline inspection  ',
  ) {
    await fill(identity, 'Title', text);
    await fill(
      identity,
      'Description',
      '  Exact original detail\nSecond line  ',
    );
    await choose(identity, 'Priority', 'high');
    await capture(identity);
  }
  const showRows = async () => {
    const tab = saves()
      .locator('summary')
      .filter({ hasText: /^Saved on this phone \(/ });
    if (!(await tab.evaluate((node) => node.parentElement.open)))
      await tab.click();
  };
  async function cancel(identity, lost = false) {
    await showRows();
    const row = saves()
        .locator('details > div')
        .filter({
          hasText: 'Original ' + identity.operation + ' ' + identity.recordId,
        }),
      control = row.getByRole('region', {
        name: 'Cancel never dispatched snag',
        exact: true,
      });
    await control
      .getByRole('button', {
        name: 'Inspect unsent snag cancellation',
        exact: true,
      })
      .click();
    await control
      .getByText('Native proof confirms this original was never dispatched.', {
        exact: true,
      })
      .waitFor();
    await control.getByRole('checkbox').check();
    if (lost) lose = 'cancel';
    await control
      .getByRole('button', {
        name: 'Cancel this unsent snag command',
        exact: true,
      })
      .click();
    if (lost) {
      await control.getByText(/response lost/).waitFor();
      await control
        .getByRole('button', {
          name: 'Confirm the same snag cancellation',
          exact: true,
        })
        .click();
    }
    await wait(() => !slots.has(key(identity)));
  }
  try {
    await page.goto(registerUrl, { waitUntil: 'domcontentloaded' });
    await page
      .getByRole('navigation', { name: 'Create or record actions' })
      .getByRole('link', { name: 'Create snag', exact: true })
      .click();
    await wait(() => page.url() === chooserUrl);
    await page
      .getByRole('link', { name: 'Authorized snag project', exact: true })
      .click();
    const first = await independent();
    assert.deepEqual(slots.get(key(first)).values, {
      project_id: ids.project,
      title: '',
      description: '',
      priority: 'low',
    });
    assert.equal(await input(first, 'Title').getAttribute('maxlength'), '200');
    assert.equal(
      await input(first, 'Description').getAttribute('maxlength'),
      '3000',
    );
    assert.equal(
      await panel(first)
        .locator(
          '[name="due_date"],[name="task_id"],[name="inspection_id"],[name="area_id"]',
        )
        .count(),
      0,
    );
    await fill(first, 'Title', '  Unfinished snag 😀  ');
    await fill(first, 'Description', '  Raw line\nAnother line  ');
    const raw = clone(slots.get(key(first)).values);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await open(first, false);
    assert.deepEqual(slots.get(key(first)).values, raw);
    assert.equal(slots.get(key(first)).review, null);
    holdTitle = 'A';
    await input(first, 'Title').fill('A');
    await wait(() => typeof releaseSave === 'function');
    await input(first, 'Title').fill('B');
    await input(first, 'Title').fill('A');
    releaseSave();
    releaseSave = null;
    await ready(first);
    assert.equal(slots.get(key(first)).values.title, 'A');
    lose = 'save';
    await fill(first, 'Description', '  Saved despite a lost reply  ');
    await panel(first)
      .getByText('Original snag save response lost.', { exact: true })
      .waitFor();
    await button(first, 'Reopen retained snag').click();
    await ready(first);
    assert.equal(
      await input(first, 'Description').inputValue(),
      '  Saved despite a lost reply  ',
    );
    const beforeFull = clone(slots.get(key(first)));
    full = true;
    await fill(first, 'Description', 'Unconfirmed storage tail');
    await panel(first)
      .getByText('Storage is full; the last confirmed snag remains saved.', {
        exact: true,
      })
      .waitFor();
    assert.deepEqual(slots.get(key(first)), beforeFull);
    assert.ok(
      (await panel(first).textContent()).includes(
        '"description": "Unconfirmed storage tail"',
      ),
    );
    assert.equal(
      await panel(first).locator('input,textarea,select').count(),
      0,
    );
    full = false;
    await button(first, 'Reopen retained snag').click();
    await ready(first);
    assert.equal(
      await input(first, 'Description').inputValue(),
      beforeFull.values.description,
    );
    await completeCreation(first);
    const firstReview = clone(slots.get(key(first)).review);
    await page.goto(registerUrl + '?project=' + ids.project, {
      waitUntil: 'domcontentloaded',
    });
    await page
      .getByRole('navigation', { name: 'Create or record actions' })
      .getByRole('link', { name: 'Create snag', exact: true })
      .click();
    await wait(() => page.url() === creationUrl);
    const second = await independent();
    assert.notEqual(first.recordId, second.recordId);
    await completeCreation(second, 'Second independent snag');
    assert.deepEqual(slots.get(key(first)).review, firstReview);
    const unrelated = snagContext({
      id: id(980),
      number: 'SNAG-0980',
      title: 'Unrelated inserted snag',
    }).records[0];
    workspace.records.push(unrelated);
    version++;
    await refresh(second);
    assert.deepEqual(slots.get(key(second)).review, view(second).currentReview);
    workspace.creation.context = contextToken(900);
    version++;
    const secondOriginal = clone(slots.get(key(second)));
    await refresh(second);
    assert.deepEqual(slots.get(key(second)), secondOriginal);
    assert.equal(
      await button(second, 'Queue saved snag command').isDisabled(),
      true,
    );
    lose = 'review';
    await button(second, 'Capture reviewed snag source').click();
    await panel(second)
      .getByText('Original snag review response lost.', { exact: true })
      .waitFor();
    await button(second, 'Reopen retained snag').click();
    await ready(second);
    assert.deepEqual(slots.get(key(second)).values, secondOriginal.values);
    while ((histories.get(key(second)) ?? []).length < 5) {
      workspace.creation.context = contextToken(
        910 + histories.get(key(second)).length,
      );
      version++;
      await refresh(second);
      await capture(second);
    }
    await summary(panel(second), 'Earlier snag preparations').click();
    await button(second, 'Review earlier snag preparations').click();
    await wait(
      async () => (await panel(second).getByRole('article').count()) === 4,
    );
    await button(second, 'More earlier snag preparations').click();
    await wait(
      async () =>
        (await panel(second).getByRole('article').count()) ===
        histories.get(key(second)).length,
    );
    await queue(second);
    const secondSubmitted = clone(slots.get(key(second)));
    await cancel(second, true);
    await page.goto(commandUrl(second), { waitUntil: 'domcontentloaded' });
    await button(second, 'Open independent snag preparation').click();
    await ready(second);
    assert.equal(slots.has(key(second)), false);
    assert.equal(
      await panel(second).locator('input,textarea,select').count(),
      0,
    );
    assert.equal(
      await button(second, 'Queue saved snag command').isDisabled(),
      true,
    );
    assert.deepEqual(
      histories.get(key(second)).at(-1).values,
      secondSubmitted.values,
    );
    assert.deepEqual(
      histories.get(key(second)).at(-1).source,
      operationSnagSubmission(
        second,
        secondSubmitted.values,
        secondSubmitted.review,
      ).source,
    );

    await open(first);
    await refresh(first);
    await capture(first);
    lose = 'submit';
    await button(first, 'Queue saved snag command').click();
    await panel(first)
      .getByText('Original snag submit response lost.', { exact: true })
      .waitFor();
    await button(first, 'Reopen retained snag').click();
    await ready(first);
    assert.equal(slots.get(key(first)).status, 'pending');
    const firstCommitted = prove(first);
    updateCanonical(firstCommitted);
    await receipt(first, true);
    assert.equal(
      firstCommitted.receipt.result.record.title,
      firstCommitted.values.title.trim(),
    );
    assert.ok(firstCommitted.receipt.result.postHandoverWitness);
    assert.equal(firstCommitted.receipt.result.record.post_handover, false);
    assert.equal(
      await button(first, 'Start from current snag source').count(),
      0,
    );

    for (const action of OPERATION_SNAG_ACTIONS.filter(
      (value) => value !== 'snag_create',
    )) {
      const identity = snagIdentity(action);
      await page.goto(detailUrl(identity.recordId), {
        waitUntil: 'domcontentloaded',
      });
      await page
        .getByRole('navigation', { name: 'Current snag actions', exact: true })
        .getByRole('link', {
          name: api.operationSnagTitle(action),
          exact: true,
        })
        .click();
      await open(identity, false);
      if (action === 'snag_assign') {
        await capture(identity);
        assert.equal(view(identity).target, null);
        await choose(identity, 'Member', ids.actor);
        await choose(identity, 'Subcontractor/vendor', ids.vendor);
        assert.equal(
          await button(identity, 'Queue saved snag command').isDisabled(),
          true,
        );
      } else {
        assert.equal(
          await panel(identity)
            .getByRole('combobox', { name: 'Status', exact: true })
            .inputValue(),
          action.slice(5),
        );
        assert.equal(
          await input(identity, 'Resolution').inputValue(),
          workspace.records.find((item) => item.record.id === identity.recordId)
            .record.resolution,
        );
        await fill(
          identity,
          'Resolution',
          action === 'snag_ready_for_review'
            ? 'a'.repeat(9900) + '😀'.repeat(51)
            : '',
        );
        if (action === 'snag_ready_for_review') {
          assert.equal(
            await input(identity, 'Resolution').getAttribute('maxlength'),
            '32768',
          );
          assert.equal(
            (await input(identity, 'Resolution').inputValue()).length,
            10002,
          );
          assert.equal(
            Array.from(slots.get(key(identity)).values.resolution).length,
            9951,
          );
        }
        await fill(
          identity,
          'Verification',
          ['snag_verified', 'snag_closed', 'snag_reopened'].includes(action)
            ? '  Exact verification evidence  '
            : '',
        );
      }
      await capture(identity);
      const original = clone(slots.get(key(identity)));
      await queue(identity);
      const committed = prove(identity);
      updateCanonical(committed);
      await receipt(identity);
      assert.deepEqual(committed.values, original.values);
      assert.deepEqual(committed.review, original.review);
      if (action !== 'snag_assign') {
        assert.equal(
          committed.receipt.result.record.resolution,
          original.values.resolution || original.review.record.resolution,
        );
        assert.equal(
          committed.receipt.result.record.verification,
          original.values.verification || original.review.record.verification,
        );
      }
    }
    console.log(
      'All seven snag actions and exact original receipts passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );

    const assignment = snagIdentity('snag_assign'),
      priorAssignment = clone(slots.get(key(assignment)));
    const current = workspace.records.find(
        (entry) => entry.record.id === assignment.recordId,
      ),
      originalMembers = clone(workspace.choices.members);
    const replacement = snagContext({
      ...current.record,
      version: current.record.version + 1,
      assigned_to: ids.peer,
    }).records[0];
    replacement.actions.find(
      (action) => action.operation === 'snag_assign',
    ).keptReferences.member = null;
    workspace.records[workspace.records.indexOf(current)] = replacement;
    workspace.choices.members = [];
    version++;
    await open(assignment);
    assert.equal(view(assignment).currentTarget, null);
    lose = 'start';
    await button(assignment, 'Start from current snag source').click();
    await panel(assignment)
      .getByText('Original snag start response lost.', { exact: true })
      .waitFor();
    await button(assignment, 'Reopen retained snag').click();
    await ready(assignment);
    assert.equal(slots.get(key(assignment)).values.assigned_to, ids.peer);
    assert.equal(view(assignment).target, null);
    assert.deepEqual(
      histories.get(key(assignment)).at(-1).receipt,
      priorAssignment.receipt,
    );
    workspace.choices.members = originalMembers;
    version++;
    await page.goto(commandUrl(assignment), { waitUntil: 'domcontentloaded' });
    await open(assignment, false);
    await choose(assignment, 'Member', ids.actor);
    await capture(assignment);
    await queue(assignment);
    const reassigned = prove(assignment);
    updateCanonical(reassigned);
    await receipt(assignment);
    assert.equal(reassigned.receipt.result.record.assigned_to, ids.actor);
    assert.deepEqual(
      histories.get(key(assignment)).find((entry) => entry.status === 'done')
        .receipt,
      priorAssignment.receipt,
    );

    const cancelledRecord = snagIdentity('snag_in_progress', id(25));
    await open(cancelledRecord);
    await capture(cancelledRecord);
    await queue(cancelledRecord);
    const cancelledRaw = clone(slots.get(key(cancelledRecord)));
    await cancel(cancelledRecord);
    await page.goto(commandUrl(cancelledRecord), {
      waitUntil: 'domcontentloaded',
    });
    await button(cancelledRecord, 'Open saved snag command').click();
    await ready(cancelledRecord);
    assert.equal(
      await panel(cancelledRecord).locator('input,textarea,select').count(),
      0,
    );
    await button(cancelledRecord, 'Start from current snag source').click();
    await ready(cancelledRecord);
    assert.deepEqual(
      slots.get(key(cancelledRecord)).values,
      cancelledRaw.values,
    );
    assert.deepEqual(
      histories.get(key(cancelledRecord)).at(-1).values,
      cancelledRaw.values,
    );
    const retainedReview = clone(slots.get(key(cancelledRecord)).review),
      completeContext = clone(workspace);
    workspace = {
      ...workspace,
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      creation: null,
      assignmentContext: null,
      records: [],
      choices: operationSnagEmptyChoices(),
      reason: 'Current snag authoring source is incomplete.',
    };
    version++;
    await refresh(cancelledRecord);
    await fill(
      cancelledRecord,
      'Resolution',
      '  Exact raw while current authoring is incomplete  ',
    );
    assert.deepEqual(slots.get(key(cancelledRecord)).review, retainedReview);
    assert.equal(
      await button(cancelledRecord, 'Queue saved snag command').isDisabled(),
      true,
    );
    assert.equal(
      await button(
        cancelledRecord,
        'Capture reviewed snag source',
      ).isDisabled(),
      true,
    );
    workspace = completeContext;
    version++;
    await page.goto(commandUrl(cancelledRecord), {
      waitUntil: 'domcontentloaded',
    });
    await open(cancelledRecord, false);
    assert.equal(
      await input(cancelledRecord, 'Resolution').inputValue(),
      '  Exact raw while current authoring is incomplete  ',
    );
    const capacity = snagCapacityFixture();
    capacityRecord = capacity.identity.recordId;
    const originalWorkspace = clone(workspace),
      originalSlot = clone(slots.get(key(capacity.identity)));
    workspace = capacity.context;
    slots.set(key(capacity.identity), {
      values: clone(capacity.view.values),
      review: clone(capacity.view.review),
      status: 'draft',
      submissionId: null,
      receipt: null,
    });
    version++;
    await open(capacity.identity);
    await panel(capacity.identity)
      .getByText(/^This snag is too large to review here\./)
      .waitFor();
    await choose(capacity.identity, 'Member', '');
    assert.deepEqual(
      slots.get(key(capacity.identity)).review,
      capacity.view.review,
    );
    assert.equal(
      await button(capacity.identity, 'Queue saved snag command').isDisabled(),
      true,
    );
    assert.equal(
      await button(
        capacity.identity,
        'Capture reviewed snag source',
      ).isDisabled(),
      true,
    );
    workspace = originalWorkspace;
    slots.set(key(capacity.identity), originalSlot);
    capacityRecord = null;
    version++;

    await open(cancelledRecord);
    const saved = saves().getByRole('region', {
      name: 'Saved snag preparations',
      exact: true,
    });
    await saved
      .getByRole('button', {
        name: 'Find saved snag preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) === 4);
    await saved
      .getByRole('button', {
        name: 'More saved snag preparations',
        exact: true,
      })
      .click();
    await wait(async () => (await saved.getByRole('article').count()) > 4);
    const protectedSection = saves()
      .locator('details')
      .filter({
        has: page
          .locator('summary')
          .filter({ hasText: /^Protected originals from earlier workspaces$/ }),
      });
    if (!(await protectedSection.evaluate((node) => node.open)))
      await protectedSection.locator('summary').first().click();
    await protectedSection
      .getByRole('button', { name: 'Find protected originals', exact: true })
      .click();
    const originalArticle = (title) =>
      protectedSection.getByRole('article').filter({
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
        .getByText('Stored evidence only', { exact: true })
        .waitFor();
      assert.ok(
        (await original.textContent()).includes('  Original legacy snag  '),
      );
      assert.equal(
        (await original.textContent()).includes('"project_id"'),
        false,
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
    }
    const earlier = originalArticle(protectedTitles[0]);
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier.locator('[aria-label="Original snag source"]').waitFor();
    assert.equal(await earlier.locator('input,textarea,select').count(), 0);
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
    assert.deepEqual(protectedOriginal.values, protectedBefore.values);
    assert.deepEqual(protectedOriginal.source, protectedBefore.source);
    allowed = false;
    await earlier
      .getByRole('button', { name: 'Read original status', exact: true })
      .click();
    await earlier
      .getByText('Current snag read access was revoked', { exact: true })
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
    await open(cancelledRecord);
    const retainedBeforeRevocation = clone(slots.get(key(cancelledRecord)));
    generation = 'snag-next-generation';
    await button(cancelledRecord, 'Read original snag status').click();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await wait(
      async () =>
        (await panel(cancelledRecord).getByRole('textbox').count()) === 0,
    );
    assert.deepEqual(slots.get(key(cancelledRecord)), retainedBeforeRevocation);
    assert.equal(lookups, submissions - cancellations.size);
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
      'Retained snag packaged scenario passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );
  } catch (error) {
    console.error(
      'Snag packaged failure at ' + page.url() + ': ' + error.message,
    );
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      ).slice(-3500),
    );
    throw error;
  } finally {
    if (process.env.OPERATION_SNAG_TRACE)
      await writeFile(
        process.env.OPERATION_SNAG_TRACE +
          (offline ? '-offline.json' : '-online.json'),
        JSON.stringify(
          {
            owner,
            requests: requests.flatMap((request) => {
              const field = [
                'operationSnagDraft',
                'operationSnagCancellation',
                'protectedOriginal',
              ].find((name) => Object.hasOwn(request, name));
              return field
                ? [
                    {
                      channel:
                        field === 'operationSnagDraft'
                          ? 'draft'
                          : field === 'operationSnagCancellation'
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
