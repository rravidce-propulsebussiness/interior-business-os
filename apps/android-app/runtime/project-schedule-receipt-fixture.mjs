import assert from 'node:assert/strict';

/** A separate illustrative server ledger. It never reads or updates the local
 * queue. SQL/API tests, not this fixture, establish real receipt authority. */
export function projectScheduleReceiptFixture() {
  const receipts = new Map();
  const mutations = [];
  const lookups = [];
  let visible = false;
  const address = (owner, submissionId) => owner + ':' + submissionId;
  const inputKey = (input) => JSON.stringify(input);
  const missing = () => ({
    ok: false,
    message: 'No matching authoritative planning receipt is available.',
  });
  function lookup(body) {
    const saved = receipts.get(address(body.owner, body.submissionId));
    if (!visible || !saved || inputKey(body.input) !== saved.inputKey)
      return missing();
    return structuredClone(saved.receipt);
  }
  return {
    receipts,
    mutations,
    lookups,
    reveal() {
      visible = true;
    },
    probe(body) {
      return lookup(body);
    },
    post(body) {
      assert.deepEqual(Object.keys(body).sort(), [
        'input',
        'kind',
        'owner',
        'submissionId',
      ]);
      assert.match(body.submissionId, /^[\da-f-]{36}$/i);
      assert.equal(body.input.operation, 'schedule');
      if (body.kind === 'project-schedule-receipt') {
        lookups.push(structuredClone(body));
        return lookup(body);
      }
      assert.equal(
        body.kind,
        'project-schedule',
        'A receipt lookup must never use the generic site mutation discriminator',
      );
      const id = address(body.owner, body.submissionId);
      const prior = receipts.get(id);
      if (prior)
        return inputKey(body.input) === prior.inputKey
          ? structuredClone(prior.receipt)
          : missing();
      const target = body.input.target;
      const receipt = {
        ok: true,
        operation: 'schedule',
        projectId: body.input.projectId,
        stageId: target.stageId,
        kind: target.kind,
        index: target.index,
        version: target.version + 1,
      };
      mutations.push(structuredClone(body));
      receipts.set(id, {
        inputKey: inputKey(body.input),
        input: structuredClone(body.input),
        receipt,
      });
      return structuredClone(receipt);
    },
  };
}
