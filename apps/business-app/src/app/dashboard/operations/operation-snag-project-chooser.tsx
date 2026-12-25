'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import type { OperationSnagAction } from './operation-snag-types';

const projectsSchema = z
  .array(
    z.object({ id: z.uuid(), label: z.string().min(1).max(2000) }).strict(),
  )
  .max(500)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);

/** Project directory entries grant navigation, never snag authoring. */
export function OperationSnagProjectChooser({
  projects,
  action = 'snag_create',
  local = false,
  query = '',
  page = 1,
  hasMore = false,
}: {
  projects: { id: string; label: string }[];
  action?: OperationSnagAction;
  local?: boolean;
  query?: string;
  page?: number;
  hasMore?: boolean;
}) {
  const [search, setSearch] = useState(query),
    parsed = projectsSchema.safeParse(projects);
  if (
    !parsed.success ||
    action !== 'snag_create' ||
    query.length > 100 ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10000
  )
    return (
      <p role="status">
        The current snag project directory could not be confirmed. Reopen
        current project access.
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
          aria-label="Search snag projects"
          value={search}
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
    );
  return (
    <section className="bos-stack" aria-label="Choose snag project">
      <h1>Choose a project for the snag</h1>
      <p>Open a project to review its current snags and available actions.</p>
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
                '/dashboard/operations/command/snag_create?project=' + row.id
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
        <nav className="bos-inline-actions" aria-label="Snag project pages">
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
