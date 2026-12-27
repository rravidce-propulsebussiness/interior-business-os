import { paise as toPaise } from './finance-draft.ts';
import type { JsonValue } from './workspace-types.ts';

export const maxPaymentStages = 100;

const percentageScale = 100000000n;
const wholePlan = 100n * percentageScale;

export function paymentPlanInputs(value: JsonValue | undefined) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxPaymentStages).map((stage) => {
    const row =
      stage && typeof stage === 'object' && !Array.isArray(stage) ? stage : {};
    return {
      id: typeof row.id === 'string' ? row.id : '',
      name: typeof row.name === 'string' ? row.name : '',
      percent: typeof row.percent === 'string' ? row.percent : '',
    };
  });
}

type Stage = { name: string; percent: string; amount: string };
type PaymentShare = Pick<Stage, 'name' | 'percent'> & { share: bigint };

export function reviewPaymentShares(value: JsonValue | undefined): {
  stages: PaymentShare[];
  issue: string;
} {
  if (value === undefined) return { stages: [], issue: '' };
  if (!Array.isArray(value) || value.length > maxPaymentStages)
    return { stages: [], issue: 'Use up to 100 payment stages.' };
  if (!value.length) return { stages: [], issue: '' };
  const names = new Set<string>();
  const inputs: PaymentShare[] = [];
  let sum = 0n;
  for (const row of paymentPlanInputs(value)) {
    const name = row.name.trim();
    const normalizedName = name.toLowerCase().replace(/\s+/g, ' ');
    if (!name || name.length > 100 || /[\r\n]/.test(name))
      return { stages: [], issue: 'Enter a name for each payment stage.' };
    if (names.has(normalizedName))
      return { stages: [], issue: 'Use a different name for each stage.' };
    names.add(normalizedName);
    const percent = row.percent.trim();
    if (!/^\d{1,3}(?:\.\d{1,8})?$/.test(percent))
      return {
        stages: [],
        issue: 'Enter each share as a percentage with up to eight decimals.',
      };
    const [whole = '0', fraction = ''] = percent.split('.');
    const share =
      BigInt(whole) * percentageScale + BigInt(fraction.padEnd(8, '0'));
    if (share <= 0n || share > wholePlan)
      return {
        stages: [],
        issue: 'Each stage must be above 0% and at most 100%.',
      };
    sum += share;
    inputs.push({ name, percent, share });
  }
  if (sum !== wholePlan)
    return { stages: [], issue: 'Payment stages must add up to 100%.' };
  return { stages: inputs, issue: '' };
}

export function reviewPaymentPlan(
  value: JsonValue | undefined,
  estimate: string,
): { stages: Stage[]; issue: string } {
  const { stages: inputs, issue } = reviewPaymentShares(value);
  if (issue || inputs.length === 0) return { stages: [], issue };
  const estimatePaise = toPaise(estimate);
  if (estimatePaise === null)
    return { stages: [], issue: 'Complete the construction estimate first.' };
  if (!estimatePaise)
    return { stages: [], issue: 'Enter a positive construction estimate.' };
  const totalPaise = BigInt(estimatePaise);

  // Give remaining paise to the largest remainders in schedule order for ties.
  let unallocated = totalPaise;
  const allocation = inputs.map(({ share }, index) => {
    const weighted = totalPaise * share;
    const paise = weighted / wholePlan;
    unallocated -= paise;
    return { index, paise, remainder: weighted % wholePlan };
  });
  const ranked = [...allocation].sort((left, right) => {
    if (left.remainder === right.remainder) return left.index - right.index;
    return left.remainder > right.remainder ? -1 : 1;
  });
  for (const row of ranked.slice(0, Number(unallocated))) row.paise += 1n;

  return {
    stages: inputs.map(({ name, percent }, index) => {
      const paise = allocation[index]!.paise;
      const amount = paise / 100n + '.' + String(paise % 100n).padStart(2, '0');
      return { name, percent, amount };
    }),
    issue: '',
  };
}
