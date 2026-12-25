import {
  operationInspectionApproveFormSchema,
  operationInspectionCreateFormSchema,
  operationInspectionSaveFormSchema,
} from './operation-inspection-command';
import type {
  OperationInspectionAction,
  OperationInspectionApproveForm,
  OperationInspectionCreateForm,
  OperationInspectionForm,
  OperationInspectionRecord,
  OperationInspectionSaveForm,
} from './operation-inspection-types';

export function parseOperationInspectionForm(
  operation: OperationInspectionAction,
  value: unknown,
): OperationInspectionForm | null {
  const schema =
    operation === 'inspection_create'
      ? operationInspectionCreateFormSchema
      : operation === 'inspection_save'
        ? operationInspectionSaveFormSchema
        : operation === 'inspection_approve'
          ? operationInspectionApproveFormSchema
          : null;
  const parsed = schema?.safeParse(value);
  return parsed?.success ? parsed.data : null;
}
export function newOperationInspectionForm(
  operation: 'inspection_create',
  projectId: string,
  record?: OperationInspectionRecord | null,
  seed?: Partial<Omit<OperationInspectionCreateForm, 'project_id'>>,
): OperationInspectionCreateForm;
export function newOperationInspectionForm(
  operation: 'inspection_save',
  projectId: string,
  record: OperationInspectionRecord,
): OperationInspectionSaveForm;
export function newOperationInspectionForm(
  operation: 'inspection_approve',
  projectId: string,
  record: OperationInspectionRecord,
): OperationInspectionApproveForm;
export function newOperationInspectionForm(
  operation: OperationInspectionAction,
  projectId: string,
  record?: OperationInspectionRecord | null,
  seed?: Partial<Omit<OperationInspectionCreateForm, 'project_id'>>,
): OperationInspectionForm;
/** Explicit initial preparation only. A module refresh never calls this to reset raw input. */
export function newOperationInspectionForm(
  operation: OperationInspectionAction,
  projectId: string,
  record: OperationInspectionRecord | null = null,
  seed: Partial<Omit<OperationInspectionCreateForm, 'project_id'>> = {},
): OperationInspectionForm {
  if (record && record.project_id !== projectId)
    throw Error('The inspection belongs to a different project.');
  if (operation === 'inspection_create')
    return operationInspectionCreateFormSchema.parse({
      template_id: '',
      predecessor_id: '',
      area_id: '',
      work_package_id: '',
      inspector_id: '',
      inspection_date: '',
      notes: '',
      ...seed,
      project_id: projectId,
    });
  if (!record)
    throw Error(
      'Open the exact saved inspection before preparing its checklist.',
    );
  const form = {
    results: record.checklist.map(({ key, result, note }) => ({
      key,
      result,
      note,
    })),
    notes: record.notes,
  };
  return operation === 'inspection_save' ? form : { ...form, status: '' };
}
export function editOperationInspectionField(
  operation: OperationInspectionAction,
  original: OperationInspectionForm,
  key: string,
  value: string,
): OperationInspectionForm | null {
  const parsed = parseOperationInspectionForm(operation, original);
  if (
    !parsed ||
    key === 'project_id' ||
    key === 'results' ||
    !Object.hasOwn(parsed, key)
  )
    return null;
  return parseOperationInspectionForm(operation, { ...parsed, [key]: value });
}
export function editOperationInspectionResult(
  operation: 'inspection_save' | 'inspection_approve',
  original: OperationInspectionSaveForm | OperationInspectionApproveForm,
  index: number,
  key: 'result' | 'note',
  value: string,
): OperationInspectionSaveForm | OperationInspectionApproveForm | null {
  const parsed = parseOperationInspectionForm(operation, original);
  if (
    !parsed ||
    !('results' in parsed) ||
    !Number.isInteger(index) ||
    index < 0 ||
    index >= parsed.results.length ||
    !['result', 'note'].includes(key)
  )
    return null;
  const rows = parsed.results.map((row, at) =>
    at === index ? { ...row, [key]: value } : row,
  );
  const result = parseOperationInspectionForm(operation, {
    ...parsed,
    results: rows,
  });
  return result && 'results' in result ? result : null;
}
export function operationInspectionEffectiveNotes(
  raw: string,
  saved: string | null | undefined,
): string {
  return raw === '' ? (saved ?? '') : raw;
}
