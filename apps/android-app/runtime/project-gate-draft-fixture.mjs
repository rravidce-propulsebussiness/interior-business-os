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
  const slot = { values: null, status: 'draft', epoch: 0, archives: [] };
  const traffic = [],
    reads = [],
    writes = [],
    commands = [];
  let serial = 0;
  const id = () =>
    'a7000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
  const grant = () => entries[rootUrl].props.gateAccess;
  const held = () =>
    store.rows.some(
      (row) =>
        row.key !== slot.submission &&
        row.kind === 'site' &&
        row.state !== 'done' &&
        row.input.projectId === projectId &&
        (row.input.operation === 'gate_add' ||
          ['sending', 'review'].includes(row.state)),
    );
  const token = () =>
    JSON.stringify([
      projectId,
      slot.epoch,
      slot.status,
      slot.values,
      slot.submission,
      slot.receipt,
      grant(),
      held(),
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
    values: structuredClone(slot.values),
    status: slot.status,
    conflict: grant()?.submit !== true || held(),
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
    assert.equal(typeof input.form.description, 'string');
    assert.ok(input.form.description.length <= 16000);
    assert.equal(typeof input.form.notes, 'string');
    assert.ok(input.form.notes.length <= 16000);
    for (const field of [input.form.description, input.form.notes])
      for (const character of field) {
        const point = character.codePointAt(0);
        assert.ok(
          point < 0xd800 || point > 0xdfff,
          'Raw storage cannot replace an unpaired surrogate',
        );
      }
  };
  const proof = new Map();
  const original = (row) => ({
    key: row.key,
    input: structuredClone(row.input),
    state: row.state,
    epoch: slot.epoch,
    grant: structuredClone(grant()),
    version: entries[rootUrl].version,
  });
  function finish(row, result, lookup = false) {
    const acknowledged = receipt(row, result);
    if (lookup && !acknowledged) return false;
    row.state = slot.status = acknowledged ? 'done' : 'review';
    delete row.claim;
    if (acknowledged) {
      row.receipt = structuredClone(result);
      row.remote = result.entryId;
      slot.receipt = structuredClone(result);
    }
    store.version++;
    return acknowledged;
  }
  return {
    slot,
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
        const cursor = Number(command.cursor || 0);
        return {
          ok: true,
          projectGateDraft: {
            ...view(),
            values: null,
            history: {
              items: structuredClone(slot.archives.slice(cursor, cursor + 4)),
              next:
                cursor + 4 < slot.archives.length ? String(cursor + 4) : null,
            },
          },
        };
      } else {
        if (command.token !== token())
          return reject(
            'The gate entry changed. Keep the visible values for review.',
          );
        if (view().conflict)
          return reject(
            'Gate entry access or an earlier project save needs review.',
          );
        if (command.action === 'startAnother') {
          assert.equal(view().canStartAnother, true);
          assert.match(command.restart, uuid);
          assert.equal(
            'values' in command,
            false,
            'Restart uses the fixed native seed only',
          );
          slot.archives.unshift({
            id: (++serial).toString(16).padStart(64, '0'),
            status: 'done',
            values: structuredClone(slot.values),
            entryId: slot.receipt.entryId,
            submissionId: slot.receipt.submissionId,
          });
          slot.values = seed();
          slot.status = 'draft';
          slot.epoch++;
          delete slot.submission;
          delete slot.receipt;
          delete slot.receiptVersion;
        } else {
          if (slot.status !== 'draft')
            return reject('This gate entry is retained pending confirmation.');
          if (command.action === 'save') {
            values(command.values);
            slot.values = structuredClone(command.values);
            slot.epoch++;
            writes.push({ values: structuredClone(slot.values), url: pageUrl });
          } else {
            assert.equal(command.action, 'submit');
            assert.equal('values' in command, false);
            assert.match(command.submission, uuid);
            values(slot.values);
            assert.ok(kinds.has(slot.values.form.kind));
            assert.ok(
              Array.from(slot.values.form.description.replace(/^ +| +$/g, ''))
                .length >= 3,
            );
            assert.ok(
              Array.from(slot.values.form.description.replace(/^ +| +$/g, ''))
                .length <= 1500,
            );
            assert.ok(Array.from(slot.values.form.notes).length <= 3000);
            assert.ok(
              Buffer.byteLength(JSON.stringify(slot.values.form)) + 5 <= 16000,
            );
            for (const field of Object.values(slot.values.form))
              for (const character of field) {
                const point = character.codePointAt(0);
                assert.ok(point !== 0 && (point < 0xd800 || point > 0xdfff));
              }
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
                epoch: id(),
              },
            };
            store.rows.push(row);
            store.version++;
            slot.submission = command.submission;
            slot.status = 'pending';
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
      assert.ok(row?.projectGate && slot.submission === row.key);
      assert.deepEqual(row.input.values, slot.values.form);
      if (command.action === 'claim') {
        assert.equal(row.state, 'pending');
        if (view().conflict) {
          row.state = slot.status = 'review';
          store.version++;
          return { ok: true, projectGateCommand: { held: true } };
        }
        const claim = id();
        row.claim = claim;
        row.state = slot.status = 'sending';
        row.projectGate.receiptVersion = slot.receiptVersion = 1;
        store.version++;
        return {
          ok: true,
          projectGateCommand: { row: structuredClone(row), claim },
        };
      }
      if (command.action === 'prepareReceipt') {
        assert.ok(['sending', 'review'].includes(row.state));
        assert.equal(row.projectGate.receiptVersion, 1);
        assert.equal(slot.receiptVersion, 1);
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
