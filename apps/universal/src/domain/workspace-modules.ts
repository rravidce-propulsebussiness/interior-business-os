import { moduleDefinitions, type ModuleDefinition } from './module-catalog';

// A logical customer directory; full authorized backend feed is a separate acceptance item.
const customerDirectory: ModuleDefinition = {
  id: 'customers',
  moduleKey: 'customers',
  title: 'Customers',
  group: 'Customers',
  kind: 'register',
  legacyPath: '/dashboard/finance',
  canonicalEditor: 'customers',
  fields: [
    { key: 'display_name', label: 'Customer name', required: true },
    { key: 'legal_name', label: 'Legal name' },
    { key: 'phone', label: 'Phone' },
    { key: 'email', label: 'Email' },
    { key: 'notes', label: 'Notes', type: 'textarea' },
  ],
};
export const workspaceModules = [
  customerDirectory,
  ...moduleDefinitions.filter(
    (item) =>
      item.kind === 'register' && !['dashboard', 'customers'].includes(item.id),
  ),
];
export function workspaceModule(id: string) {
  return workspaceModules.find((item) => item.id === id) ?? null;
}
export function recordTitle(
  data: Readonly<Record<string, unknown>>,
  fallback = 'Untitled draft',
): string {
  return String(
    data.display_name ??
      data.name ??
      data.title ??
      data.code ??
      data.description ??
      fallback,
  );
}
