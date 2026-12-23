import type { SalaryRow } from './salary-service';

export const salaryMonth = () => new Date().toISOString().slice(0, 7);

export type SalarySummary = Pick<
  SalaryRow,
  | 'id'
  | 'employeeName'
  | 'gross'
  | 'deductions'
  | 'net'
  | 'status'
  | 'paymentMethod'
>;

// Only project fields displayed in the ledger. Never include notes or payment references.
export function salarySnapshot(rows: SalaryRow[], selected: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(selected))
    throw new Error('Invalid salary month');
  const seen = new Set<string>();
  return {
    selected,
    rows: rows.map((row): SalarySummary => {
      if (
        row.salaryMonth !== selected + '-01' ||
        !row.id ||
        seen.has(row.id) ||
        !['paid', 'pending'].includes(row.status) ||
        ![row.gross, row.deductions, row.net].every(
          (value) => value !== null && Number.isFinite(Number(value)),
        )
      )
        throw new Error('Invalid salary ledger');
      seen.add(row.id);
      const {
        id,
        employeeName,
        gross,
        deductions,
        net,
        status,
        paymentMethod,
      } = row;
      return {
        id,
        employeeName,
        gross,
        deductions,
        net,
        status,
        paymentMethod: status === 'paid' ? paymentMethod : null,
      };
    }),
  };
}
