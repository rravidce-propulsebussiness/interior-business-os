'use client';
import { TaskProgressForm } from './task-progress-form';
import { OperationStockUsage } from './operation-stock-usage';
import type { OperationStockContext } from './operation-stock-types';
import { OperationSnagSiteForm } from './operation-snag-workspace';
import type { OperationSnagContext } from './operation-snag-types';
type Props =
  | {
      kind: 'task';
      id: string;
      version: number;
      status: string;
      progress: string;
    }
  | {
      kind: 'snag';
      project: string;
      snagWorkspace?: OperationSnagContext | null | undefined;
    }
  | {
      kind: 'stock';
      project: string;
      location: string;
      lot: string;
      stockWorkspace?: OperationStockContext | null | undefined;
    };
export function SiteForm(props: Props) {
  if (props.kind === 'task') return <TaskProgressForm {...props} />;
  if (props.kind === 'stock') return <OperationStockUsage {...props} />;
  return <OperationSnagSiteForm {...props} />;
}
