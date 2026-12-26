import {
  operationDefinitions,
  type OperationField,
} from '@business-os/core/operations-command';
import { canonicalModuleMetadata } from './module-metadata.generated';

export type ModuleGroup =
  | 'Workspace'
  | 'Customers'
  | 'Sales'
  | 'Execution'
  | 'Finance'
  | 'People'
  | 'Communication'
  | 'Administration';
export type ModuleDefinition = Readonly<{
  id: string;
  moduleKey: string;
  title: string;
  group: ModuleGroup;
  legacyPath: string;
  kind: 'register' | 'record' | 'scope';
  fields: readonly OperationField[];
  canonicalEditor: string | null;
}>;

function words(value: string) {
  return value
    .replaceAll(/[-_]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function group(key: string, route: string): ModuleGroup {
  if (route.includes('/finance') || route.includes('/billing'))
    return 'Finance';
  if (route.includes('/whatsapp') || route.includes('/automations'))
    return 'Communication';
  if (route.includes('/employees') || route.includes('/team')) return 'People';
  if (route.includes('/crm') || key === 'lead-workspaces') return 'Customers';
  if (
    route.includes('/quotations') ||
    route.includes('/marketplace') ||
    route.includes('/pricing')
  )
    return 'Sales';
  if (
    route.includes('/projects') ||
    route.includes('/operations') ||
    route.includes('/execution')
  )
    return 'Execution';
  if (route.includes('/settings') || route.includes('/website'))
    return 'Administration';
  return 'Workspace';
}

const simpleEditorAliases: Readonly<Record<string, string>> = {
  leads: 'leads',
  projects: 'projects',
  boq: 'construction_boq_documents',
  cutlist: 'interior_cutlist_projects',
};

/** Every entry is an existing server feed alias, never an implied access grant. */
export const moduleDefinitions: readonly ModuleDefinition[] = Object.entries(
  canonicalModuleMetadata.moduleRoutes,
).map(([moduleKey, legacyPath]) => {
  const editor = canonicalModuleMetadata.simpleEditors.find(
    (item) => item.entity === (simpleEditorAliases[moduleKey] ?? moduleKey),
  );
  const operation = operationDefinitions[`save_${moduleKey}`];
  const kind = moduleKey.endsWith('-workspaces')
    ? 'record'
    : /-(?:projects|scopes)$/.test(moduleKey)
      ? 'scope'
      : 'register';
  const labels: Readonly<Record<string, string>> =
    canonicalModuleMetadata.navigationLabels;
  return {
    id: moduleKey,
    moduleKey,
    title:
      moduleKey === 'dashboard'
        ? 'Dashboard'
        : kind !== 'register'
          ? words(moduleKey)
          : (labels[legacyPath] ?? words(moduleKey)),
    group: group(moduleKey, legacyPath),
    legacyPath,
    kind,
    fields: operation?.fields ?? editor?.fieldDefinitions ?? [],
    canonicalEditor: editor?.entity ?? null,
  };
});

export function moduleDefinition(id: string): ModuleDefinition | null {
  return moduleDefinitions.find((module) => module.id === id) ?? null;
}

export const mobileEditorKinds = canonicalModuleMetadata.editorKinds;
