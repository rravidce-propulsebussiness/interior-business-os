'use client';
import { useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import {
  operationStructureActionSchema,
  operationStructureEntity,
} from './operation-structure-model';
import type {
  OperationStructureAction,
  OperationStructureEntity,
} from './operation-structure-types';
const projectsSchema = z
  .array(
    z.object({ id: z.uuid(), label: z.string().min(1).max(2000) }).strict(),
  )
  .max(250)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
/** Directory membership permits navigation only. The chosen project loads its
 * independent complete structure source before exposing any writable command. */
export function OperationStructureProjectChooser({
  projects,
  action,
  entity,
  local = false,
  query = '',
  page = 1,
  hasMore = false,
}: {
  action: OperationStructureAction;
  entity: OperationStructureEntity;
  projects: { id: string; label: string }[];
  local?: boolean;
  query?: string;
  page?: number;
  hasMore?: boolean;
}) {
  const [search, setSearch] = useState(query);
  const parsed = projectsSchema.safeParse(projects);
  if (
    !parsed.success ||
    !operationStructureActionSchema.safeParse(action).success ||
    !action.startsWith('save_') ||
    operationStructureEntity(action) !== entity
  )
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
        aria-label="Search structure projects"
        value={search}
        maxLength={100}
        onChange={(event) => setSearch(event.target.value)}
      />
    </label>
  );
  return (
    <section className="bos-stack" aria-label="Choose structure project">
      <h1>Choose a project for the structure</h1>
      <p>
        Open a project to review its complete current structure sources and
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
                '/dashboard/operations/command/' + action + '?project=' + row.id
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
