import { salaryFields } from '../data/salary-draft';
import { financeFields, financeKind } from '../data/finance-draft';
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
const registerTitles: Readonly<Record<string, string>> = {
  finance: 'Invoices',
  salaries: 'Salaries',
  gst: 'GST',
  expenses: 'Expenses',
  payments: 'Payments',
  shared: 'Shared quotations',
  sites: 'Sites',
};

export const workspaceModules = [
  customerDirectory,
  ...moduleDefinitions
    .filter(
      (item) =>
        item.kind === 'register' &&
        !['dashboard', 'customers'].includes(item.id),
    )
    .map((item) => ({
      ...item,
      title: registerTitles[item.id] ?? item.title,
      fields:
        item.id === 'salaries'
          ? salaryFields
          : financeKind(item.id)
            ? financeFields(item.id)
            : item.fields,
    })),
];
export function workspaceModule(id: string) {
  return workspaceModules.find((item) => item.id === id) ?? null;
}
export { recordTitle } from '../data/record-presentation';
