import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const kinds = new Set([
  'labour',
  'curing',
  'material_delivery',
  'security_round',
  'visitor',
]);
const seed = () => ({ form: { kind: 'labour', description: '', notes: '' } });

/** Synthetic states for actual shared controls/helper. Native tests separately
 * establish authorization, encrypted persistence and source/queue transactions. */
export function projectGateDraftFixture({
  entries,
  rootUrl,
  projectId,
  generation,
  store,
}) {
  let slot = { draftId: null, values: null, status: 'draft', epoch: 0 };
  const retained = new Map(),
    nextRequests = new Map(),
    proof = new Map();
  const traffic = [],
    reads = [],
    writes = [],
    commands = [];
  let serial = 0,
    failWrites = false;
  const id = () =>
    'a7000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
  const grant = () => entries[rootUrl].props.gateAccess;
  const source = (row) => {
    const entry = retained.get(row.key);
    assert.ok(
      entry && entry.submission === row.key,
      'Every protected row keeps its own original source',
    );
    assert.deepEqual(entry.values.form, row.input.values);
    assert.equal(entry.markerEpoch, row.projectGate.epoch);
    return entry;
  };
  const held = (exclude = slot.submission) =>
    store.rows.some((row) => {
      if (
        row.key === exclude ||
        row.kind !== 'site' ||
        row.state === 'done' ||
        row.input.projectId !== projectId
      )
        return false;
      if (['sending', 'review'].includes(row.state)) return true;
      if (row.input.operation !== 'gate_add') return false;
      return (
        row.state !== 'pending' || !row.projectGate || !retained.has(row.key)
      );
    });
  // Other entries' queue/receipt transitions cannot change a raw writer's token.
  const token = () =>
    JSON.stringify([
      projectId,
      slot.draftId,
      slot.epoch,
      slot.values,
      slot.submission,
      grant(),
    ]);
  const receipt = (row, result) =>
    result &&
    Object.keys(result).sort().join(',') ===
      'entryId,ok,operation,projectId,submissionId' &&
    result.ok === true &&
    result.operation === 'gate_add' &&
    result.projectId === projectId &&
    result.submissionId === row.key &&
    uuid.test(result.entryId);
  const view = () => ({
    supported: true,
    token: token(),
    projectId,
    draftId: slot.draftId,
    values: structuredClone(slot.values),
    status: slot.status,
    conflict: grant()?.submit !== true,
    canSaveDraft: grant()?.submit === true && slot.status === 'draft',
    canSubmit: grant()?.submit === true && slot.status === 'draft' && !held(),
    canWriteNext:
      grant()?.submit === true &&
      Boolean(slot.submission) &&
      ['pending', 'sending', 'review', 'done'].includes(slot.status),
    canStartAnother:
      grant()?.submit === true &&
      !held() &&
      slot.status === 'done' &&
      slot.receipt?.ok === true,
    message:
      grant()?.submit !== true
        ? 'Gate-entry permission is unavailable. Earlier text remains saved for review.'
        : held()
          ? 'An earlier project save needs confirmation. This entry remains saved.'
          : ['sending', 'review'].includes(slot.status)
            ? 'Delivery needs confirmation. Sync can check the original receipt; this entry will not be submitted again.'
            : slot.status === 'pending'
              ? 'This entry is pending confirmation. Its original text remains saved.'
              : slot.status === 'done'
                ? 'This entry was acknowledged. Start another entry explicitly when you are ready.'
                : '',
  });
  const values = (input) => {
    assert.deepEqual(Object.keys(input), ['form']);
    assert.deepEqual(Object.keys(input.form).sort(), [
      'description',
      'kind',
      'notes',
    ]);
    assert.equal(typeof input.form.kind, 'string');
    assert.ok(input.form.kind === '' || kinds.has(input.form.kind));
    for (const field of [input.form.description, input.form.notes]) {
      assert.equal(typeof field, 'string');
      assert.ok(field.length <= 16000);
      for (const character of field) {
        const point = character.codePointAt(0);
        assert.ok(
          point < 0xd800 || point > 0xdfff,
          'Raw storage cannot replace an unpaired surrogate',
        );
      }
    }
  };
  const original = (row) => ({
    key: row.key,
    input: structuredClone(row.input),
    state: row.state,
    source: structuredClone(source(row)),
    grant: structuredClone(grant()),
    version: entries[rootUrl].version,
  });
  function finish(row, result, lookup = false) {
    const acknowledged = receipt(row, result);
    if (lookup && !acknowledged) return false;
    const entry = source(row);
    row.state = entry.status = acknowledged ? 'done' : 'review';
    delete row.claim;
    if (acknowledged) {
      row.receipt = structuredClone(result);
      row.remote = result.entryId;
      entry.receipt = structuredClone(result);
    }
    store.version++;
    return acknowledged;
  }
  const copies = () =>
    [...retained.values()].map((entry) => ({
      id: entry.historyId ?? entry.submission,
      status: entry.status,
      values: structuredClone(entry.values),
      submissionId: entry.submission,
      ...(entry.status === 'done' ? { entryId: entry.receipt.entryId } : {}),
    }));
  return {
    get slot() {
      return slot;
    },
    get failWrites() {
      return failWrites;
    },
    set failWrites(value) {
      failWrites = value;
    },
    retained,
    traffic,
    reads,
    writes,
    commands,
    handle(request, pageUrl) {
      assert.equal(request.generation, generation);
      const command = request.projectGateDraft;
      traffic.push({ ...structuredClone(command), url: pageUrl });
      const reject = (message) => ({ ok: false, message });
      if (
        !entries[pageUrl] ||
        command.projectId !== projectId ||
        (command.action !== 'save' && pageUrl !== rootUrl)
      )
        return reject('Open the exact Labour gate entry form.');
      if (grant()?.complete !== true)
        return reject('Current project gate access is unavailable.');
      if (command.action === 'read') reads.push(structuredClone(command));
      else if (command.action === 'history') {
        const cursor = Number(command.cursor || 0),
          list = copies();
        return {
          ok: true,
          projectGateDraft: {
            ...view(),
            values: null,
            history: {
              items: list.slice(cursor, cursor + 4),
              next: cursor + 4 < list.length ? String(cursor + 4) : null,
            },
          },
        };
      } else {
        const next =
          command.action === 'writeNext'
            ? command.next
            : command.action === 'startAnother'
              ? command.restart
              : undefined;
        if (next && nextRequests.has(next)) {
          const saved = nextRequests.get(next);
          if (
            saved.token !== command.token ||
            saved.action !== command.action ||
            slot.draftId !== saved.draftId ||
            slot.epoch !== saved.epoch ||
            slot.status !== 'draft' ||
            !isDeepStrictEqual(slot.values, seed()) ||
            grant()?.submit !== true
          )
            return reject(
              'The next entry changed. Keep the original visible values and review the saved entry.',
            );
          return { ok: true, projectGateDraft: view() };
        }
        if (command.token !== token())
          return reject(
            'The gate entry changed. Keep the visible values for review.',
          );
        if (view().conflict) return reject('Gate entry access needs review.');
        if (
          command.action === 'startAnother' ||
          command.action === 'writeNext'
        ) {
          assert.equal(
            command.action === 'startAnother'
              ? view().canStartAnother
              : view().canWriteNext,
            true,
          );
          assert.match(next, uuid);
          assert.equal('values' in command, false);
          if (command.action === 'startAnother')
            slot.historyId = (++serial).toString(16).padStart(64, '0');
          const expected = command.token;
          slot = { draftId: id(), values: seed(), status: 'draft', epoch: 0 };
          nextRequests.set(next, {
            token: expected,
            action: command.action,
            draftId: slot.draftId,
            epoch: slot.epoch,
          });
        } else {
          if (slot.status !== 'draft')
            return reject('This gate entry is retained pending confirmation.');
          if (command.action === 'save') {
            if (failWrites)
              return reject(
                'Gate storage did not confirm this write. Keep the visible values for review.',
              );
            values(command.values);
            slot.draftId ??= id();
            slot.values = structuredClone(command.values);
            slot.epoch++;
            writes.push({
              values: structuredClone(slot.values),
              draftId: slot.draftId,
              url: pageUrl,
            });
          } else {
            assert.equal(command.action, 'submit');
            assert.equal('values' in command, false);
            if (!view().canSubmit)
              return reject(
                'An earlier project save needs confirmation. This entry remains saved.',
              );
            assert.match(command.submission, uuid);
            values(slot.values);
            assert.ok(kinds.has(slot.values.form.kind));
            const length = Array.from(
              slot.values.form.description.replace(/^ +| +$/g, ''),
            ).length;
            assert.ok(length >= 3 && length <= 1500);
            assert.ok(Array.from(slot.values.form.notes).length <= 3000);
            assert.ok(
              Buffer.byteLength(JSON.stringify(slot.values.form)) + 5 <= 16000,
            );
            for (const field of Object.values(slot.values.form))
              for (const character of field)
                assert.notEqual(character.codePointAt(0), 0);
            const markerEpoch = id();
            const row = {
              key: command.submission,
              kind: 'site',
              state: 'pending',
              label: 'Gate entry · ' + slot.values.form.kind,
              created: Date.now(),
              input: {
                operation: 'gate_add',
                projectId,
                target: {},
                values: structuredClone(slot.values.form),
              },
              projectGate: {
                format: 1,
                sourceId: 'gate_add:' + projectId,
                epoch: markerEpoch,
              },
            };
            store.rows.push(row);
            store.version++;
            slot.submission = command.submission;
            slot.status = 'pending';
            slot.markerEpoch = markerEpoch;
            retained.set(command.submission, slot);
          }
        }
      }
      return { ok: true, projectGateDraft: view() };
    },
    command(request, pageUrl) {
      assert.equal(request.generation, generation);
      assert.ok(entries[pageUrl]);
      const command = request.projectGateCommand;
      commands.push(structuredClone(command));
      const row = store.rows.find((entry) => entry.key === command.key);
      assert.ok(row?.projectGate);
      const entry = source(row);
      if (command.action === 'claim') {
        assert.equal(row.state, 'pending');
        if (grant()?.submit !== true || held(row.key))
          return { ok: true, projectGateCommand: { held: true } };
        const claim = id();
        row.claim = claim;
        row.state = entry.status = 'sending';
        row.projectGate.receiptVersion = entry.receiptVersion = 1;
        store.version++;
        return {
          ok: true,
          projectGateCommand: { row: structuredClone(row), claim },
        };
      }
      if (command.action === 'prepareReceipt') {
        assert.ok(['sending', 'review'].includes(row.state));
        assert.equal(row.projectGate.receiptVersion, 1);
        assert.equal(entry.receiptVersion, 1);
        const receiptProof = (++serial).toString(16).padStart(64, '0');
        proof.set(receiptProof, original(row));
        return {
          ok: true,
          projectGateCommand: { row: structuredClone(row), receiptProof },
        };
      }
      if (command.action === 'resolve') {
        assert.equal(row.state, 'sending');
        assert.equal(row.claim, command.claim);
        finish(row, command.result);
        return { ok: true, projectGateCommand: { resolved: true } };
      }
      assert.equal(command.action, 'reconcile');
      assert.deepEqual(proof.get(command.receiptProof), original(row));
      const acknowledged = finish(row, command.result, true);
      return {
        ok: true,
        projectGateCommand: {
          reconciled: true,
          acknowledged,
          projectId,
          sourceId: 'gate_add:' + projectId,
        },
      };
    },
  };
}

