'use client';
import { useState } from 'react';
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
  return (
    <InteriorCutlistWorkspace
      canCreate={canEdit}
      projectChoices={choices}
      companyDefaults={companyDefaults}
      initialDraft={project.document}
      storageScope={`${org}:${project.id}:${project.version}`}
      projectId={project.id}
      tool={tool}
      onSave={async (document) => {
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
