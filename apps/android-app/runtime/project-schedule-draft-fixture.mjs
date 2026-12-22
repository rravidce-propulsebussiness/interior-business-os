import assert from 'node:assert/strict';

/** Synthetic bridge states for the real shared UI. Native tests independently
 * prove grants, encrypted durability, source/queue CAS and receipt admission. */
export function projectScheduleDraftFixture({
  entries,
  rootUrl,
  generation,
  store,
}) {
  const drafts = new Map();
  const reads = [],
    writes = [],
    submissions = [],
    restarts = [],
    traffic = [];
  const failed = new Set();
  const legacy = new Set();
  const unsupported = new Set();
  const key = (target) => `${target.stageId}:${target.kind}:${target.index}`;
  const current = (id) =>
    entries[rootUrl].props.scheduleSources?.find((row) => row.id === id);
  const access = () => entries[rootUrl].props.scheduleAccess;
  const evidence = (id, slot) => {
    let pending = legacy.has(id);
    let acknowledgedVersion = slot.acknowledgedVersion ?? 0;
    for (const row of store.rows) {
      if (
        row.key === slot.submission ||
        row.kind !== 'site' ||
        row.input.projectId !== entries[rootUrl].props.id
      )
        continue;
      if (['sending', 'review'].includes(row.state)) pending = true;
      if (row.input.operation !== 'schedule' || key(row.input.target) !== id)
        continue;
      if (row.state !== 'done') pending = true;
      else
        acknowledgedVersion = Math.max(
          acknowledgedVersion,
          row.acknowledgedVersion ?? 0,
        );
    }
    return { pending, acknowledgedVersion };
  };
  const targetFor = (row) => ({
    projectId: entries[rootUrl].props.id,
    stageId: row.stageId,
    kind: row.kind,
    index: row.index,
    title: row.title,
    version: row.version,
  });
  const token = (id, slot) =>
    JSON.stringify([id, slot.epoch, current(id), access(), evidence(id, slot)]);
  const sameTitle = (id, slot) => slot.target.title === current(id).title;
  const seed = (id) => {
    const row = current(id);
    return row.version > 0
      ? {
          form: {
            planned_start: row.plannedStart,
            planned_finish: row.plannedFinish,
            note: row.note,
          },
        }
      : null;
  };
  const reply = (id, slot) => ({
    supported: true,
    token: token(id, slot),
    target: structuredClone(slot.target),
    currentTarget: targetFor(current(id)),
    values: structuredClone(slot.values),
    currentValues: seed(id),
    version: slot.target.version,
    currentVersion: current(id).version,
    conflict:
      legacy.has(id) ||
      evidence(id, slot).pending ||
      evidence(id, slot).acknowledgedVersion > current(id).version ||
      slot.conflict ||
      !sameTitle(id, slot) ||
      slot.target.version !== current(id).version ||
      !access().submit,
    status: slot.status,
    canStartCurrent:
      !legacy.has(id) &&
      !evidence(id, slot).pending &&
      evidence(id, slot).acknowledgedVersion <= current(id).version &&
      !slot.conflict &&
      sameTitle(id, slot) &&
      access().submit &&
      slot.status === 'done' &&
      slot.target.version < current(id).version &&
      slot.acknowledgedVersion <= current(id).version,
    canStartFresh:
      !legacy.has(id) &&
      !evidence(id, slot).pending &&
      evidence(id, slot).acknowledgedVersion <= current(id).version &&
      !slot.conflict &&
      sameTitle(id, slot) &&
      access().submit &&
      slot.status === 'draft' &&
      slot.values !== null &&
      !Object.hasOwn(slot, 'submission') &&
      slot.target.version < current(id).version,
    message:
      slot.message ||
      (evidence(id, slot).pending
        ? 'An earlier project save needs confirmation. These dates and note remain saved for review.'
        : !sameTitle(id, slot)
          ? 'The item name changed. Keep the original dates and note for review.'
          : slot.target.version !== current(id).version
            ? 'These saved dates belong to an earlier item version.'
            : !access().submit
              ? 'Current access does not allow changes to planned dates.'
              : slot.status === 'draft'
                ? ''
                : slot.status === 'done'
                  ? 'This planning update was confirmed. Review the current saved dates before editing again.'
                  : 'These saved dates await confirmation. Their inputs remain retained.'),
  });
  const raw = (values) => {
    assert.deepEqual(Object.keys(values), ['form']);
    assert.deepEqual(Object.keys(values.form).sort(), [
      'note',
      'planned_finish',
      'planned_start',
    ]);
    for (const field of ['planned_start', 'planned_finish'])
      assert.match(values.form[field], /^(?:|\d{4}-\d{2}-\d{2})$/);
    assert.equal(typeof values.form.note, 'string');
    assert.ok(values.form.note.length <= 500);
  };
  return {
    drafts,
    reads,
    writes,
    submissions,
    restarts,
    traffic,
    failed,
    legacy,
    unsupported,
    key,
    confirm(operation, receipt) {
      const row = store.rows.find((item) => item.key === operation);
      assert.ok(row);
      const target = row.input.target;
      assert.deepEqual(receipt, {
        ok: true,
        operation: 'schedule',
        projectId: row.input.projectId,
        stageId: target.stageId,
        kind: target.kind,
        index: target.index,
        version: target.version + 1,
      });
      const slot = drafts.get(key(target));
      row.state = 'done';
      row.acknowledgedVersion = receipt.version;
      slot.status = 'done';
      slot.acknowledgedVersion = receipt.version;
      slot.epoch++;
      store.version++;
    },
    unconfirmed(operation) {
      const row = store.rows.find((item) => item.key === operation);
      assert.ok(row);
      const slot = drafts.get(key(row.input.target));
      row.state = 'review';
      slot.status = 'review';
      slot.epoch++;
      slot.message =
        'The planning receipt was not confirmed. Review this saved copy before another submission.';
      store.version++;
    },
    handle(request, pageUrl) {
      assert.equal(request.generation, generation);
      const command = request.projectScheduleDraft;
      const { action, target } = command;
      const id = key(target);
      traffic.push({ action, id, url: pageUrl });
      const reject = (message) => ({ ok: false, message });
      if (
        !entries[pageUrl] ||
        new URL(pageUrl).origin !== new URL(rootUrl).origin
      )
        return reject('Current workspace access is required.');
      if (action !== 'save' && entries[pageUrl].props.id !== target.projectId)
        return reject(
          'Open this exact project before reviewing its planning copies.',
        );
      if (unsupported.has(id)) return { ok: true };
      const source = current(id);
      if (
        !source ||
        !access()?.complete ||
        target.version !== source.version ||
        target.title !== source.title
      )
        return reject(
          'The current item identity or planning version changed. Keep these inputs for review.',
        );
      let slot = drafts.get(id);
      if (!slot) {
        slot = {
          target: structuredClone(target),
          values: null,
          status: 'draft',
          epoch: 0,
          conflict: false,
          archives: [],
        };
        drafts.set(id, slot);
      }
      if (action === 'read') {
        // No stored raw copy exists until SAVE. A later explicit READ of this
        // absent slot uses the newly requested authorized source.
        if (
          slot.values === null &&
          slot.status === 'draft' &&
          !Object.hasOwn(slot, 'submission')
        )
          slot.target = structuredClone(target);
        reads.push({ id, target: structuredClone(target) });
      } else if (action === 'history') {
        const cursor = Number(command.cursor || 0);
        return {
          ok: true,
          projectScheduleDraft: {
            ...reply(id, slot),
            values: null,
            history: {
              items: structuredClone(slot.archives.slice(cursor, cursor + 4)),
              next:
                cursor + 4 < slot.archives.length ? String(cursor + 4) : null,
            },
          },
        };
      } else {
        if (command.token !== token(id, slot))
          return reject('Saved dates changed. Reopen to review both copies.');
        if (!access().submit || legacy.has(id) || failed.has(id))
          return reject(
            'Planning storage did not confirm this write. Keep the visible values for review.',
          );
        if (action === 'start' || action === 'startFresh') {
          const fresh = action === 'startFresh';
          assert.equal(
            fresh
              ? reply(id, slot).canStartFresh
              : reply(id, slot).canStartCurrent,
            true,
          );
          assert.match(command.restart, /^[\da-f-]{36}$/i);
          raw(command.values);
          assert.deepEqual(command.values, seed(id));
          slot.archives.unshift({
            id: 'archive-' + command.restart,
            version: slot.target.version,
            status: fresh ? 'draft' : 'done',
            values: structuredClone(slot.values),
            target: structuredClone(slot.target),
          });
          restarts.push(structuredClone(command));
          slot.target = structuredClone(target);
          slot.values = structuredClone(command.values);
          slot.status = 'draft';
          slot.message = '';
          slot.conflict = false;
          delete slot.submission;
          delete slot.acknowledgedVersion;
          slot.epoch++;
        } else {
          if (slot.status !== 'draft' || reply(id, slot).conflict)
            return reject(
              'These inputs are retained pending review or confirmation.',
            );
          if (action === 'save') {
            raw(command.values);
            writes.push(structuredClone(command));
            slot.values = structuredClone(command.values);
            slot.epoch++;
          } else {
            assert.equal(action, 'submit');
            assert.equal(
              'values' in command,
              false,
              'Submission derives only from the pinned saved form',
            );
            assert.match(command.submission, /^[\da-f-]{36}$/i);
            const fields = slot.values.form;
            assert.ok(
              fields.planned_start &&
                fields.planned_finish >= fields.planned_start,
            );
            const row = {
              key: command.submission,
              kind: 'site',
              label: 'Planned dates · ' + target.title,
              input: {
                operation: 'schedule',
                projectId: target.projectId,
                target: {
                  stageId: target.stageId,
                  kind: target.kind,
                  index: target.index,
                  title: target.title,
                  version: target.version,
                },
                values: structuredClone(fields),
              },
              projectSchedule: { format: 1, sourceId: id, epoch: slot.epoch },
              state: 'pending',
              created: Date.now(),
            };
            store.rows.push(row);
            store.version++;
            submissions.push(structuredClone(command));
            slot.submission = command.submission;
            slot.status = 'pending';
            slot.epoch++;
          }
        }
      }
      return { ok: true, projectScheduleDraft: reply(id, slot) };
    },
  };
}
