import { hasPhone, phoneOffline, saveWork } from './phone-editor';

const labels = {
  gate_add: 'Gate entry',
  upload: 'Site photo or file',
  survey: 'Site survey',
  schedule: 'Work dates',
  curing: 'Curing round',
  plan: 'Curing plan',
  drawing: 'Design submission',
  materials: 'Materials request',
  work: 'Work item',
  checklist: 'Stage checklist',
  checks: 'Stage inspection',
  delivery: 'Material delivery',
  order_amount: 'Order amount',
  material_permission: 'Material ordering permission',
  cash: 'Direct supplier payment',
  agreement: 'Signed agreement',
  prepare: 'Agreement preparation',
  exception: 'Offline agreement evidence',
  sync_stages: 'Create stages from agreement',
  advance: 'Advance proforma',
  remove_role: 'Deactivate site role',
  role: 'Site role',
  initialize: 'Site setup',
  design_decide: 'Design decision',
  client_approve: 'Client approval',
  execution_start: 'Start execution',
  check_update: 'Quality result',
  material_update: 'Material decision',
  link: 'Quotation link',
  waiver: 'Advance waiver',
} as const;
type SiteResult = {
  saved: false;
  ok: false;
  message: string;
  onPhone: boolean;
  uploaded?: false;
  mediaId?: string;
  id?: string;
  version?: number;
};
export function phoneSite(
  operation: string,
  projectId: string,
  form: FormData,
  target: Record<string, unknown> = {},
): Promise<SiteResult> | null {
  if (!hasPhone() || !phoneOffline()) return null;
  return (async (): Promise<SiteResult> => {
    try {
      if (!Object.hasOwn(labels, operation))
        throw Error('This action requires Sync.');
      const values: Record<string, string> = {};
      let attachment: File | undefined;
      for (const [name, value] of form) {
        if (
          name.startsWith('$ACTION_') ||
          ['m_label', 'm_value', 'm_unit'].includes(name)
        )
          continue;
        if (typeof value === 'string') values[name] = value;
        else if (value.size) {
          if (name !== 'file' || attachment)
            throw Error('Choose one attachment per entry.');
          attachment = value;
        }
      }
      const automatic =
        [
          'gate_add',
          'upload',
          'survey',
          'schedule',
          'curing',
          'plan',
          'drawing',
          'materials',
        ].includes(operation) ||
        (operation === 'work' &&
          ['start', 'pause', 'resume', 'measure'].includes(
            values.action || '',
          ));
      const title = String(
        target.title ||
          values.title ||
          values.action ||
          values.kind ||
          values.caption ||
          '',
      );
      const label = [labels[operation as keyof typeof labels], title]
        .filter(Boolean)
        .join(' · ');
      await saveWork(
        {
          kind: 'site',
          key: crypto.randomUUID(),
          state: automatic ? 'pending' : 'draft',
          label,
          input: { operation, projectId, values, target },
        },
        attachment,
      );
      return {
        saved: false,
        ok: false,
        onPhone: true,
        message: automatic
          ? 'Saved on phone. Pending sync.'
          : 'Saved on this phone for review. This preparation has not been submitted.',
      };
    } catch (e) {
      return {
        saved: false,
        ok: false,
        onPhone: false,
        message: e instanceof Error ? e.message : 'Could not save on phone.',
      };
    }
  })();
}
