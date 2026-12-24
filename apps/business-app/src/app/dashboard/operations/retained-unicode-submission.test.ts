import { describe, expect, it } from 'vitest';
import { operationRequestCommandSchema } from './operation-request-schema';
import { requestApproval } from './operation-request.test-fixtures';
import { operationHandoverCommandSchema } from './operation-handover-schema';
import { handoverSave } from './operation-handover.test-fixtures';
import { operationPlanCommandSchema } from './operation-plan-schema';
import { planCommand } from './operation-plan.test-fixtures';

// 9,700 code points, 10,400 UTF-16 units, 11,800 UTF-8 bytes. This fits the
// independent raw and canonical-envelope budgets while proving the unit choice.
const mixed = 'a'.repeat(9000) + '😀'.repeat(700);
describe('retained operation submissions keep the canonical code-point policy', () => {
  it('accepts exact request rejection evidence above 10000 UTF-16 units', () => {
    const base = requestApproval();
    const command = {
      ...base,
      operation: 'request_reject',
      values: { reason: mixed },
    };
    expect(operationRequestCommandSchema.parse(command)).toEqual(command);
    expect(
      operationRequestCommandSchema.safeParse({
        ...command,
        values: { reason: 'a'.repeat(10001) },
      }).success,
    ).toBe(false);
  });
  it('accepts handover notes and full 3000-code-point checklist notes without changing originals', () => {
    const command = handoverSave();
    command.values.customer_notes = mixed;
    expect(operationHandoverCommandSchema.parse(command)).toEqual(command);
    command.values.customer_notes = '';
    command.values.results[0]!.note = '😀'.repeat(3000);
    expect(operationHandoverCommandSchema.parse(command)).toEqual(command);
    command.values.results[0]!.note += 'a';
    expect(operationHandoverCommandSchema.safeParse(command).success).toBe(
      false,
    );
  });
  it.each(['plan_create', 'plan_revise', 'plan_status'] as const)(
    'keeps %s semantic notes separate from UTF-16 raw and byte caps',
    (operation) => {
      const command = planCommand(operation);
      if (command.operation === 'plan_status') command.values.reason = mixed;
      else if ('notes' in command.values) command.values.notes = mixed;
      expect(operationPlanCommandSchema.parse(command)).toEqual(command);
      if (command.operation === 'plan_status')
        command.values.reason = 'a'.repeat(10001);
      else if ('notes' in command.values)
        command.values.notes = 'a'.repeat(10001);
      expect(operationPlanCommandSchema.safeParse(command).success).toBe(false);
    },
  );
});
