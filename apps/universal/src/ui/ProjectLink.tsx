import { router, type Href } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { checkProjectLink } from '../data/project-source';
import { useWorkspace } from '../data/WorkspaceProvider';
import type { WorkspaceData } from '../data/workspace-types';
import { Button, Notice } from './components';

export function ProjectLink({
  quoteId,
  data,
  reverse = false,
  disabled,
}: {
  quoteId: string;
  data: WorkspaceData;
  reverse?: boolean;
  disabled: boolean;
}) {
  const { store, isCurrentScope } = useWorkspace();
  const [pending, setPending] = useState<WorkspaceData | null>(null);
  const [failed, setFailed] = useState<WorkspaceData | null>(null);
  const attempt = useRef(0);
  useLayoutEffect(() => {
    return () => {
      attempt.current++;
    };
  }, [store, data, quoteId, reverse]);

  async function open() {
    if (!store || disabled || pending === data || !isCurrentScope(store))
      return;
    const token = ++attempt.current;
    setPending(data);
    setFailed(null);
    let valid = false;
    try {
      valid = await checkProjectLink(
        store,
        quoteId,
        data.customerId,
        reverse ? data.project_type : data.mode,
        reverse,
      );
    } catch {
      valid = false;
    }
    if (attempt.current !== token) return;
    setPending(null);
    if (!isCurrentScope(store)) return;
    if (!valid) {
      setFailed(data);
      return;
    }
    const source =
      quoteId === 'working-quotation'
        ? '/quotations'
        : '/modules/quotations/' + quoteId;
    const target = reverse ? source : '/modules/projects/project-' + quoteId;
    router.push(target as Href);
  }

  return (
    <>
      <Button
        title={reverse ? 'Open source quotation' : 'Open project draft'}
        secondary
        disabled={disabled || !store}
        busy={pending === data}
        onPress={() => void open()}
      />
      {failed === data && (
        <Notice error>
          Could not verify the saved quotation and project link. Check the
          customer and work type. Use a new quotation for a different project.
        </Notice>
      )}
    </>
  );
}
