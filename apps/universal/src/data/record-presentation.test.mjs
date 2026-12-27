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

test('customers, boq, cutlist, payments and salaries stay concise and private', () => {
  assert.deepEqual(
    registerPresentation('customers', {
      display_name: 'Asha Homes',
      phone: '9999900000',
      email: 'asha@example.com',
      customer_type: 'residential',
      notes: 'private',
    }),
    {
      title: 'Asha Homes',
      subtitle: '9999900000 · asha@example.com · residential',
      status: '',
    },
  );
  assert.deepEqual(
    registerPresentation(
      'boq',
      {
        title: 'Main Villa BOQ',
        code: 'BOQ-04',
        project_name: 'Villa',
        currency: 'INR',
      },
      'approved',
    ),
    {
      title: 'Main Villa BOQ',
      subtitle: 'BOQ-04 · Villa · INR',
      status: 'approved',
    },
  );
  assert.equal(
    registerPresentation('cutlist', {
      title: 'Kitchen Panels',
      code: 'CL-2',
      material: 'BWP Ply',
      board_thickness: '18mm',
    }).subtitle,
    'CL-2 · BWP Ply · 18mm',
  );
  assert.deepEqual(
    registerPresentation('payments', {
      receipt_number: 'RCPT-9',
      customer_name: 'Asha Homes',
      payment_method: 'UPI',
      payment_date: '2026-12-25',
      amount: 150000,
    }),
    {
      title: 'RCPT-9',
      subtitle: 'Asha Homes · UPI · 2026-12-25',
      status: '',
    },
  );
  const salary = registerPresentation('salaries', {
    name: 'Sample staff',
    employee_code: 'E-9',
    pay_period: '2026-12',
    department: 'Site',
    salary: 85000,
    net_pay: 79000,
    notes: 'private',
  });
  assert.equal(salary.subtitle, 'E-9 · 2026-12 · Site');
  assert.doesNotMatch(salary.subtitle, /85000|79000|private/);
});

test('operations, inventory, marketplace, pricing and whatsapp keep metadata safe', () => {
  assert.deepEqual(
    registerPresentation('subcontractor_work_orders', {
      work_order_number: 'WO-11',
      contractor_name: 'Deccan Carpentry',
      trade: 'Interior',
      order_date: '2026-12-20',
    }),
    {
      title: 'WO-11',
      subtitle: 'Deccan Carpentry · Interior · 2026-12-20',
      status: '',
    },
  );
  assert.equal(
    registerPresentation('project_inspections', {
      inspection_number: 'INSP-3',
      project_name: 'Tower A',
      area: 'L2 Slab',
      inspection_date: '2026-12-21',
    }).subtitle,
    'Tower A · L2 Slab · 2026-12-21',
  );
  assert.equal(
    registerPresentation('project_snags', {
      snag_number: 'SN-5',
      location: 'Kitchen',
      severity: 'high',
      due_date: '2026-12-30',
    }).subtitle,
    'Kitchen · high · 2026-12-30',
  );
  assert.equal(
    registerPresentation('handover_records', {
      handover_number: 'HO-1',
      project_name: 'Villa',
      area: 'Floor 1',
      handover_date: '2026-12-25',
    }).subtitle,
    'Villa · Floor 1 · 2026-12-25',
  );
  assert.equal(
    registerPresentation('material_issue_requests', {
      request_number: 'MIR-8',
      project_name: 'Villa',
      site_name: 'East Wing',
      required_date: '2026-12-28',
    }).subtitle,
    'Villa · East Wing · 2026-12-28',
  );
  assert.equal(
    registerPresentation('inventory_transactions', {
      name: 'Cement Issue',
      transaction_type: 'issue',
      sku: 'CEM-50',
      transaction_date: '2026-12-25',
    }).subtitle,
    'issue · CEM-50 · 2026-12-25',
  );
  assert.deepEqual(
    registerPresentation('inventory_lots', {
      lot_number: 'LOT-7',
      material_code: 'PLY-18',
      warehouse: 'Central',
    }),
    { title: 'LOT-7', subtitle: 'PLY-18 · Central', status: '' },
  );
  assert.equal(
    registerPresentation('project_tasks', {
      title: 'Pour slab',
      code: 'T-4',
      stage: 'Structure',
      target_date: '2026-12-29',
    }).subtitle,
    'T-4 · Structure · 2026-12-29',
  );
  assert.deepEqual(
    registerPresentation('orders', {
      order_number: 'ORD-2',
      supplier_name: 'Metro Hardware',
      category: 'Hinges',
      order_date: '2026-12-24',
    }),
    {
      title: 'ORD-2',
      subtitle: 'Metro Hardware · Hinges · 2026-12-24',
      status: '',
    },
  );
  assert.equal(
    registerPresentation('ratecard', {
      name: 'Brickwork',
      code: 'BW-1',
      category: 'Masonry',
      uom: 'sqft',
    }).subtitle,
    'BW-1 · Masonry · sqft',
  );
  const wa = registerPresentation('whatsapp', {
    name: 'Client chat',
    phone: '9999911111',
    channel: 'whatsapp',
    assignedName: 'Ravi',
    body: 'private message body',
    token: 'secret-token',
  });
  assert.equal(wa.subtitle, '9999911111 · whatsapp · Ravi');
  assert.doesNotMatch(wa.subtitle, /private message|secret-token/);
});
