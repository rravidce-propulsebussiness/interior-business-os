import assert from 'node:assert/strict';
import test from 'node:test';
import {
  reviewPaymentPlan,
  reviewPaymentShares,
} from './draft-payment-plan.ts';

const stage = (name, percent) => ({ name, percent });

test('a blank or absent schedule keeps the estimate usable', () => {
  for (const input of [undefined, []])
    assert.deepEqual(reviewPaymentPlan(input, ''), { stages: [], issue: '' });
});

test('a reusable template validates exact shares without an estimate', () => {
  const input = [
    stage('  Planning ', '20.00000001'),
    stage('Handover', '79.99999999'),
  ];
  const schedule = reviewPaymentShares(input);
  assert.equal(schedule.issue, '');
  assert.deepEqual(schedule.stages, [
    { name: 'Planning', percent: '20.00000001', share: 2000000001n },
    { name: 'Handover', percent: '79.99999999', share: 7999999999n },
  ]);
  assert.ok(reviewPaymentShares(input.slice(0, 1)).issue);
});

test('stages use exact fractional shares and distribute every paisa', () => {
  const plan = [
    stage('Planning', '33.33333333'),
    stage('Foundation', '33.33333333'),
    stage('Completion', '33.33333334'),
  ];
  assert.deepEqual(reviewPaymentPlan(plan, '100.01'), {
    stages: [
      { ...plan[0], amount: '33.34' },
      { ...plan[1], amount: '33.33' },
      { ...plan[2], amount: '33.34' },
    ],
    issue: '',
  });
  assert.deepEqual(
    reviewPaymentPlan(plan, '0.01').stages.map((row) => row.amount),
    ['0.00', '0.00', '0.01'],
  );
  assert.equal(
    reviewPaymentPlan([stage('Planning', '100')], '999999999999.99').stages[0]
      .amount,
    '999999999999.99',
  );
});

test('invalid or incomplete schedules cannot produce planned amounts', () => {
  for (const plan of [
    null,
    [{ name: 'Design', percent: 100 }],
    [stage('', '100')],
    [stage('Planning', '75')],
    [stage('Planning', '99.99999999')],
    [stage('Planning', '100.00000001')],
    [stage('Planning', '1e2')],
    [stage('Planning', '100.000000000')],
    [stage('Planning', '-25'), stage('Handover', '125')],
    [stage('Plan fee', '50'), stage('plan  fee', '50')],
    [stage('Planning', '0'), stage('Handover', '100')],
    Array.from({ length: 101 }, (_, i) => stage(String(i), '1')),
  ]) {
    const result = reviewPaymentPlan(plan, '100.01');
    assert.ok(result.issue);
    assert.deepEqual(result.stages, []);
  }
  assert.ok(reviewPaymentPlan([stage('Planning', '100')], '0.00').issue);
});
