import { matchesReference } from './operation-source.ts';
import { siteQuantityUnits } from './site-quantities.ts';
import type {
  ScopedWorkspaceStore,
  WorkspaceData,
} from './workspace-types.ts';

type ReviewedRequest = Readonly<{
  link: { id: string; version: string };
  data: WorkspaceData;
  status: string;
}>;

const entity = 'material_issue_request_items';
const unavailable = 'A complete, authorized request item review is required.';

// Mirrors the retained operations_issue_request approval preconditions. The
// synthetic fixture is a complete local item set; an authenticated workspace
// needs a verified complete projection before this review can be enabled.
export async function materialApprovalIssues(
  store: Pick<ScopedWorkspaceStore, 'mode' | 'list'>,
  request: ReviewedRequest,
  data: WorkspaceData,
  current: () => boolean,
): Promise<Record<string, string>> {
  const requestId = request.link.id;
  const projectId = request.data.project_id;
  if (
    !current() ||
    store.mode !== 'fixture' ||
    typeof projectId !== 'string' ||
    !projectId ||
    data.id !== requestId ||
    data.version !== request.link.version
  )
    return { items: unavailable };
  if (!['submitted', 'approved', 'partially_issued'].includes(request.status))
    return { id: 'This request is not available for approval.' };

  // Search is only a local discovery hint. Exact parent and project checks
  // below are mandatory, and the bounded canonical maximum is 100 items.
  const rows = await store.list(entity, { search: requestId, limit: 101 });
  if (!current() || rows.length > 100) return { items: unavailable };
  const known = new Map<string, { requested: bigint; approved: bigint }>();
  for (const row of rows) {
    if (row.data.request_id !== requestId) continue;
    const requested = siteQuantityUnits(row.data.quantity);
    const approved =
      row.data.approved_quantity === null
        ? 0n
        : siteQuantityUnits(row.data.approved_quantity);
    if (
      !matchesReference(row, entity, row.id) ||
      row.data.project_id !== projectId ||
      known.has(row.id) ||
      requested === null ||
      requested <= 0n ||
      approved === null ||
      approved < 0n ||
      approved > requested
    )
      return { items: unavailable };
    known.set(row.id, { requested, approved });
  }
  if (!known.size) return { items: unavailable };

  const issues: Record<string, string> = {};
  const seen = new Set<string>();
  let total = 0n;
  const items = Array.isArray(data.items) ? data.items : [];
  for (const [index, item] of items.entries()) {
    const path = 'items.' + index + '.';
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues[path + 'id'] = 'Choose an item from the selected request.';
      continue;
    }
    const id = typeof item.id === 'string' ? item.id : '';
    const original = known.get(id);
    if (!original || seen.has(id)) {
      issues[path + 'id'] = 'Choose an item from the selected request.';
      continue;
    }
    seen.add(id);
    const amount = siteQuantityUnits(item.approved_quantity);
    if (amount === null || amount < 0n)
      issues[path + 'approved_quantity'] = 'Enter a nonnegative quantity.';
    else if (amount > original.requested)
      issues[path + 'approved_quantity'] =
        'Approved quantity cannot exceed the requested quantity.';
    else if (amount < original.approved)
      issues[path + 'approved_quantity'] =
        'Additional approval cannot reduce an already approved quantity.';
    else total += amount;
  }
  if (seen.size !== known.size)
    issues.items = 'Review every item from the selected request.';
  else if (!Object.keys(issues).length && total === 0n)
    issues.items = 'Approve a positive quantity or reject the request.';
  return issues;
}
