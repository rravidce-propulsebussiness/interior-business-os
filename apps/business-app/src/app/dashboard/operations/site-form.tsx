'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { queueOnPhone } from '../../../lib/mobile-form';
import { siteCommand } from './actions';
import { TaskProgressForm } from './task-progress-form';
import { OperationStockUsage } from './operation-stock-usage';
import type { OperationStockContext } from './operation-stock-types';
type Props =
  | {
      kind: 'task';
      id: string;
      version: number;
      status: string;
      progress: string;
    }
  | { kind: 'snag'; project: string }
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
  return <OtherSiteForm {...props} />;
}
function OtherSiteForm(props: Extract<Props, { kind: 'snag' }>) {
  const [pending, start] = useTransition(),
    [message, setMessage] = useState(''),
    router = useRouter();
  return (
    <form
      className="flex max-w-xl flex-wrap items-end gap-3 rounded-md border p-3"
      action={(form) => {
        start(async () => {
          const input = {
            kind: 'snag',
            project_id: props.project,
            title: form.get('title'),
            description: form.get('description'),
            priority: form.get('priority'),
          };
          const phone = queueOnPhone(props.kind, input);
          if (phone) {
            setMessage(await phone);
            return;
          }
          const result = await siteCommand(input);
          setMessage(result.message);
          if (result.saved) {
            router.refresh();
          }
        });
      }}
    >
      {props.kind === 'snag' && (
        <>
          <label className="w-full text-sm">
            Title
            <input
              className="block w-full rounded border p-2"
              name="title"
              maxLength={200}
              required
            />
          </label>
          <label className="w-full text-sm">
            Description
            <textarea
              className="block w-full rounded border p-2"
              name="description"
              maxLength={3000}
            />
          </label>
          <label className="text-sm">
            Priority
            <select className="block rounded border p-2" name="priority">
              {['low', 'medium', 'high', 'critical'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
        </>
      )}
      <button
        disabled={pending}
        className="rounded bg-primary px-3 py-2 text-sm text-primary-foreground"
      >
        {pending ? 'Saving…' : 'Save'}
      </button>
      <p role="status" className="text-sm">
        {message}
      </p>
    </form>
  );
}
