import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

/** Exercises the actual bundled UI with a synthetic native transport. Physical
 * storage, native dispatch, and canonical transactions have separate suites. */
export async function checkOperationStock({ context, offline, dir, shell }) {
  const compiled = await build({
    stdin: {
      contents: [
        'operation-stock-ui.test-fixtures',
        'operation-stock-model',
        'operation-stock-form',
        'operation-stock-command',
        'operation-stock-native',
        'operation-stock-review',
        'operation-stock-types',
        'operation-stock-usage-model',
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
    stockIds: ids,
    stockUiId: id,
    stockUiToken: contextToken,
    stockWorkspace,
    stockIdentity,
    stockView,
    stockReadyView,
    stockReceipt,
    stockQueuedRow,
    stockPreparation,
    OPERATION_STOCK_ACTIONS,
    OPERATION_STOCK_COMPANY_ACTIONS,
    matchesOperationStockUsage,
    operationStockIndex,
    operationStockIdentityFrom,
    operationStockSubmission,
    operationStockLink,
    parseOperationStockRaw,
    operationStockEmptyChoices,
    sameOperationStockReview,
    decodeOperationStockView,
  } = api;
  let workspace = stockWorkspace();
  const companyWorkspace = stockWorkspace(null);
  const workspaceFor = (identity) =>
    identity.projectId === null ? companyWorkspace : workspace;
  const owner = ids.actor + ':' + ids.organization,
    slots = new Map(),
    identities = new Map(),
    histories = new Map(),
    cancellations = new Map(),
    store = { version: 0, rows: [] },
    traffic = [],
    requests = [],
    legacyCommands = [],
    errors = [],
    network = [],
    moduleReads = [],
    digest = (value) =>
      createHash('sha256').update(JSON.stringify(value)).digest('hex'),
    key = (identity) => {
      const value = operationStockIdentityFrom(identity);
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
    generation = 'stock-fixture',
    documents = 0,
    submissions = 0,
    lookups = 0,
    protectedLookups = 0,
    lose = null,
    full = false,
    allowed = true,
    capacityRecord = null,
    holdReason = null,
    releaseSave;
  function view(identity) {
    const slot = slots.get(key(identity));
    const result = stockView(identity, workspaceFor(identity), {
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
        canStartCurrent: false,
        canStartFresh: false,
        message:
          'This independent stock preparation was cancelled. Start another independent preparation.',
      });
    if (identity.recordId === capacityRecord)
      Object.assign(result, {
        currentValues:
          identity.mode === 'creation' ? result.currentValues : null,
        currentReview: null,
        currentSource: null,
        currentTarget: null,
        currentChoices: operationStockEmptyChoices(),
        canReview: false,
        canSubmit: false,
        canStartCurrent: false,
        conflict: true,
        message:
          'This stock is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source.',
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
    return operationStockSubmission(identity, slot.values, slot.review);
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

  function usageFor(identity, values) {
    if (
      !values ||
      !('lot_id' in values) ||
      !('source_location_id' in values) ||
      identity.projectId === null
    )
      return null;
    const seed = {
      projectId: identity.projectId,
      lotId: values.lot_id.toLowerCase(),
      sourceLocationId: values.source_location_id.toLowerCase(),
    };
    return matchesOperationStockUsage(identity, values, seed)
      ? { lotId: seed.lotId, sourceLocationId: seed.sourceLocationId }
      : null;
  }
  const protectedIdentity = stockIdentity('stock_transfer'),
    protectedSeed = stockReadyView(protectedIdentity, seedContext),
    protectedReceipt = stockReceipt(
      protectedIdentity,
      protectedSeed.values,
      protectedSeed.review,
      id(110),
    ),
    protectedOriginal = {
      supported: true,
      ref: {
        family: 'operation_stock',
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
      message: 'Exact original stock only',
    },
    protectedHistory = Array.from({ length: 5 }, (_, n) => ({
      id: digest(['earlier stock', n]),
      status: 'draft',
      target: clone(protectedSeed.target),
      values: {
        ...clone(protectedSeed.values),
        reason: '  Earlier stock ' + n + '\nOriginal line  ',
      },
      review: clone(protectedSeed.review),
      source: clone(protectedSeed.source),
      submissionId: null,
      receipt: null,
      attachments: null,
    }));
  function legacy(projectId, status, number) {
    const commandKey = id(number + 1000),
      action = projectId === null ? 'stock_adjustment' : 'stock_consumption';
    return {
      supported: true,
      ref: {
        family: 'legacy_stock_record',
        sourceMenu: 'a'.repeat(64),
        projectId,
        key: id(number),
      },
      token: digest(['legacy stock', projectId, status]),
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
          action,
          input: {
            ...(projectId === null ? {} : { project_id: projectId }),
            lot_id: ids.lot,
            source_location_id: projectId === null ? ids.warehouse : ids.site,
            quantity: '01.000000',
            reason: '  Original legacy stock  ',
            idempotency_key: commandKey,
          },
        },
      },
      legacyAcknowledgment:
        status === 'done'
          ? {
              kind: 'stored_legacy_evidence',
              remoteId: ids.original,
              acknowledgedVersion: 1,
              receipt: { stored: 'legacy only' },
            }
          : null,
      message: 'Stored evidence only',
    };
  }
  const protectedOriginals = [
      protectedOriginal,
      legacy(ids.project, 'done', 111),
      legacy(null, 'draft', 112),
    ],
    protectedTitles = [
      'Earlier typed stock original',
      'Legacy project stock evidence',
      'Legacy company stock draft',
    ],
    registerUrl =
      'https://local.test/dashboard/operations/inventory_transactions',
    balanceUrl =
      'https://local.test/dashboard/operations/stock?project=' + ids.project,
    commandUrl = (identity) =>
      'https://local.test' + operationStockLink(identity),
    actionUrl = (operation, projectId = ids.project) =>
      'https://local.test/dashboard/operations/command/' +
      operation +
      (projectId === null ? '?scope=company' : '?project=' + projectId);
  function options(url) {
    const parsed = new URL(url),
      base = {
        version: String(version).padStart(64, '0'),
        verified: Date.now(),
        persistViews: true,
        shell: { ...shell, currentHref: '/dashboard/operations' },
      };
    if (parsed.pathname === '/dashboard/operations/inventory_transactions')
      return {
        ...base,
        module: 'inventory_transactions',
        props: {
          entity: 'inventory_transactions',
          result: {
            rows: [
              {
                id: ids.original,
                number: 'MOV-2026-000001',
                kind: 'adjustment',
              },
            ],
            total: 1,
            page: 1,
          },
          actions: { stock: [...OPERATION_STOCK_ACTIONS] },
        },
      };
    if (parsed.pathname === '/dashboard/operations/stock') {
      const selectedProject = parsed.searchParams.get('project'),
        page = Number(parsed.searchParams.get('page') ?? 1);
      if (selectedProject !== null && selectedProject !== ids.project)
        return null;
      return {
        ...base,
        module:
          'operation-stock-balances:' + (selectedProject ?? 'all') + ':' + page,
        props: {
          organizationId: ids.organization,
          actorId: ids.actor,
          projectId: selectedProject,
          access: { schemaVersion: 1, complete: true, view: true },
          canConsume: selectedProject !== null,
          result: {
            rows: [
              {
                location_id: ids.site,
                lot_id: ids.lot,
                variant_id: ids.variant,
                location: 'Fixture site',
                material: 'Fixture material',
                unit: 'm2',
                available: '10.000000',
              },
              ...(workspace.choices.lots?.some(
                (lot) => lot.proof.id === id(501),
              )
                ? [
                    {
                      location_id: ids.site,
                      lot_id: id(501),
                      variant_id: ids.variant,
                      location: 'Fixture site',
                      material: 'Unrelated new lot',
                      unit: 'm2',
                      available: '8.000000',
                    },
                  ]
                : []),
            ],
            total: workspace.choices.lots?.some(
              (lot) => lot.proof.id === id(501),
            )
              ? 2
              : 1,
            page,
          },
          stockWorkspace: selectedProject === null ? null : clone(workspace),
        },
      };
    }
    const action = parsed.pathname.split('/').at(-1);
    if (
      !parsed.pathname.startsWith('/dashboard/operations/command/') ||
      !OPERATION_STOCK_ACTIONS.includes(action)
    )
      return null;
    if (!parsed.search)
      return {
        ...base,
        module: 'operation-stock-scope-chooser',
        props: {
          action,
          projects: [{ id: ids.project, label: 'Authorized stock project' }],
          companyAvailable: true,
          local: true,
        },
      };
    const projectId =
        parsed.searchParams.get('scope') === 'company'
          ? null
          : parsed.searchParams.get('project'),
      selected = projectId === null ? companyWorkspace : workspace;
    if (
      (projectId === null &&
        !OPERATION_STOCK_COMPANY_ACTIONS.includes(action)) ||
      (projectId !== null && projectId !== ids.project)
    )
      return null;
    const recordId = parsed.searchParams.get('draft');
    return {
      ...base,
      module: 'operation-stock-workspaces:' + (projectId ?? 'company'),
      props: {
        ...clone(selected),
        action,
        identity: recordId
          ? { operation: action, projectId, mode: 'creation', recordId }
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
      operationStockDrafts: 1,
      operationStockCancellations: 1,
      protectedOriginals: 1,
      protectedOriginalsAvailable: true,
    };
    try {
      assert.equal(request.owner, owner);
      for (const field of ['rows', 'part', 'recovery', 'operationCommand'])
        assert.equal(field in request, false, 'No generic stock mutation');
      const input =
        request.operationStockDraft ??
        request.operationStockCancellation ??
        request.protectedOriginal;
      if (input) {
        assert.equal(request.generation, generation);
        assert.ok(allowed, 'Current stock read access was revoked');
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
                    ...(request.operationStockCancellation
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
                          checkReceipt: ['token'],
                        }[input.action] ?? [])),
                  ];
        assert.deepEqual(
          Object.keys(input).sort(),
          fields.sort(),
          'Exact native stock request fields',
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
                assert.equal(original.ref.family, 'operation_stock');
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
        } else if (request.operationStockCancellation) {
          if (input.action === 'list')
            reply.operationStockCancellation = {
              supported: true,
              history: paginate([...cancellations.values()], input.cursor),
            };
          else {
            const identity = operationStockIdentityFrom(input),
              before = cancellation(identity, input.key);
            if (input.action === 'inspect')
              reply.operationStockCancellation = before;
            else {
              assert.equal(input.action, 'cancel');
              assert.equal(input.confirm, 'cancel_without_dispatch');
              assert.equal(input.token, before.token);
              if (before.status === 'cancelled') {
                assert.equal(input.request, before.cancellation);
                reply.operationStockCancellation = before;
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
                reply.operationStockCancellation = clone(terminal);
              }
            }
          }
        } else if (input.action === 'list')
          reply.operationStockDraft = {
            supported: true,
            saved: paginate(
              [...new Set([...slots.keys(), ...histories.keys()])].map(
                (savedKey) => ({
                  ...identities.get(savedKey),
                  usage: usageFor(
                    identities.get(savedKey),
                    slots.get(savedKey)?.values ??
                      histories.get(savedKey)?.at(-1)?.values,
                  ),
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
          const identity = operationStockIdentityFrom(input);
          assert.ok(
            identity.projectId === ids.project ||
              (identity.projectId === null &&
                OPERATION_STOCK_COMPANY_ACTIONS.includes(identity.operation)),
          );
          identities.set(key(identity), identity);
          if (input.action === 'history')
            reply.operationStockDraft = {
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
                  'Storage is full; the last confirmed stock remains saved.',
                );
              assert.equal(view(identity).canSave, true);
              assert.equal(input.token, token(identity));
              assert.equal('target' in input, false);
              const values = parseOperationStockRaw(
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
              const row = stockQueuedRow(before, input.submission);
              row.label =
                'Original ' + identity.operation + ' ' + identity.recordId;
              store.rows.push(row);
              store.version++;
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
            await decodeOperationStockView(result, identity);
            reply.operationStockDraft = {
              ...result,
              ...(input.action === 'checkReceipt'
                ? { receiptRequested: true }
                : {}),
            };
          }
        }
        if (lose === input.action) {
          lose = null;
          throw Error('Original stock ' + input.action + ' response lost.');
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
      operationStockSavedAvailable: slots.size > 0 || histories.size > 0,
      operationStockCancellationAvailable: cancellations.size > 0,
    };
  }
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('Stock bundle page error: ' + error.message);
  });
  await page.exposeFunction('stockStore', async (request) => {
    const reply = await handle(request);
    if (
      request.operationStockDraft?.action === 'save' &&
      request.operationStockDraft.values.reason === holdReason
    ) {
      holdReason = null;
      await new Promise((resolve) => {
        releaseSave = resolve;
      });
    }
    return reply;
  });
  await page.exposeFunction('stockModules', (request) => {
    moduleReads.push(request.url);
    return { url: request.url, options: options(request.url) };
  });
  await page.exposeFunction('stockLegacyCommand', (request) => {
    legacyCommands.push(clone(request));
    return { queued: true };
  });
  await page.addInitScript(() => {
    window.businessPhoneEdit = (request) => window.stockLegacyCommand(request);
    window.businessPhoneOffline = () => true;
    window.BusinessEditorStore = {
      onmessage: null,
      postMessage(raw) {
        void window
          .stockStore(JSON.parse(raw))
          .then((reply) => this.onmessage?.({ data: JSON.stringify(reply) }));
      },
    };
    window.BusinessModules = {
      onmessage: null,
      postMessage(raw) {
        const request = raw.startsWith('{') ? JSON.parse(raw) : { url: raw };
        if (!request.remember)
          void window
            .stockModules(request)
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
  const wait = async (predicate, label = 'Stock acknowledgment') => {
    for (let n = 0; n < 300; n++) {
      if (await predicate()) return;
      await page.waitForTimeout(25);
    }
    assert.ok(await predicate(), label);
  };
  const main = () => page.locator('main.bos-page:visible').first(),
    panel = (identity) =>
      main()
        .locator('[data-stock-record="' + identity.recordId + '"]')
        .first(),
    button = (identity, name) =>
      panel(identity).getByRole('button', { name, exact: true }),
    input = (identity, name) =>
      panel(identity).getByRole('textbox', { name, exact: true }),
    ready = (identity) =>
      wait(
        async () =>
          !(await button(identity, 'Review current stock source').isDisabled()),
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
        ? 'Open independent stock preparation'
        : 'Open saved stock command',
    ).click();
    await wait(() => slots.has(key(identity)));
    await ready(identity);
  };
  const capture = async (identity) => {
    await button(identity, 'Capture reviewed stock source').click();
    await ready(identity);
    assert.ok(
      sameOperationStockReview(
        slots.get(key(identity)).review,
        view(identity).currentReview,
      ),
    );
  };
  const refresh = async (identity) => {
    // A changed module is shown first; a second explicit review confirms that
    // same current module before native source capture is offered.
    await button(identity, 'Review current stock source').click();
    await ready(identity);
    await button(identity, 'Review current stock source').click();
    await ready(identity);
  };
  const queue = async (identity) => {
    await button(identity, 'Queue saved stock command').click();
    await ready(identity);
    assert.equal(slots.get(key(identity)).status, 'pending');
  };
  function prove(identity, createdId = id(300 + submissions)) {
    const slot = slots.get(key(identity));
    slot.attempted = true;
    slot.status = 'review';
    slot.serverReceipt = stockReceipt(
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
    await button(identity, 'Read original stock status').click();
    await ready(identity);
    if (lost) lose = 'checkReceipt';
    await button(identity, 'Check original stock receipt').click();
    if (lost) {
      await panel(identity)
        .getByText('Original stock checkReceipt response lost.', {
          exact: true,
        })
        .waitFor();
      await button(identity, 'Open saved stock command')
        .or(button(identity, 'Open independent stock preparation'))
        .click();
    }
    await ready(identity);
    await panel(identity)
      .getByText(/Original stock .* confirmed as/)
      .waitFor();
  }

  async function independent() {
    await main()
      .getByRole('button', {
        name: 'Start independent stock preparation',
        exact: true,
      })
      .click();
    await wait(() => new URL(page.url()).searchParams.has('draft'));
    const url = new URL(page.url()),
      identity = stockIdentity(
        url.pathname.split('/').at(-1),
        url.searchParams.get('draft'),
        url.searchParams.get('scope') === 'company'
          ? null
          : url.searchParams.get('project'),
      );
    await open(identity, false);
    return identity;
  }
  const referenceLabels = {
    receipt_item_id: 'Accepted receipt item',
    lot_id: 'Receipt lot',
    source_location_id: 'Source location',
    destination_location_id: 'Destination',
    request_item_id: 'Approved request item',
    area_id: 'Area',
    task_id: 'Task',
    work_package_id: 'Work package',
    estimate_line_id: 'Estimate line',
  };
  async function complete(identity, overrides = {}) {
    const values = stockPreparation(
      identity.operation,
      workspaceFor(identity),
      overrides,
    ).values;
    for (const [field, value] of Object.entries(values)) {
      if (field === 'project_id') continue;
      const label =
        referenceLabels[field] ??
        (field === 'original_transaction_id'
          ? identity.operation === 'stock_reversal'
            ? 'Original movement'
            : 'Original issue'
          : null);
      if (label) {
        if (slots.get(key(identity)).values[field] !== value)
          await choose(identity, label, value);
      } else
        await fill(
          identity,
          {
            quantity:
              identity.operation === 'stock_adjustment'
                ? 'Quantity delta'
                : 'Quantity',
            physical_quantity: 'Physical quantity',
            received_by: 'Received by',
            movement_date: 'Movement date',
            reason: 'Reason',
          }[field],
          value,
        );
    }
    if (!(await button(identity, 'Capture reviewed stock source').isDisabled()))
      await capture(identity);
    return values;
  }
  try {
    await page.goto(registerUrl, { waitUntil: 'domcontentloaded' });
    const actions = page.getByRole('navigation', {
      name: 'Create or record actions',
      exact: true,
    });
    await actions.getByRole('link').first().waitFor();
    assert.equal(await actions.getByRole('link').count(), 10);
    for (const operation of OPERATION_STOCK_ACTIONS)
      assert.equal(
        await actions
          .locator('a[href="/dashboard/operations/command/' + operation + '"]')
          .count(),
        1,
      );
    await actions
      .locator('a[href="/dashboard/operations/command/stock_transfer"]')
      .click();
    await main()
      .getByRole('heading', {
        name: 'Choose a scope for transfer',
        exact: true,
      })
      .waitFor();
    assert.equal(
      traffic.length,
      0,
      'Scope navigation does not grant stock authoring.',
    );
    assert.equal(
      await main()
        .getByRole('textbox', { name: 'Search stock projects', exact: true })
        .getAttribute('maxlength'),
      '100',
    );
    assert.equal(
      await main()
        .getByRole('link', { name: 'Company stock — no project', exact: true })
        .count(),
      1,
    );
    await main()
      .getByRole('link', { name: 'Authorized stock project', exact: true })
      .click();
    const first = await independent();
    assert.equal(
      documents,
      1,
      'Register, scope and preparation navigation stays within the bundle.',
    );
    await fill(first, 'Quantity', '2.');
    await fill(first, 'Movement date', '2026-02-');
    await fill(first, 'Reason', '  First unfinished stock 🧱\nSecond line  ');
    const firstRaw = clone(slots.get(key(first)).values);
    assert.equal(slots.get(key(first)).review, null);
    assert.equal(
      await button(first, 'Queue saved stock command').isDisabled(),
      true,
    );
    await capture(first);
    assert.equal(view(first).target, null);
    await page.reload();
    await open(first, false);
    assert.deepEqual(slots.get(key(first)).values, firstRaw);
    assert.equal(await input(first, 'Movement date').inputValue(), '2026-02-');
    assert.equal(await input(first, 'Quantity').inputValue(), '2.');
    await complete(first, {
      reason: '  First exact movement  ',
      area_id: ids.area,
      task_id: ids.task,
      work_package_id: ids.package,
      estimate_line_id: ids.estimateLine,
    });
    const firstReview = clone(slots.get(key(first)).review);
    await fill(first, 'Reason', '  Raw reason after review  ');
    assert.deepEqual(slots.get(key(first)).review, firstReview);
    assert.equal(
      await button(first, 'Queue saved stock command').isDisabled(),
      false,
    );

    await main()
      .getByRole('link', {
        name: 'Prepare another independent stock movement',
        exact: true,
      })
      .click();
    const second = await independent();
    assert.notEqual(second.recordId, first.recordId);
    await complete(second);
    const secondRaw = clone(slots.get(key(second)).values);
    lose = 'submit';
    await button(second, 'Queue saved stock command').click();
    await panel(second)
      .getByText('Original stock submit response lost.', { exact: true })
      .waitFor();
    await button(second, 'Reopen retained stock').click();
    await ready(second);
    assert.equal(submissions, 1);
    assert.equal(slots.get(key(second)).status, 'pending');
    assert.deepEqual(slots.get(key(first)).review, firstReview);
    const cancellationPanel = saves().getByRole('region', {
      name: 'Cancel never dispatched stock',
      exact: true,
    });
    await cancellationPanel
      .getByRole('button', {
        name: 'Inspect unsent stock cancellation',
        exact: true,
      })
      .click();
    await cancellationPanel.getByRole('checkbox').check();
    lose = 'cancel';
    await cancellationPanel
      .getByRole('button', {
        name: 'Cancel this unsent stock command',
        exact: true,
      })
      .click();
    await cancellationPanel
      .getByText('Original stock cancel response lost.', { exact: true })
      .waitFor();
    await cancellationPanel
      .getByRole('button', {
        name: 'Confirm the same stock cancellation',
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
    const savesBeforeClosedRead = traffic.filter(
      (request) => request.action === 'save',
    ).length;
    await page.goto(commandUrl(second), { waitUntil: 'domcontentloaded' });
    await button(second, 'Open independent stock preparation').click();
    await ready(second);
    await panel(second)
      .getByText(
        'This independent stock preparation was cancelled. Start another independent preparation.',
        { exact: true },
      )
      .waitFor();
    assert.equal(slots.has(key(second)), false);
    assert.equal(await panel(second).getByRole('textbox').count(), 0);
    assert.equal(
      await button(second, 'Queue saved stock command').isDisabled(),
      true,
    );
    assert.equal(
      traffic.filter((request) => request.action === 'save').length,
      savesBeforeClosedRead,
    );
    await summary(panel(second), 'Earlier stock preparations').click();
    await button(second, 'Review earlier stock preparations').click();
    await panel(second)
      .getByText('Cancelled before dispatch', { exact: true })
      .waitFor();

    await open(first);
    lose = 'save';
    await input(first, 'Reason').fill('  Lost stock raw save  ');
    await panel(first)
      .getByText('Original stock save response lost.', { exact: true })
      .waitFor();
    assert.equal(
      slots.get(key(first)).values.reason,
      '  Lost stock raw save  ',
    );
    await button(first, 'Reopen retained stock').click();
    await ready(first);
    full = true;
    await input(first, 'Reason').fill('  Visible unsaved stock tail  ');
    await panel(first)
      .getByText('Storage is full; the last confirmed stock remains saved.', {
        exact: true,
      })
      .waitFor();
    assert.ok(
      (await panel(first).textContent()).includes(
        '  Visible unsaved stock tail  ',
      ),
      'The unconfirmed raw tail remains visible after the storage error.',
    );
    assert.equal(
      slots.get(key(first)).values.reason,
      '  Lost stock raw save  ',
    );
    full = false;
    await button(first, 'Reopen retained stock').click();
    await ready(first);
    holdReason = 'First serial raw stock';
    await input(first, 'Reason').fill(holdReason);
    await wait(() => holdReason === null);
    await input(first, 'Reason').fill('Second serial raw stock');
    await input(first, 'Reason').fill('First serial raw stock');
    releaseSave();
    await ready(first);
    assert.equal(slots.get(key(first)).values.reason, 'First serial raw stock');
    await choose(first, 'Area', '');
    lose = 'review';
    await button(first, 'Capture reviewed stock source').click();
    await panel(first)
      .getByText('Original stock review response lost.', { exact: true })
      .waitFor();
    await button(first, 'Reopen retained stock').click();
    await ready(first);
    assert.equal(slots.get(key(first)).review.fragments.area, null);
    const selectedBefore = clone(slots.get(key(first)).review),
      changedLot = workspace.choices.lots[0];
    changedLot.proof.version++;
    changedLot.body.record.version++;
    changedLot.proof.context = contextToken(800);
    version++;
    await button(first, 'Read original stock status').click();
    await ready(first);
    assert.equal(
      await button(first, 'Queue saved stock command').isDisabled(),
      true,
    );
    assert.deepEqual(slots.get(key(first)).review, selectedBefore);
    await refresh(first);
    await capture(first);
    for (let n = 0; n < 5; n++) {
      await choose(first, 'Area', n % 2 ? '' : ids.area);
      await capture(first);
    }
    await summary(panel(first), 'Earlier stock preparations').click();
    await button(first, 'Review earlier stock preparations').click();
    await wait(
      async () => (await panel(first).getByRole('article').count()) === 4,
    );
    await button(first, 'More earlier stock preparations').click();
    await wait(
      async () => (await panel(first).getByRole('article').count()) === 8,
    );
    const unchanged = clone(slots.get(key(first)).review),
      addedLot = clone(workspace.choices.lots[0]);
    addedLot.proof.id = id(501);
    addedLot.proof.context = contextToken(501);
    addedLot.body.record.id = id(501);
    addedLot.body.record.receipt_item_id = id(503);
    addedLot.body.record.label = 'Unrelated new lot';
    workspace.choices.lots.push(addedLot);
    workspace.choices.balances.push({
      baseContext: workspace.authorityContext,
      eligible: true,
      proof: {
        kind: 'balance',
        id: id(502),
        version: null,
        context: contextToken(502),
        lotId: id(501),
        locationId: ids.site,
      },
      body: { lotId: id(501), locationId: ids.site, quantity: '8' },
    });
    workspace.choices.balanceInventories.push({
      baseContext: workspace.authorityContext,
      eligible: true,
      proof: {
        kind: 'balance_inventory',
        id: id(501),
        version: null,
        context: contextToken(503),
      },
      body: { lotId: id(501), complete: true, knownLocationIds: [ids.site] },
    });
    version++;
    assert.ok(operationStockIndex(workspace));
    await refresh(first);
    assert.deepEqual(slots.get(key(first)).review, unchanged);
    assert.equal(
      await button(first, 'Queue saved stock command').isDisabled(),
      false,
    );
    await queue(first);
    const firstCommit = prove(first);
    await receipt(first, true);
    assert.equal(
      firstCommit.serverReceipt.result.record.movement_date,
      '2026-12-24',
    );
    assert.equal(
      await button(first, 'Start from current stock source').count(),
      0,
    );
    assert.equal(
      await panel(first).locator('input,textarea,select').count(),
      0,
    );

    for (const operation of OPERATION_STOCK_ACTIONS) {
      await page.goto(actionUrl(operation), { waitUntil: 'domcontentloaded' });
      const identity = await independent(),
        overrides =
          operation === 'stock_adjustment'
            ? { quantity: '999999999999999999.123456' }
            : {};
      await complete(identity, overrides);
      if (operation === 'stock_issue_to_site') {
        await fill(identity, 'Received by', '');
        assert.equal(
          await button(identity, 'Queue saved stock command').isDisabled(),
          true,
        );
        assert.ok(
          view(identity).source,
          'The required receiver is a form rule separate from SQL source evidence.',
        );
        await fill(identity, 'Received by', '  Original receiver  ');
      }
      if (operation === 'stock_reversal') {
        assert.equal(await input(identity, 'Movement date').count(), 0);
        assert.equal(await input(identity, 'Quantity').count(), 0);
      }
      await queue(identity);
      const slot = prove(identity);
      await receipt(identity);
      assert.equal(slot.serverReceipt.result.kind, operation.slice(6));
      assert.equal(
        slot.serverReceipt.result.record.idempotency_key,
        slot.submissionId,
      );
      assert.equal(Object.hasOwn(slot.serverReceipt.result, 'version'), false);
      assert.equal(Object.hasOwn(slot.serverReceipt.target, 'version'), false);
      for (const field of ['lotCost', 'count', 'request'])
        assert.equal(Object.hasOwn(slot.serverReceipt.result, field), false);
      if (operation === 'stock_count') {
        assert.equal(slot.serverReceipt.result.effects.countRecorded, true);
        assert.equal(slot.serverReceipt.result.movements.length, 0);
      }
      if (operation === 'stock_purchase_receipt')
        assert.equal(slot.serverReceipt.result.movements[0].quantity, '25');
      if (operation === 'stock_adjustment')
        assert.equal(
          slot.serverReceipt.result.movements[0].quantity,
          '999999999999999999.123456',
        );
      if (operation === 'stock_reversal') {
        assert.equal(
          slot.serverReceipt.result.record.source_location_id,
          slot.review.fragments.original.body.record.destination_location_id,
        );
        assert.equal(
          slot.serverReceipt.result.record.document_snapshot.source,
          slot.review.fragments.original.body.record.document_snapshot.source,
        );
      }
    }
    for (const operation of OPERATION_STOCK_COMPANY_ACTIONS) {
      await page.goto(actionUrl(operation, null), {
        waitUntil: 'domcontentloaded',
      });
      const identity = await independent(),
        overrides =
          operation === 'stock_count'
            ? { physical_quantity: '-0', source_location_id: ids.emptyLocation }
            : {};
      await complete(identity, overrides);
      assert.equal(slots.get(key(identity)).values.project_id, '');
      assert.equal(identity.projectId, null);
      if (operation === 'stock_count')
        assert.equal(
          view(identity).source.fragments.sourceBalance.kind,
          'absent',
        );
      await queue(identity);
      const slot = prove(identity);
      await receipt(identity);
      assert.equal(slot.serverReceipt.result.record.project_id, null);
      if (operation === 'stock_count') {
        assert.equal(slot.serverReceipt.result.movements.length, 0);
        assert.equal(slot.serverReceipt.result.effects.countRecorded, true);
      }
    }
    console.log(
      'All ten stock actions, company movements, exact decimals, zero counts, reversal and original receipts passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );

    await page.goto('https://local.test/dashboard/operations/stock', {
      waitUntil: 'domcontentloaded',
    });
    await main()
      .getByRole('heading', { name: 'Usable stock', exact: true })
      .waitFor();
    assert.equal(
      await main()
        .locator('summary')
        .filter({ hasText: /^Record usage$/ })
        .count(),
      0,
    );
    assert.equal(
      await main().getByText('10.000000', { exact: true }).count(),
      1,
    );
    await page.goto(balanceUrl, { waitUntil: 'domcontentloaded' });
    await summary(main(), 'Record usage').click();
    const usage = main()
      .getByRole('region', {
        name: 'Record usage',
        exact: true,
      })
      .first();
    assert.equal(
      await usage
        .getByRole('combobox', { name: 'Record', exact: true })
        .inputValue(),
      'stock_consumption',
    );
    await usage
      .getByRole('button', { name: 'Prepare stock usage', exact: true })
      .click();
    let usageIdentity = stockIdentity(
      'stock_consumption',
      await usage
        .locator('[data-stock-record]')
        .getAttribute('data-stock-record'),
    );
    await open(usageIdentity, false);
    assert.equal(slots.get(key(usageIdentity)).values.lot_id, ids.lot);
    assert.equal(
      slots.get(key(usageIdentity)).values.source_location_id,
      ids.site,
    );
    for (const field of [
      'Movement date',
      'Receipt lot',
      'Source location',
      'Area',
    ])
      assert.equal(
        await panel(usageIdentity).getByLabel(field, { exact: true }).count(),
        0,
      );
    await fill(usageIdentity, 'Quantity', '1.250000');
    await fill(usageIdentity, 'Reason', '  Inline used material  ');
    await capture(usageIdentity);
    const firstUsage = clone(slots.get(key(usageIdentity))),
      firstUsageIdentity = usageIdentity;
    await main()
      .locator('summary')
      .filter({ hasText: /^Record usage$/ })
      .nth(1)
      .click();
    const otherUsage = main()
      .getByRole('region', { name: 'Record usage', exact: true })
      .nth(1);
    await otherUsage
      .getByRole('button', { name: 'Prepare stock usage', exact: true })
      .click();
    const otherIdentity = stockIdentity(
      'stock_consumption',
      await otherUsage
        .locator('[data-stock-record]')
        .getAttribute('data-stock-record'),
    );
    await open(otherIdentity, false);
    assert.notEqual(otherIdentity.recordId, firstUsageIdentity.recordId);
    assert.equal(slots.get(key(otherIdentity)).values.lot_id, id(501));
    assert.equal(
      slots.get(key(otherIdentity)).values.source_location_id,
      ids.site,
    );
    await fill(otherIdentity, 'Quantity', '2.000000');
    await fill(otherIdentity, 'Reason', '  Independent second balance row  ');
    await capture(otherIdentity);
    await queue(otherIdentity);
    prove(otherIdentity);
    await receipt(otherIdentity);
    assert.deepEqual(slots.get(key(firstUsageIdentity)), firstUsage);
    await usage
      .getByRole('combobox', { name: 'Record', exact: true })
      .selectOption('stock_scrap');
    const currentPanel = usage.locator('[data-stock-record]:visible');
    usageIdentity = stockIdentity(
      'stock_scrap',
      await currentPanel.getAttribute('data-stock-record'),
    );
    await open(usageIdentity, false);
    assert.notEqual(usageIdentity.recordId, firstUsageIdentity.recordId);
    assert.deepEqual(slots.get(key(firstUsageIdentity)), firstUsage);
    await fill(usageIdentity, 'Quantity', '0.500000');
    await fill(usageIdentity, 'Reason', '  Scrap reason  ');
    await capture(usageIdentity);
    await queue(usageIdentity);
    prove(usageIdentity);
    await receipt(usageIdentity);
    await page.reload();
    await summary(main(), 'Record usage').click();
    const usageSaved = main()
      .getByRole('region', {
        name: 'Saved stock preparations',
        exact: true,
      })
      .first();
    await usageSaved
      .getByRole('button', {
        name: 'Find saved stock preparations',
        exact: true,
      })
      .click();
    await wait(
      async () =>
        !(await usageSaved
          .getByRole('button', {
            name: 'Find saved stock preparations',
            exact: true,
          })
          .isDisabled()),
    );
    await usageSaved
      .getByText('No saved stock preparations are listed on this page.', {
        exact: true,
      })
      .waitFor();
    for (
      let n = 0;
      n < 10 &&
      !(await usageSaved
        .getByRole('article')
        .filter({ hasText: firstUsageIdentity.recordId })
        .count());
      n++
    ) {
      const more = usageSaved.getByRole('button', {
        name: 'More saved stock preparations',
        exact: true,
      });
      if (!(await more.count())) break;
      await more.click();
      await wait(
        async () =>
          !(await usageSaved
            .getByRole('button', {
              name: 'Find saved stock preparations',
              exact: true,
            })
            .isDisabled()),
      );
    }
    const resumed = usageSaved
      .getByRole('article')
      .filter({ hasText: firstUsageIdentity.recordId });
    await resumed
      .getByRole('button', {
        name: 'Open this saved stock preparation',
        exact: true,
      })
      .click();
    await open(firstUsageIdentity, false);
    assert.equal(
      await input(firstUsageIdentity, 'Reason').inputValue(),
      '  Inline used material  ',
    );
    assert.equal(
      await input(firstUsageIdentity, 'Quantity').inputValue(),
      '1.250000',
    );
    assert.deepEqual(
      slots.get(key(firstUsageIdentity)).review,
      firstUsage.review,
    );
    const fullFormRaw = {
      ...clone(slots.get(key(firstUsageIdentity)).values),
      movement_date: '2026-12-23',
    };
    slots.get(key(firstUsageIdentity)).values = fullFormRaw;
    await button(firstUsageIdentity, 'Read original stock status').click();
    await button(firstUsageIdentity, 'Reopen retained stock').click();
    await panel(firstUsageIdentity)
      .getByText(
        'This saved movement has other fields or belongs to another balance. Open its full stock form to inspect the exact original.',
        { exact: true },
      )
      .waitFor();
    assert.equal(
      await panel(firstUsageIdentity).getByRole('textbox').count(),
      0,
    );
    assert.deepEqual(slots.get(key(firstUsageIdentity)).values, fullFormRaw);
    await panel(firstUsageIdentity)
      .getByRole('link', {
        name: 'Open full saved stock movement',
        exact: true,
      })
      .click();
    await open(firstUsageIdentity, false);
    assert.equal(
      await input(firstUsageIdentity, 'Movement date').inputValue(),
      '2026-12-23',
    );
    assert.deepEqual(slots.get(key(firstUsageIdentity)).values, fullFormRaw);

    const readOnly = stockIdentity('stock_adjustment', id(900));
    await open(readOnly);
    await complete(readOnly);
    const readOnlyOriginal = clone(slots.get(key(readOnly))),
      fullWorkspace = clone(workspace);
    workspace = {
      ...workspace,
      access: { schemaVersion: 1, complete: false, view: true, submit: false },
      authorityContext: null,
      bases: [],
      choices: operationStockEmptyChoices(),
      reason: 'Current stock authoring source is incomplete.',
    };
    version++;
    await refresh(readOnly);
    await fill(
      readOnly,
      'Reason',
      '  Raw save while authoring is unavailable  ',
    );
    assert.equal(
      slots.get(key(readOnly)).values.reason,
      '  Raw save while authoring is unavailable  ',
    );
    assert.deepEqual(slots.get(key(readOnly)).review, readOnlyOriginal.review);
    assert.equal(
      await button(readOnly, 'Capture reviewed stock source').isDisabled(),
      true,
    );
    assert.equal(
      await button(readOnly, 'Queue saved stock command').isDisabled(),
      true,
    );
    workspace = clone(fullWorkspace);
    version++;
    workspace.choices.lots[0].body.record.label =
      ' '.repeat(450 * 1024) + 'Original padded stock label';
    assert.ok(operationStockIndex(workspace));
    const boundedIdentity = stockIdentity('stock_adjustment', id(901)),
      boundedReady = stockReadyView(boundedIdentity, workspace);
    slots.set(key(boundedIdentity), {
      values: clone(boundedReady.values),
      review: clone(boundedReady.review),
      status: 'draft',
      submissionId: null,
      receipt: null,
    });
    identities.set(key(boundedIdentity), boundedIdentity);
    capacityRecord = boundedIdentity.recordId;
    version++;
    await open(boundedIdentity);
    await panel(boundedIdentity)
      .getByText(/^This stock is too large to review here\./)
      .waitFor();
    await fill(
      boundedIdentity,
      'Reason',
      '  Bounded raw save keeps exact original source  ',
    );
    assert.equal(
      slots.get(key(boundedIdentity)).review.fragments.lot.body.record.label,
      workspace.choices.lots[0].body.record.label,
    );
    assert.equal(
      await button(
        boundedIdentity,
        'Capture reviewed stock source',
      ).isDisabled(),
      true,
    );
    assert.equal(
      await button(boundedIdentity, 'Queue saved stock command').isDisabled(),
      true,
    );
    workspace = fullWorkspace;
    capacityRecord = null;
    version++;

    await open(readOnly);
    await saves()
      .getByRole('button', {
        name: 'Review cancelled stock originals',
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
          name: 'Original legacy stock input',
          exact: true,
        })
        .waitFor();
      assert.ok(
        (await original.textContent()).includes('  Original legacy stock  '),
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
      const nativeOriginal = protectedOriginals[protectedTitles.indexOf(title)];
      assert.notEqual(
        nativeOriginal.ref.key,
        nativeOriginal.legacyInput.values.input.idempotency_key,
      );
      assert.ok(
        (await original.textContent()).includes(
          nativeOriginal.legacyInput.values.input.idempotency_key,
        ),
      );
    }
    const earlier = originalArticle(protectedTitles[0]);
    await earlier
      .getByRole('button', { name: 'Inspect protected original', exact: true })
      .click();
    await earlier.locator('[aria-label="Original stock source"]').waitFor();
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
    assert.deepEqual(protectedOriginal.review, protectedBefore.review);
    assert.deepEqual(protectedOriginal.values, protectedBefore.values);
    allowed = false;
    await earlier
      .getByRole('button', { name: 'Read original status', exact: true })
      .click();
    await earlier
      .getByText('Current stock read access was revoked', { exact: true })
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
    generation = 'stock-next-generation';
    await button(readOnly, 'Read original stock status').click();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('business-access-revoked')),
    );
    await wait(
      async () => (await panel(readOnly).getByRole('textbox').count()) === 0,
    );
    assert.deepEqual(slots.get(key(readOnly)), retainedBeforeRevocation);
    assert.deepEqual(histories.get(key(second)).at(-1), secondArchive);
    assert.equal(
      lookups,
      submissions - cancellations.size,
      'Every dispatched original is recovered by one receipt-only lookup.',
    );
    assert.equal(protectedLookups, 1);
    assert.equal(
      legacyCommands.length,
      0,
      'Both stock entries use retained commands, never cmd_stock.',
    );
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
    for (const operation of OPERATION_STOCK_ACTIONS)
      assert.ok(
        traffic.some(
          (request) =>
            request.action === 'submit' && request.operation === operation,
        ),
      );
    console.log(
      'Retained stock packaged scenario passed (' +
        (offline ? 'offline' : 'online') +
        ').',
    );
  } catch (error) {
    console.error(
      'Stock packaged failure at ' + page.url() + ': ' + error.message,
    );
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      )
        .replace(/ {100,}/g, '[retained padding]')
        .slice(-3500),
    );
    throw error;
  } finally {
    if (process.env.OPERATION_STOCK_TRACE)
      await writeFile(
        process.env.OPERATION_STOCK_TRACE +
          (offline ? '-offline.json' : '-online.json'),
        JSON.stringify(
          {
            owner,
            requests: requests.flatMap((request) => {
              const field = [
                'operationStockDraft',
                'operationStockCancellation',
                'protectedOriginal',
              ].find((name) => Object.hasOwn(request, name));
              return field
                ? [
                    {
                      channel:
                        field === 'operationStockDraft'
                          ? 'draft'
                          : field === 'operationStockCancellation'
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
