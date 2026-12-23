'use client';
import {
  cutlistWriter,
  syncEditors,
  phoneRows,
  hasPhone,
  phoneOffline,
  storeCutlist,
} from '../phone-editor';
import { openCutlistSession } from './phone-cutlist-session';
import { interiorDraftSchema } from './interior-project-schema';
import { useState, useEffect } from 'react';
import {
  InteriorCutlistWorkspace,
  type InteriorProjectChoice,
} from './interior-cutlist-workspace';
import { saveInteriorProject } from './cutlist/actions';
import type { InteriorSavedProject } from './interior-project';
import type { CutlistBuildOptions } from './interior-cutlist';
import type { InteriorTool } from './interior-workspace-home';
function ReviewCopy({
  label,
  draft,
}: {
  label: string;
  draft: InteriorSavedProject['document'];
}) {
  const count = draft.panels.length;
  const heading = `${label} · ${draft.projectName} · ${count} panel rows`;
  const rotation = draft.allowRotation ? 'allowed' : 'off';
  const board = [draft.customerName, draft.boardKey, `Rotation ${rotation}`];
  return (
    <details className="tenant-v2-panel">
      <summary>{heading}</summary>
      <p>{board.join(' · ')}</p>
      <ol>
        {draft.panels.map((row, index) => {
          const size = `${row.length} × ${row.width} × ${row.thickness} mm`;
          const finish = `${row.innerLaminate} / ${row.outerLaminate}`;
          const parts = [
            row.code,
            row.panel,
            size,
            `Qty ${row.quantity}`,
            row.material,
            finish,
          ];
          return <li key={index}>{parts.join(' · ')}</li>;
        })}
      </ol>
    </details>
  );
}

export function InteriorProjectEditor({
  project,
  choices,
  companyDefaults,
  org,
  canEdit,
  tool,
  bundled = false,
}: {
  project: InteriorSavedProject;
  choices: InteriorProjectChoice[];
  companyDefaults: CutlistBuildOptions;
  org: string;
  canEdit: boolean;
  tool: InteriorTool;
  bundled?: boolean;
}) {
  const [version, setVersion] = useState(project.version);
  const [local, setLocal] = useState<InteriorSavedProject['document'] | null>(
    null,
  );
  const [session, setSession] = useState<ReturnType<
    typeof openCutlistSession
  > | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if ((!bundled && !hasPhone()) || !canEdit) return;
    let active = true;
    const write = cutlistWriter();
    void phoneRows()
      .then((rows) => {
        if (bundled) {
          if (!hasPhone()) throw Error('Phone storage unavailable.');
          if (active)
            setSession(
              openCutlistSession(project.id, project.version, rows, write),
            );
          return;
        }
        const row = rows.find(
          (r) => r.kind === 'cutlist' && r.key === project.id,
        );
        const parsed = interiorDraftSchema.safeParse(row?.input.document);
        if (active && parsed.success) setLocal(parsed.data);
      })
      .catch(() => {
        if (active && bundled) setUnavailable(true);
      });
    return () => {
      active = false;
    };
  }, [project.id, project.version, canEdit, bundled]);
  if (bundled && canEdit && !session)
    return (
      <p role="status">
        {unavailable
          ? 'Could not verify this phone cutlist. Reopen to check saved changes.'
          : 'Checking saved cutlist…'}
      </p>
    );
  const review =
    'The project version changed. Your saved copy is retained on this phone. Review the project before continuing.';
  if (session?.stale)
    return (
      <section aria-label="Review cutlist changes">
        <p role="alert">{review}</p>
        {session.initial && (
          <ReviewCopy label="Phone copy" draft={session.initial} />
        )}
        <ReviewCopy
          label={`Synced version ${project.version}`}
          draft={project.document}
        />
      </section>
    );
  return (
    <InteriorCutlistWorkspace
      canCreate={canEdit}
      projectChoices={choices}
      companyDefaults={companyDefaults}
      key={local ? 'phone' : 'server'}
      initialDraft={session?.initial ?? local ?? project.document}
      phoneDraft={session?.save}
      initialControls={session?.initialControls}
      storageScope={
        bundled ? undefined : `${org}:${project.id}:${project.version}`
      }
      projectId={project.id}
      tool={tool}
      onSave={async (document) => {
        if (bundled) {
          if (!session) throw Error('Reopen the project.');
          const queued = await session.submit(document);
          if (!queued)
            return {
              ok: true,
              message:
                'Saved as a separate phone draft. Sync the earlier request and review both versions before submitting again.',
            };
          if (!phoneOffline()) void syncEditors();
          return { ok: true, message: 'Saved on this phone. Pending sync.' };
        }
        if (hasPhone() && (phoneOffline() || local)) {
          await storeCutlist(project.id, document, version);
          return { ok: true, message: 'Saved on this phone. Pending sync.' };
        }
        const result = await saveInteriorProject({
          id: project.id,
          version,
          document,
        });
        if (result.ok) setVersion(result.version);
        return result;
      }}
    />
  );
}
