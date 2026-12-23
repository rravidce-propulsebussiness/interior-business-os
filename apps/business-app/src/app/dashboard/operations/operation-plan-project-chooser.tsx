'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
const projectsSchema = z
  .array(
    z.object({ id: z.uuid(), label: z.string().min(1).max(2000) }).strict(),
  )
  .max(250)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
/** Directory membership permits navigation only. The chosen project loads its
 * independent complete execution plan source before exposing any writable command. */
export function OperationPlanProjectChooser({
  projects,
  local = false,
  query = '',
  page = 1,
  hasMore = false,
}: {
  projects: { id: string; label: string }[];
  local?: boolean;
  query?: string;
  page?: number;
  hasMore?: boolean;
}) {
  const [search, setSearch] = useState(query);
  const parsed = projectsSchema.safeParse(projects);
  if (!parsed.success)
    return (
      <p role="status">
        The complete project directory could not be confirmed. Reopen current
        project access.
      </p>
    );
  const rows = local
    ? parsed.data.filter((row) =>
        row.label.toLowerCase().includes(search.trim().toLowerCase()),
      )
    : parsed.data;
  const input = (
    <label>
      Search projects{' '}
      <input
        name="query"
        aria-label="Search execution plan projects"
        value={search}
        maxLength={200}
        onChange={(event) => setSearch(event.target.value)}
      />
    </label>
  );
  return (
    <section className="bos-stack" aria-label="Choose execution plan project">
      <h1>Choose a project for the execution plan</h1>
      <p>
        Open a project to review its complete current execution plan sources and
        available actions.
      </p>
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
            <Link
              href={
                '/dashboard/operations/command/plan_create?project=' + row.id
              }
            >
              {row.label}
            </Link>
          </li>
        ))}
      </ul>
      {!rows.length && (
        <p>No matching projects are available in this directory.</p>
      )}
      {!local && (
        <nav className="bos-inline-actions">
          {page > 1 && (
            <Link
              href={
                '?query=' + encodeURIComponent(query) + '&page=' + (page - 1)
              }
            >
              Previous projects
            </Link>
          )}
          {hasMore && (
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
