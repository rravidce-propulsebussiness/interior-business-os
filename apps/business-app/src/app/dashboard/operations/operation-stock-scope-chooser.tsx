'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { operationDefinitions } from '@business-os/core/operations-command';
import { OPERATION_STOCK_COMPANY_ACTIONS } from './operation-stock-types';

const projectsSchema = z
  .array(
    z
      .object({
        id: z.uuid().refine((value) => value === value.toLowerCase()),
        label: z.string().min(1).max(2000),
      })
      .strict(),
  )
  .max(500)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
const companyActions: ReadonlySet<string> = new Set(
  OPERATION_STOCK_COMPANY_ACTIONS,
);

/** Scope choices grant navigation. The chosen stock source grants authoring. */
export function OperationStockScopeChooser({
  action,
  projects,
  companyAvailable,
  local = false,
  query = '',
  page = 1,
  hasMore = false,
}: {
  action: string;
  projects: { id: string; label: string }[];
  companyAvailable: boolean;
  local?: boolean;
  query?: string;
  page?: number;
  hasMore?: boolean;
}) {
  const [search, setSearch] = useState(query),
    parsed = projectsSchema.safeParse(projects),
    definition = operationDefinitions[action];
  if (
    !parsed.success ||
    definition?.group !== 'stock' ||
    query.length > 100 ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10000
  )
    return (
      <p role="status">
        The current stock scope directory could not be confirmed. Reopen current
        inventory access.
      </p>
    );
  const rows = local
      ? parsed.data.filter((row) =>
          row.label.toLowerCase().includes(search.trim().toLowerCase()),
        )
      : parsed.data,
    input = (
      <label>
        Search projects{' '}
        <input
          name="query"
          aria-label="Search stock projects"
          value={search}
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
    ),
    base = '/dashboard/operations/command/' + action;
  return (
    <section className="bos-stack" aria-label="Choose stock scope">
      <h1>Choose a scope for {definition.label}</h1>
      <p>
        Open a project or an available company scope to review current stock and
        selected references.
      </p>
      {companyAvailable && companyActions.has(action) && (
        <p>
          <Link
            className="bos-btn bos-btn-secondary"
            href={base + '?scope=company'}
          >
            Company stock — no project
          </Link>
        </p>
      )}
      {local ? (
        <div>{input}</div>
      ) : (
        <form method="get" className="bos-inline-actions">
          {input}
          <button type="submit" className="bos-btn bos-btn-secondary">
            Search
          </button>
        </form>
      )}
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <Link href={base + '?project=' + row.id}>{row.label}</Link>
          </li>
        ))}
      </ul>
      {!rows.length && (
        <p>No matching projects are available in this directory.</p>
      )}
      {!local && (
        <nav className="bos-inline-actions" aria-label="Stock project pages">
          {page > 1 && (
            <Link
              href={
                '?query=' + encodeURIComponent(query) + '&page=' + (page - 1)
              }
            >
              Previous projects
            </Link>
          )}
          {hasMore && page < 10000 && (
            <Link
              href={
                '?query=' + encodeURIComponent(query) + '&page=' + (page + 1)
              }
            >
              More projects
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
