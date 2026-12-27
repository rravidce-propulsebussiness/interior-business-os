import assert from 'node:assert/strict';

/** Synthetic transport for shared UI checks. Native tests own authorization,
 * disk durability, source/queue atomicity and receipt validation. */
export function operationDraftFixture({
  operation = 'milestone_progress',
  entries,
  address,
  generation,
  store,
}) {
  assert.ok(
    ['milestone_progress', 'site_note', 'task_progress'].includes(operation),
  );
  const siteNote = operation === 'site_note';
  const taskProgress = operation === 'task_progress';
  const noun = siteNote
    ? 'site note'
    : taskProgress
      ? 'task progress'
      : 'milestone';
  const sourceLabel = siteNote || taskProgress ? 'task' : 'milestone';
  const entity =
    siteNote || taskProgress ? 'project_tasks' : 'project_milestones';
  const label = siteNote
    ? 'Add site note'
    : taskProgress
      ? 'Update task progress'
      : 'Update milestone';
  const drafts = new Map();
  const reads = [];
  const writes = [];
  const submissions = [];
  const restarts = [];
  const freshStarts = [];
  const rejected = [];
  const traffic = [];
  const legacy = new Set();
  const unsupported = new Set();
  const missingFresh = new Set();
  const uncertain = new Set();
  const sources = new Map();
  const current = (id) => entries[address(id)].props;
  const entityFor = (action) =>
    action === 'milestone_progress'
      ? 'project_milestones'
      : ['site_note', 'task_progress'].includes(action)
        ? 'project_tasks'
        : '';
  const related = (id) => {
    const rows = store.rows.filter(
      (row) =>
        row.kind === 'operation' &&
        row.input?.input?.id === id &&
        row.input.action !== operation &&
        entityFor(row.input.action) === entity,
    );
    return {
      pending: rows.some((row) => row.state !== 'done'),
      acknowledgedVersion: Math.max(
        0,
        ...rows.map((row) => row.acknowledgedVersion ?? 0),
      ),
    };
  };
  const token = (id, value) =>
    id +
    ':' +
    value.epoch +
    (taskProgress ? ':' + current(id).permissions.complete : '') +
    ':' +
    JSON.stringify(related(id));
  const reply = (id, value) => ({
    supported: true,
    token: token(id, value),
    values: structuredClone(value.values),
    version: value.version,
    currentVersion: current(id).sourceVersion,
    canStartCurrent:
      !legacy.has(id) &&
      !related(id).pending &&
      related(id).acknowledgedVersion <= current(id).sourceVersion &&
      !value.conflict &&
      current(id).permissions.submit &&
      value.status === 'done' &&
      Number.isSafeInteger(value.acknowledgedVersion) &&
      current(id).sourceVersion >= value.acknowledgedVersion &&
      value.version < current(id).sourceVersion,
    ...(missingFresh.has(id)
      ? {}
      : {
          canStartFresh:
            !legacy.has(id) &&
            !related(id).pending &&
            related(id).acknowledgedVersion <= current(id).sourceVersion &&
            !value.conflict &&
            current(id).permissions.submit &&
            value.status === 'draft' &&
            value.values !== null &&
            !Object.hasOwn(value, 'submission') &&
            value.version < current(id).sourceVersion &&
            !store.rows.some(
              (row) =>
                row.state !== 'done' &&
                row.input?.input?.id === id &&
                entityFor(row.input.action) === entity,
            ),
        }),
    conflict:
      legacy.has(id) ||
      related(id).pending ||
      related(id).acknowledgedVersion > current(id).sourceVersion ||
      value.conflict ||
      value.version !== current(id).sourceVersion ||
      !current(id).permissions.submit,
    status: value.status,
    message:
      value.message ||
      (legacy.has(id) || related(id).pending
        ? `An earlier ${sourceLabel} command needs confirmation. These inputs remain saved; review the earlier phone save before submitting.`
        : related(id).acknowledgedVersion > current(id).sourceVersion
          ? `The ${sourceLabel} version, status or permission changed. Earlier inputs are retained for comparison and cannot be submitted.`
          : value.version !== current(id).sourceVersion
            ? `This saved update uses an earlier ${sourceLabel} version. Review it before continuing.`
            : !current(id).permissions.submit
              ? `Current access does not allow this ${noun} update. Your inputs remain saved.`
              : value.status === 'draft'
                ? ''
                : value.status === 'done'
                  ? `This update was confirmed. Start from the current ${sourceLabel} to edit again.`
                  : `This saved ${noun} awaits confirmation. Its inputs remain saved.`),
  });
  const reject = (command, message) => {
    rejected.push(structuredClone(command));
    return { ok: false, message };
  };
  const validateRaw = (values) => {
    assert.deepEqual(Object.keys(values), ['form']);
    if (siteNote) {
      assert.deepEqual(Object.keys(values.form), ['note']);
      assert.equal(typeof values.form.note, 'string');
      assert.ok(values.form.note.length <= 10000);
      return;
    }
    assert.deepEqual(Object.keys(values.form).sort(), [
      'completion_percentage',
      'reason',
      'status',
    ]);
    assert.ok(
      (taskProgress
        ? ['', 'todo', 'in_progress', 'blocked', 'done', 'cancelled']
        : [
            '',
            'not_started',
            'in_progress',
            'blocked',
            'completed',
            'cancelled',
          ]
      ).includes(values.form.status),
    );
    assert.equal(typeof values.form.completion_percentage, 'string');
    assert.ok(
      values.form.completion_percentage.length <= (taskProgress ? 25 : 26),
    );
    assert.equal(typeof values.form.reason, 'string');
    assert.ok(values.form.reason.length <= (taskProgress ? 3000 : 10000));
  };
  return {
    drafts,
    reads,
    writes,
    submissions,
    restarts,
    freshStarts,
    rejected,
    traffic,
    legacy,
    unsupported,
    missingFresh,
    uncertain,
    confirm(operation, receipt) {
      const row = store.rows.find((item) => item.key === operation);
      const source = sources.get(operation);
      assert.ok(row && source);
      assert.equal(receipt.id, row.input.input.id);
      assert.equal(receipt.entity, entity);
      assert.equal(receipt.version, row.input.input.version + 1);
      row.state = 'done';
      row.acknowledgedVersion = receipt.version;
      source.status = 'done';
      source.acknowledgedVersion = receipt.version;
      source.epoch++;
      store.version++;
    },
    unconfirmed(operationKey, receipt) {
      const row = store.rows.find((item) => item.key === operationKey);
      const source = sources.get(operationKey);
      assert.ok(row && source);
      assert.notDeepEqual(receipt, {
        id: row.input.input.id,
        entity,
        version: row.input.input.version + 1,
      });
      // Model a native review result. Native tests verify which receipts may
      // acknowledge the source; this fixture checks the resulting shared UI.
      row.state = 'review';
      source.status = 'review';
      source.message = `The ${noun} receipt was not confirmed. Review the saved copy before trying again.`;
      source.epoch++;
      store.version++;
    },
    handle(request, pageUrl) {
      assert.equal(request.generation, generation);
      const command = request.operationDraft;
      assert.equal(command.operation, operation);
      const { action, id } = command;
      traffic.push({ action, id, url: pageUrl });
      const page = new URL(pageUrl);
      const expected = new URL(address(id));
      if (page.origin !== expected.origin || !entries[pageUrl])
        return reject(command, 'Current workspace access is required.');
      if (
        action !== 'save' &&
        (page.pathname !== expected.pathname ||
          page.searchParams.getAll('id').length !== 1 ||
          page.searchParams.get('id') !== id ||
          page.searchParams.getAll('project').length > 1 ||
          (page.searchParams.has('project') &&
            page.searchParams.get('project') !== current(id).projectId) ||
          [...page.searchParams.keys()].some(
            (key) => !['id', 'project'].includes(key),
          ))
      )
        return reject(
          command,
          `Open this exact ${sourceLabel} before continuing.`,
        );
      if (unsupported.has(id)) return { ok: true };
      const access = current(id);
      if (!access.permissions.view || command.version !== access.sourceVersion)
        return reject(
          command,
          `The ${sourceLabel} version or access changed. Reopen it before continuing.`,
        );
      let value = drafts.get(id);
      if (!value) {
        value = {
          values: null,
          version: command.version,
          epoch: 0,
          conflict: false,
          status: 'draft',
          message: '',
          archives: [],
        };
        drafts.set(id, value);
      }
      if (action === 'read') reads.push({ id, version: command.version });
      else if (action === 'history') {
        const cursor = Number(command.cursor || 0);
        return {
          ok: true,
          operationDraft: {
            ...reply(id, value),
            values: null,
            history: {
              items: structuredClone(value.archives.slice(cursor, cursor + 4)),
              next:
                cursor + 4 < value.archives.length ? String(cursor + 4) : null,
            },
          },
        };
      } else {
        if (command.token !== token(id, value))
          return reject(
            command,
            `Saved ${noun} changed. Reopen to review both copies.`,
          );
        if (!access.permissions.submit || legacy.has(id))
          return reject(
            command,
            `Current access does not allow this ${noun} update. Your inputs remain saved.`,
          );
        if (action === 'start' || action === 'startFresh') {
          const fresh = action === 'startFresh';
          assert.equal(
            fresh
              ? reply(id, value).canStartFresh
              : reply(id, value).canStartCurrent,
            true,
          );
          assert.equal(value.status, fresh ? 'draft' : 'done');
          if (fresh) {
            assert.equal(Object.hasOwn(value, 'submission'), false);
            const initial = access.initial;
            assert.deepEqual(command.values, {
              form: siteNote
                ? { note: initial.note }
                : {
                    status: initial.status,
                    completion_percentage: initial.completion_percentage,
                    reason: initial.reason,
                  },
            });
          }
          assert.ok(value.version < command.version);
          assert.match(command.restart, /^[0-9a-f-]{36}$/i);
          validateRaw(command.values);
          value.archives.push({
            id: 'saved-' + value.epoch,
            version: value.version,
            status: fresh ? 'draft' : 'done',
            values: structuredClone(value.values),
          });
          value.values = structuredClone(command.values);
          value.version = command.version;
          value.status = 'draft';
          value.conflict = false;
          value.message = '';
          delete value.submission;
          value.epoch++;
          (fresh ? freshStarts : restarts).push(structuredClone(command));
        } else {
          if (
            value.conflict ||
            value.status !== 'draft' ||
            value.version !== command.version
          )
            return reject(
              command,
              `This saved ${noun} needs review before it can change.`,
            );
          if (action === 'save') {
            validateRaw(command.values);
            value.values = structuredClone(command.values);
            value.epoch++;
            writes.push(structuredClone(command));
          } else {
            assert.equal(action, 'submit');
            for (const field of ['values', 'input', 'kind', 'payload'])
              assert.equal(field in command, false);
            assert.match(command.submission, /^[0-9a-f-]{36}$/i);
            const form = value.values?.form;
            assert.ok(form);
            const completes =
              taskProgress &&
              (form.status === 'done' ||
                (form.status !== 'cancelled' &&
                  Number(form.completion_percentage) === 100));
            const percentage = taskProgress
              ? /^\d+(\.\d{1,6})?$/
              : /^(0|[1-9]\d{0,2})(\.\d{1,6})?$/;
            if (
              siteNote
                ? !form.note.trim()
                : !form.status ||
                  !percentage.test(form.completion_percentage) ||
                  Number(form.completion_percentage) > 100 ||
                  (form.status === 'blocked' &&
                    !completes &&
                    form.reason.trim().length < 3) ||
                  (taskProgress &&
                    form.status === 'cancelled' &&
                    Number(form.completion_percentage) === 100) ||
                  (completes && !access.permissions.complete)
            )
              return reject(
                command,
                `Review the ${noun} values before saving. Your inputs remain saved.`,
              );
            if (
              store.rows.some(
                (row) =>
                  row.state !== 'done' &&
                  row.input?.input?.id === id &&
                  entityFor(row.input.action) === entity,
              )
            )
              return reject(
                command,
                'Another saved update to this record needs confirmation. This draft remains saved.',
              );
            const row = {
              key: command.submission,
              kind: 'operation',
              label,
              state: uncertain.has(id) ? 'review' : 'pending',
              input: {
                action: operation,
                input: {
                  id,
                  version: command.version,
                  ...(siteNote
                    ? { note: form.note }
                    : {
                        status: form.status,
                        completion_percentage: form.completion_percentage,
                        ...(taskProgress || form.reason
                          ? { reason: form.reason }
                          : {}),
                      }),
                },
              },
            };
            value.status = row.state;
            value.submission = command.submission;
            value.epoch++;
            sources.set(row.key, value);
            store.rows.push(row);
            store.version++;
            submissions.push(structuredClone(row));
            if (uncertain.has(id)) {
              value.message = `${siteNote ? 'Site note' : taskProgress ? 'Task progress' : 'Milestone'} save was not confirmed. Review its saved copy before trying again.`;
              return reject(command, value.message);
            }
          }
        }
      }
      return { ok: true, operationDraft: reply(id, value) };
    },
  };
}
