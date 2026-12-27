import assert from 'node:assert/strict';
import test from 'node:test';
import {
  projectAgreementFields,
  projectAgreementFile,
} from './project-agreement.ts';

const target = { agreementProjectId: 'project-working-quotation' };
const scope = { userId: 'fixture-user', organizationId: 'fixture-company' };
const owner = { mode: 'fixture', scope };
const pdf = {
  ...owner,
  version: 1,
  id: '00000000-0000-4000-8000-000000000001',
  name: 'sample-agreement.pdf',
  mimeType: 'application/pdf',
  byteLength: 312,
};

test('accepts a PDF only for the saved project and linked quotation', async () => {
  const project = {
    id: target.agreementProjectId,
    module: 'projects',
    data: { quotationId: 'working-quotation' },
  };
  const store = {
    ...owner,
    async getDraft(module, id) {
      return module === 'projects' && id === project.id ? project : null;
    },
  };
  assert.deepEqual(
    await projectAgreementFields(store, target, 'application/pdf'),
    target,
  );
  await assert.rejects(
    projectAgreementFields(store, target, 'text/plain'),
    /Choose a PDF/,
  );
  await assert.rejects(
    projectAgreementFields(
      { ...store, getDraft: async () => ({ ...project, data: {} }) },
      target,
      'application/pdf',
    ),
    /Save the linked project/,
  );
  await assert.rejects(
    projectAgreementFields(
      { ...store, mode: 'verified' },
      target,
      'application/pdf',
    ),
    /Select a saved local project/,
  );
});

test('recovering an agreement requires the exact project, file and scope', () => {
  const row = { id: pdf.id, data: { ...target, attachment: pdf } };
  assert.equal(projectAgreementFile(row, target, owner), pdf);
  assert.equal(
    projectAgreementFile(
      row,
      { agreementProjectId: 'project-estimate-another' },
      owner,
    ),
    null,
  );
  assert.equal(
    projectAgreementFile(row, target, {
      ...owner,
      scope: { ...scope, organizationId: 'foreign' },
    }),
    null,
  );
  assert.equal(
    projectAgreementFile(
      { ...row, id: '00000000-0000-4000-8000-000000000002' },
      target,
      owner,
    ),
    null,
  );
});
