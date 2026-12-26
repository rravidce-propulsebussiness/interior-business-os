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
  const traffic = [];
  const sources = new Map();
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
    traffic,
    key,
    confirm(operation, receipt) {
      const row = store.rows.find((item) => item.key === operation);
      const source = sources.get(operation);
      assert.ok(row && source);
      assert.equal(receipt.id, row.input.id);
      assert.equal(receipt.version, row.input.version + 1);
      row.state = 'done';
      row.acknowledgedVersion = receipt.version;
      source.status = 'done';
      source.epoch++;
      store.version++;
    },
    handle(request, pageUrl) {
      const command = request.quotationDraft;
      assert.equal(request.generation, generation);
      const { action, id, section } = command;
      traffic.push({ action, id, section, url: pageUrl });
      const page = new URL(pageUrl);
      const expected = new URL(address(id));
      if (
        page.origin !== expected.origin ||
        !entries[page.origin + page.pathname]
      )
        return reject(command, 'Current workspace access is required.');
      if (action !== 'save' && page.pathname !== expected.pathname)
        return reject(command, 'Open this exact quotation before continuing.');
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
            values: null,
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
            assert.equal('values' in command, false);
            assert.equal('conditions' in command, false);
            assert.equal('input' in command, false);
            assert.equal('kind' in command, false);
            assert.match(command.submission, /^[0-9a-f-]{36}$/i);
            const form = value.values?.form;
            assert.ok(form);
            const data = entries[address(id)].props;
            const access = data.quotationActions;
            let kind;
            let input;
            if (['terms', 'payments'].includes(section)) {
              assert.ok(value.values.conditions);
              kind = 'conditions';
              input = {
                id,
                version: command.version,
                conditions: structuredClone(value.values.conditions),
              };
            } else if (section === 'custom-pricing') {
              if (access?.customBrand !== true)
                return reject(
                  command,
                  'Current quotation access does not allow this change. Your inputs remain saved.',
                );
              const chosen = Object.entries(form.chosen)
                .filter(([, selected]) => selected)
                .sort(([a], [b]) => a.localeCompare(b));
              if (
                !chosen.length ||
                chosen.some(
                  ([category, selected]) =>
                    !data.rates.some(
                      (rate) =>
                        rate.id === selected &&
                        rate.category === category &&
                        rate.status === 'active',
                    ),
                )
              )
                return reject(
                  command,
                  'A selected saved reference is unavailable. Your inputs remain saved for review.',
                );
              kind = 'custom-brand';
              input = {
                id,
                version: command.version,
                ids: chosen.map(([, selected]) => selected),
                areaSqft: form.area,
              };
            } else if (form.packageId === 'custom') {
              if (access?.interiorLine !== true)
                return reject(
                  command,
                  'Current quotation access does not allow this change. Your inputs remain saved.',
                );
              kind = 'interior-line';
              input = {
                id,
                version: command.version,
                ...structuredClone(form.entry),
              };
            } else {
              if (access?.interiorPackage !== true)
                return reject(
                  command,
                  'Current quotation access does not allow this change. Your inputs remain saved.',
                );
              if (
                !data.industryPackages.some(
                  (item) =>
                    item.id === form.packageId &&
                    item.status === 'active' &&
                    item.industryKey === data.industryKey &&
                    item.currency === data.currency,
                )
              )
                return reject(
                  command,
                  'A selected saved reference is unavailable. Your inputs remain saved for review.',
                );
              kind = 'interior-package';
              input = {
                id,
                version: command.version,
                packageId: form.packageId,
                quantity: form.packageQuantity,
              };
            }
            value.status = 'pending';
            value.epoch++;
            const row = {
              key: command.submission,
              kind,
              state: 'pending',
              label: section + ' · Saved quotation',
              input,
            };
            sources.set(row.key, value);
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