/** This ledger is independent of the synthetic local queue. Only SQL/API tests
 * establish real receipt authority; this verifies the shared wire behavior. */
export function projectGateReceiptFixture() {
  const receipts = new Map(),
    mutations = [],
    lookups = [];
  let visible = false;
  const address = (body) => body.owner + ':' + body.submissionId;
  const lookup = (body) => {
    const stored = receipts.get(address(body));
    return visible && stored && isDeepStrictEqual(stored.input, body.input)
      ? structuredClone(stored.receipt)
      : { ok: false, message: 'The original gate receipt is not available.' };
  };
  return {
    receipts,
    mutations,
    lookups,
    reveal() {
      visible = true;
    },
    probe: lookup,
    post(body) {
      assert.deepEqual(Object.keys(body).sort(), [
        'input',
        'kind',
        'owner',
        'submissionId',
      ]);
      assert.match(body.submissionId, uuid);
      assert.deepEqual(Object.keys(body.input).sort(), [
        'operation',
        'projectId',
        'target',
        'values',
      ]);
      assert.equal(body.input.operation, 'gate_add');
      assert.deepEqual(body.input.target, {});
      if (body.kind === 'project-gate-receipt') {
        lookups.push(structuredClone(body));
        return lookup(body);
      }
      assert.equal(body.kind, 'project-gate');
      const prior = receipts.get(address(body));
      if (prior)
        return isDeepStrictEqual(prior.input, body.input)
          ? structuredClone(prior.receipt)
          : { ok: false };
      const receipt = {
        ok: true,
        operation: 'gate_add',
        projectId: body.input.projectId,
        entryId:
          'a8000000-0000-4000-8000-' +
          String(mutations.length + 1).padStart(12, '0'),
        submissionId: body.submissionId,
      };
      mutations.push(structuredClone(body));
      receipts.set(address(body), {
        input: structuredClone(body.input),
        receipt,
      });
      return structuredClone(receipt);
    },
  };
}
