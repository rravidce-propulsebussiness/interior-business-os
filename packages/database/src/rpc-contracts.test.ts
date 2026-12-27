import { describe, expect, it } from 'vitest';
import { nullableRpcArguments } from '../scripts/rpc-contracts';
describe('explicit catalog RPC nullability', () => {
  const args = [
    { name: 'p_org' },
    { name: 'p_project' },
    { name: 'p_operation' },
  ];
  it('scopes nullable company identity to the annotated function and argument', () => {
    expect([
      ...nullableRpcArguments({
        name: 'operation_stock_commit',
        args,
        contract_comment: '@nullable-args: p_project',
      }),
    ]).toEqual(['p_project']);
    expect([
      ...nullableRpcArguments({ name: 'operation_inspection_commit', args }),
    ]).toEqual([]);
    expect([
      ...nullableRpcArguments({
        name: 'unrelated',
        args,
        contract_comment: 'Other documentation.',
      }),
    ]).toEqual([]);
  });
  it.each([
    '@nullable-args: missing',
    '@nullable-args: p_project,p_project',
    '@nullable-args: p_project\n@nullable-args: p_org',
    '@nullable-args:',
    '@nullable-args: p_project,',
    'Other @nullable-args: p_project',
  ])('rejects ambiguous or invalid annotations %s', (contract_comment) => {
    expect(() =>
      nullableRpcArguments({
        name: 'operation_stock_commit',
        args,
        contract_comment,
      }),
    ).toThrow();
  });
  it('does not infer company NULL from a similarly named unannotated argument', () => {
    expect([
      ...nullableRpcArguments({
        name: 'other_stock',
        args,
        contract_comment: null,
      }),
    ]).toEqual([]);
  });
});
