import assert from 'node:assert/strict';

/** Synthetic section transport only. Kotlin tests own native scope, grant,
 * encrypted storage, and atomic commit assertions. */
export function quotationDraftFixture({ store, entries, address, generation }) {
  const drafts = new Map();
  const reads = [];
  const writes = [];
  const submissions = [];
  const restarts = [];
  const rejected = [];
  const key = (id, section) => id + ':' + section;
  const version = (id) => entries[address(id)].props.revisionVersion;
  const token = (id, section, value) => key(id, section) + ':' + value.epoch;
  const reply = (id, section, value) => ({
    supported: true,
    token: token(id, section, value),
    values: structuredClone(value.values),
    version: value.version,
    currentVersion: version(id),
    conflict: value.conflict || value.version !== version(id),
    status: value.status,
    message:
      value.message ||
      (value.version !== version(id)
        ? 'This saved section uses an earlier quotation version. Review it before continuing.'
        : value.status === 'draft'
          ? ''
          : value.status === 'done'
            ? 'This section was confirmed. Start from the current quotation to edit again.'
            : 'This saved section awaits confirmation. Its inputs remain saved.'),
  });
  const reject = (request, message) => {
    rejected.push(structuredClone(request));
    return { ok: false, message };
  };
  return {
    drafts,
    reads,
    writes,
    submissions,
    restarts,
    rejected,
    key,
    handle(request) {
      const command = request.quotationDraft;
      assert.equal(request.generation, generation);
      const { action, id, section } = command;
      assert.ok(
        ['terms', 'payments', 'custom-pricing', 'interior'].includes(section),
      );
      assert.equal(command.version, version(id));
      const slotKey = key(id, section);
      let value = drafts.get(slotKey);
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
        drafts.set(slotKey, value);
      }
      if (action === 'read') reads.push({ id, section });
      else if (action === 'history') {
        const cursor = Number(command.cursor || 0);
        const items = value.archives.slice(cursor, cursor + 4);
        return {
          ok: true,
          quotationDraft: {
            ...reply(id, section, value),
            history: {
              items: structuredClone(items),
              next:
                cursor + 4 < value.archives.length ? String(cursor + 4) : null,
            },
          },
        };
      } else {
        if (command.token !== token(id, section, value))
          return reject(
            command,
            'Saved section changed. Reopen to review both copies.',
          );
        if (action === 'start') {
          assert.equal(value.status, 'done');
          assert.ok(value.version < command.version);
          assert.match(command.restart, /^[0-9a-f-]{36}$/i);
          value.archives.push({
            id: 'saved-' + value.epoch,
            status: 'done',
            version: value.version,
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
              'This saved section needs review before it can change.',
            );
          if (action === 'save') {
            if (['terms', 'payments'].includes(section)) {
              assert.equal(command.values.conditions.kind, section);
              if (section === 'terms') {
                const conditions = { ...command.values.conditions };
                delete conditions.kind;
                assert.deepEqual(command.values.form, conditions);
              }
            } else assert.deepEqual(Object.keys(command.values), ['form']);
            value.values = structuredClone(command.values);
            value.epoch++;
            writes.push(structuredClone(command));
          } else {
            assert.equal(action, 'submit');
            assert.ok(['terms', 'payments'].includes(section));
            assert.equal('values' in command, false);
            assert.equal('conditions' in command, false);
            assert.match(command.submission, /^[0-9a-f-]{36}$/i);
            assert.ok(value.values?.conditions);
            value.status = 'pending';
            value.epoch++;
            const row = {
              key: command.submission,
              kind: 'conditions',
              state: 'pending',
              label: section + ' · Saved quotation',
              input: {
                id,
                version: command.version,
                conditions: structuredClone(value.values.conditions),
              },
            };
            store.rows.push(row);
            store.version++;
            submissions.push(structuredClone(row));
          }
        }
      }
      return { ok: true, quotationDraft: reply(id, section, value) };
    },
  };
}
