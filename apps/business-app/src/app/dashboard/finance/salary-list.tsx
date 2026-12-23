'use client';

import { Children, useState, type ReactNode } from 'react';
import type { SalarySummary } from './salary-snapshot';

type Filter = { search: string; filter: string };

export function SalaryList({
  rows,
  children,
  initial,
  remember,
}: {
  rows: Pick<SalarySummary, 'id' | 'employeeName' | 'status'>[];
  children: ReactNode;
  initial?: Filter | undefined;
  remember?: ((value: Filter) => void) | undefined;
}) {
  const [state, setState] = useState(initial ?? { search: '', filter: 'all' });
  function change(next: Filter) {
    setState(next);
    remember?.(next);
  }
  if (!rows.length) return null;
  const entries = Children.toArray(children);
  const query = state.search.trim().toLowerCase();
  const visible = rows.map(
    (row) =>
      (state.filter === 'all' || state.filter === row.status) &&
      row.employeeName.toLowerCase().includes(query),
  );
  return (
    <>
      <div className="fw-search fw-salary-filters">
        <input
          type="search"
          aria-label="Search salaries by employee"
          placeholder="Employee name"
          maxLength={160}
          value={state.search}
          onChange={(e) => change({ ...state, search: e.target.value })}
        />
        <select
          aria-label="Salary status"
          value={state.filter}
          onChange={(e) => change({ ...state, filter: e.target.value })}
        >
          <option value="all">All</option>
          <option value="paid">Paid</option>
          <option value="pending">Pending</option>
        </select>
        <button
          type="button"
          onClick={() => change({ search: '', filter: 'all' })}
        >
          Reset
        </button>
      </div>
      <p className="fw-muted" role="status">
        Showing {visible.filter(Boolean).length} of {rows.length}. Totals cover
        the full loaded month.
      </p>
      <div className="fw-order-list">
        {rows.map((row, index) => (
          <div key={row.id} hidden={!visible[index]}>
            {entries[index]}
          </div>
        ))}
      </div>
    </>
  );
}
