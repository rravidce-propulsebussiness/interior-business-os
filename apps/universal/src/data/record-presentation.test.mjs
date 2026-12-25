import assert from 'node:assert/strict';
import test from 'node:test';
import { recordTitle, registerPresentation } from './record-presentation.ts';

test('document registers show canonical identifiers instead of untitled records', () => {
  assert.equal(
    recordTitle(
      { quotation_number: 'Q-001', title: 'Estimate' },
      'Untitled',
      'quotations',
    ),
    'Q-001',
  );
  assert.equal(
    registerPresentation('invoices', { invoice_number: 'INV-12' }).title,
    'INV-12',
  );
  assert.equal(
    registerPresentation('expenses', { bill_number: 'B-4' }).title,
    'B-4',
  );
});

test('scalar labels skip blanks and never stringify objects', () => {
  assert.equal(recordTitle({ display_name: '', name: '  Sample  ' }), 'Sample');
  assert.equal(recordTitle({ name: { secret: 'hidden' } }), 'Untitled draft');
  assert.deepEqual(
    registerPresentation('unknown', {
      name: 'Sample',
      notes: 'private',
      site_address: { token: 'hidden' },
    }),
    { title: 'Sample', subtitle: '', status: '' },
  );
});

test('project details support structured addresses and bounded progress', () => {
  const data = {
    name: 'Sample project',
    code: 'P-01',
    project_type: 'turnkey',
    site_address: {
      city: 'Hyderabad',
      region: 'Telangana',
      postal_code: '500001',
      private_key: 'hidden',
    },
    progress: 35,
  };
  assert.deepEqual(registerPresentation('projects', data, 'in_progress'), {
    title: 'Sample project',
    subtitle: 'P-01 · turnkey · Hyderabad · Telangana · 500001 · 35% complete',
    status: 'in progress',
  });
  assert.doesNotMatch(
    registerPresentation('projects', { ...data, progress: 120 }).subtitle,
    /% complete/,
  );
  assert.equal(
    registerPresentation('projects', {
      name: 'Site',
      site_address: 'Sample site',
    }).subtitle,
    'Sample site',
  );
});

test('lead and quotation summaries retain existing display names and useful fields', () => {
  assert.equal(
    registerPresentation('leads', {
      name: 'Sample',
      lead_number: 'L-1',
      location: 'Hyderabad',
      lifecycle: 'open',
    }).subtitle,
    'L-1 · Hyderabad',
  );
  assert.equal(
    registerPresentation('quotations', {
      quotationNumber: 'Q-2',
      customerName: 'Sample customer',
      projectName: 'Villa',
    }).subtitle,
    'Sample customer · Villa',
  );
});

test('employee and financial summaries do not display salary or private notes', () => {
  const employee = registerPresentation('employees', {
    name: 'Sample employee',
    code: 'E1',
    role: 'Engineer',
    salary: 50000,
    notes: 'private',
  });
  assert.equal(employee.subtitle, 'E1 · Engineer');
  const invoice = registerPresentation('invoices', {
    invoice_number: 'I-1',
    partyName: 'Sample client',
    date: '2026-12-25',
    total: 20000,
    notes: 'private',
  });
  assert.equal(invoice.subtitle, 'Sample client · 2026-12-25');
});
