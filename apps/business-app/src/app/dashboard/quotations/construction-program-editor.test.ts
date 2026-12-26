import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { companyConstructionStages } from '@business-os/core/company-construction-defaults';
import { encodeQuotationConstructionProgram } from '@business-os/core/quotation-construction-program';
import { PaymentScheduleEditor } from './payment-schedule-editor';

const draft = vi.hoisted(() => ({
  read: vi.fn<(value: unknown) => void>(),
  submit: vi.fn(() => null),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: draft.refresh }),
}));

vi.mock('./use-quotation-draft', () => ({
  useQuotationDraft: (value: unknown) => {
    draft.read(value);
    return {
      ready: true,
      blocked: false,
      local: false,
      message: '',
      submit: draft.submit,
    };
  },
}));

const paymentKey = 'preconstruction|0|ready-payment';
const companyStages = companyConstructionStages.parse([
  {
    id: 'preconstruction',
    name: 'Pre-construction',
    repeatsPerFloor: false,
    days: 2,
    items: [
      {
        id: 'supplier-material',
        kind: 'material',
        title: 'Approved cement bags',
        days: 0,
      },
      {
        id: 'site-work',
        kind: 'work',
        title: 'Approved site preparation',
        days: 2,
      },
      {
        id: 'site-check',
        kind: 'check',
        title: 'Approved field check',
        days: 0,
      },
      {
        id: 'company-qc',
        kind: 'qc',
        title: 'Company quality approval',
        days: 0,
      },
      {
        id: 'ready-payment',
        kind: 'payment',
        title: 'Readiness payment',
        days: 0,
      },
    ],
  },
]);

function quotation(
  editable = true,
): ComponentProps<typeof PaymentScheduleEditor> {
  return {
    industry: 'construction',
    floorNames: ['Ground floor'],
    companyDefaults: structuredClone(companyStages),
    total: '1200',
    currency: 'INR',
    editable,
    initial: {
      revision_id: '00000000-0000-4000-8000-000000000235',
      version: 7,
      terms: encodeQuotationConstructionProgram({
        stages: companyStages,
        floors: ['Ground floor'],
        startDate: '2027-01-04',
        skipSundays: false,
        paymentOverrides: { [paymentKey]: 1200 },
      }),
      valid_until: '2027-02-01',
      customer_notes: '',
      internal_notes: '',
      discount: 0,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

it('renders material and Expenses guidance in the current schedule', () => {
  const html = renderToStaticMarkup(
    createElement(PaymentScheduleEditor, quotation()),
  );

  expect(html).toContain('Plan major supplier materials');
  expect(html).toContain('Materials &amp; orders');
  expect(html).toContain('href="/dashboard/finance?tab=expenses"');
  expect(html).toContain('Finance → Expenses');
  expect(html).toContain(
    'This quotation plan does not create purchase orders or expenses.',
  );
  expect(html).toContain(
    'Synced from Company Settings · Work sequence is read only',
  );
  expect(html).toContain('<strong>Approved cement bags</strong>');
  expect(html).toContain('<strong>Approved site preparation</strong>');
  expect(html).toContain('<strong>Approved field check</strong>');
  expect(html).toContain('<strong>Company quality approval</strong>');
  expect(html).not.toContain('aria-label="Work item title"');
  expect(html).not.toContain('Save item');
});

it('keeps issued quotes readable without adding edit controls', () => {
  const html = renderToStaticMarkup(
    createElement(PaymentScheduleEditor, quotation(false)),
  );

  expect(html).toContain('href="/dashboard/finance?tab=expenses"');
  expect(html).toContain('<strong>Approved cement bags</strong>');
  expect(html).not.toContain('aria-label="Project start date"');
  expect(html).not.toContain('type="number"');
  expect(html).not.toContain('data-studio-save="payments"');
  expect(draft.read).toHaveBeenCalledWith(
    expect.objectContaining({ enabled: false, editable: false }),
  );
  expect(draft.submit).not.toHaveBeenCalled();
});

it('preserves saved dates, amounts and the existing draft payload', () => {
  const props = quotation();
  const before = structuredClone(props);
  const html = renderToStaticMarkup(
    createElement(PaymentScheduleEditor, props),
  );

  expect(html).toContain('aria-label="Project start date"');
  expect(html).toContain('value="2027-01-04"');
  expect(html).toContain('data-studio-save="payments"');
  expect(draft.read).toHaveBeenCalledOnce();
  const input = draft.read.mock.calls[0]?.[0];
  expect(input).toMatchObject({
    id: props.initial.revision_id,
    version: 7,
    section: 'payments',
    form: {
      mode: 'program',
      startDate: '2027-01-04',
      skipSundays: false,
      values: { [paymentKey]: '1200' },
    },
    conditions: {
      kind: 'payments',
      program: {
        stages: companyStages,
        floors: ['Ground floor'],
        startDate: '2027-01-04',
        skipSundays: false,
        paymentOverrides: { [paymentKey]: 1200 },
      },
      stages: [{ percent: '100.00000000' }],
    },
  });
  expect(input).not.toHaveProperty('conditions.stageRequirements');
  expect(input).not.toHaveProperty('conditions.milestoneFlow');
  expect(props).toEqual(before);
  expect(draft.submit).not.toHaveBeenCalled();
  expect(draft.refresh).not.toHaveBeenCalled();
});
