'use client';
import {
  phoneRows,
  hasPhone,
  phoneOffline,
  storeCutlist,
} from '../phone-editor';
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
export function InteriorProjectEditor({
  project,
  choices,
  companyDefaults,
  org,
  canEdit,
  tool,
}: {
  project: InteriorSavedProject;
  choices: InteriorProjectChoice[];
  companyDefaults: CutlistBuildOptions;
  org: string;
  canEdit: boolean;
  tool: InteriorTool;
}) {
  const [version, setVersion] = useState(project.version);
  const [local, setLocal] = useState<InteriorSavedProject['document'] | null>(
    null,
  );
  useEffect(() => {
    if (!hasPhone() || !canEdit) return;
    let active = true;
    void phoneRows()
      .then((rows) => {
        const row = rows.find(
          (r) => r.kind === 'cutlist' && r.key === project.id,
        );
        const parsed = interiorDraftSchema.safeParse(row?.input.document);
        if (active && parsed.success) setLocal(parsed.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.id, canEdit]);
  return (
    <InteriorCutlistWorkspace
      canCreate={canEdit}
      projectChoices={choices}
      companyDefaults={companyDefaults}
      key={local ? 'phone' : 'server'}
      initialDraft={local ?? project.document}
      storageScope={`${org}:${project.id}:${project.version}`}
      projectId={project.id}
      tool={tool}
      onSave={async (document) => {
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
