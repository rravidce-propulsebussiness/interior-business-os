'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { operationRequestLink } from './operation-request-review';
const projectsSchema = z
  .array(
    z.object({ id: z.uuid(), label: z.string().min(1).max(2000) }).strict(),
  )
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
/** Directory membership permits navigation only. The chosen project loads its
 * independent complete request source before exposing any writable command. */
export function OperationRequestProjectChooser({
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
        aria-label="Search request projects"
        value={search}
        maxLength={200}
        onChange={(event) => setSearch(event.target.value)}
      />
    </label>
  );
  return (
    <section className="bos-stack" aria-label="Choose material request project">
      <h1>Choose a project for the material request</h1>
      <p>
        Open a project to review its complete current request sources and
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
            <Link href={operationRequestLink('request_create', row.id, null)}>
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
