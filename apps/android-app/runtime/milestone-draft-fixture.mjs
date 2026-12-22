import assert from 'node:assert/strict';

/** Synthetic transport for shared UI checks. Native tests own authorization,
 * disk durability, source/queue atomicity and receipt validation. */
export function milestoneDraftFixture({ entries, address, generation, store }) {
  const drafts = new Map();
  const reads = [];
  const writes = [];
  const submissions = [];
  const restarts = [];
  const rejected = [];
  const traffic = [];
  const legacy = new Set();
  const unsupported = new Set();
  const uncertain = new Set();
  const sources = new Map();
  const current = (id) => entries[address(id)].props;
  const token = (id, value) => id + ':' + value.epoch;
  const reply = (id, value) => ({
    supported: true,
    token: token(id, value),
    values: structuredClone(value.values),
    version: value.version,
    currentVersion: current(id).sourceVersion,
    canStartCurrent:
      !legacy.has(id) &&
      !value.conflict &&
      current(id).permissions.submit &&
      value.status === 'done' &&
      Number.isSafeInteger(value.acknowledgedVersion) &&
      current(id).sourceVersion >= value.acknowledgedVersion &&
      value.version < current(id).sourceVersion,
    conflict:
      legacy.has(id) ||
      value.conflict ||
      value.version !== current(id).sourceVersion ||
      !current(id).permissions.submit,
    status: value.status,
    message:
      value.message ||
      (legacy.has(id)
        ? 'An earlier milestone command needs confirmation. These inputs remain saved; review the earlier phone save before submitting.'
        : value.version !== current(id).sourceVersion
          ? 'This saved update uses an earlier milestone version. Review it before continuing.'
          : !current(id).permissions.submit
            ? 'Current access does not allow this milestone update. Your inputs remain saved.'
            : value.status === 'draft'
              ? ''
              : value.status === 'done'
                ? 'This update was confirmed. Start from the current milestone to edit again.'
                : 'This saved milestone awaits confirmation. Its inputs remain saved.'),
  });
  const reject = (command, message) => {
    rejected.push(structuredClone(command));
    return { ok: false, message };
  };
  const validateRaw = (values) => {
    assert.deepEqual(Object.keys(values), ['form']);
    assert.deepEqual(Object.keys(values.form).sort(), [
      'completion_percentage',
      'reason',
      'status',
    ]);
    assert.ok(
      [
        '',
        'not_started',
        'in_progress',
        'blocked',
        'completed',
        'cancelled',
      ].includes(values.form.status),
    );
    assert.equal(typeof values.form.completion_percentage, 'string');
    assert.ok(values.form.completion_percentage.length <= 26);
    assert.equal(typeof values.form.reason, 'string');
    assert.ok(values.form.reason.length <= 10000);
  };
  return {
    drafts,
    reads,
    writes,
    submissions,
    restarts,
    rejected,
    traffic,
    legacy,
    unsupported,
    uncertain,
    confirm(operation, receipt) {
      const row = store.rows.find((item) => item.key === operation);
      const source = sources.get(operation);
      assert.ok(row && source);
      assert.equal(receipt.id, row.input.input.id);
      assert.equal(receipt.entity, 'project_milestones');
      assert.equal(receipt.version, row.input.input.version + 1);
      row.state = 'done';
      row.acknowledgedVersion = receipt.version;
      source.status = 'done';
      source.acknowledgedVersion = receipt.version;
      source.epoch++;
      store.version++;
    },
    handle(request, pageUrl) {
      assert.equal(request.generation, generation);
      const command = request.operationDraft;
      assert.equal(command.operation, 'milestone_progress');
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
        return reject(command, 'Open this exact milestone before continuing.');
      if (unsupported.has(id)) return { ok: true };
      const access = current(id);
      if (!access.permissions.view || command.version !== access.sourceVersion)
        return reject(
          command,
          'The milestone version or access changed. Reopen it before continuing.',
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
            'Saved milestone changed. Reopen to review both copies.',
          );
        if (!access.permissions.submit || legacy.has(id))
          return reject(
            command,
            'Current access does not allow this milestone update. Your inputs remain saved.',
          );
        if (action === 'start') {
          assert.equal(reply(id, value).canStartCurrent, true);
          assert.equal(value.status, 'done');
          assert.ok(value.version < command.version);
          assert.match(command.restart, /^[0-9a-f-]{36}$/i);
          validateRaw(command.values);
          value.archives.push({
            id: 'saved-' + value.epoch,
            version: value.version,
            status: 'done',
            values: structuredClone(value.values),
          });
          value.values = structuredClone(command.values);
          value.version = command.version;
          value.status = 'draft';
          value.conflict = false;
          value.message = '';
          value.epoch++;
          restarts.push(structuredClone(command));
        } else {
          if (
            value.conflict ||
            value.status !== 'draft' ||
            value.version !== command.version
          )
            return reject(
              command,
              'This saved milestone needs review before it can change.',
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
            if (
              !form.status ||
              !/^(0|[1-9]\d{0,2})(\.\d{1,6})?$/.test(
                form.completion_percentage,
              ) ||
              Number(form.completion_percentage) > 100 ||
              (form.status === 'blocked' && form.reason.trim().length < 3)
            )
              return reject(
                command,
                'Review the milestone values before saving. Your inputs remain saved.',
              );
            const row = {
              key: command.submission,
              kind: 'operation',
              label: 'Update milestone',
              state: uncertain.has(id) ? 'review' : 'pending',
              input: {
                action: 'milestone_progress',
                input: {
                  id,
                  version: command.version,
                  status: form.status,
                  completion_percentage: form.completion_percentage,
                  ...(form.reason ? { reason: form.reason } : {}),
                },
              },
            };
            value.status = row.state;
            value.epoch++;
            sources.set(row.key, value);
            store.rows.push(row);
            store.version++;
            submissions.push(structuredClone(row));
            if (uncertain.has(id)) {
              value.message =
                'Milestone save was not confirmed. Review its saved copy before trying again.';
              return reject(command, value.message);
            }
          }
        }
      }
      return { ok: true, operationDraft: reply(id, value) };
    },
  };
}
