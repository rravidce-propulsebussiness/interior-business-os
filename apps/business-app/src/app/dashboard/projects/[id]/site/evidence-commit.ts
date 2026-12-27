// Only explicit PostgreSQL validation, authorization or constraint refusals
// prove that the statement rolled back. A lost response, connection error or
// unrecognized gateway error can follow a commit and must retain its evidence.
const rejectedStatementCodes = new Set([
  '22001',
  '22003',
  '22023',
  '22P02',
  '23502',
  '23503',
  '23505',
  '23514',
  '42501',
  'P0001',
]);

export function evidenceStatementWasRejected(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    rejectedStatementCodes.has(error.code)
  );
}
