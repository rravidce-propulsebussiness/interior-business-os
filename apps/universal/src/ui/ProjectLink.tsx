import { router, type Href } from 'expo-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  const { store, generation, switching, isCurrentScope } = useWorkspace();
  const target = useMemo(
    () => ({ store, generation, switching, quoteId, data, reverse, disabled }),
    [store, generation, switching, quoteId, data, reverse, disabled],
  );
  type Target = typeof target;
  type Attempt = { target: Target };
  const committed = useRef<Target | null>(null);
  const pending = useRef<Attempt | null>(null);
  const [feedback, setFeedback] = useState<{
    target: Target;
    busy: boolean;
    failed: boolean;
  } | null>(null);
  useLayoutEffect(() => {
    committed.current = target;
    return () => {
      if (committed.current === target) committed.current = null;
      if (pending.current?.target === target) pending.current = null;
    };
  }, [target]);

  async function open() {
    if (
      !store ||
      disabled ||
      switching ||
      committed.current !== target ||
      pending.current?.target === target ||
      !isCurrentScope(store, undefined, generation)
    )
      return;
    const attempt = { target };
    pending.current = attempt;
    setFeedback({ target, busy: true, failed: false });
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
    if (committed.current !== target || pending.current !== attempt) return;
    pending.current = null;
    const active = isCurrentScope(store, undefined, generation);
    setFeedback({ target, busy: false, failed: active && !valid });
    if (!active || !valid) return;
    const source =
      quoteId === 'working-quotation'
        ? '/quotations'
        : '/modules/quotations/' + quoteId;
    const destination = reverse
      ? source
      : '/modules/projects/project-' + quoteId;
    router.push(destination as Href);
  }

  const visible = feedback?.target === target && !switching;
  return (
    <>
      <Button
        title={reverse ? 'Open source quotation' : 'Open project draft'}
        secondary
        disabled={disabled || !store || switching}
        busy={visible && feedback.busy}
        onPress={() => void open()}
      />
      {visible && feedback.failed && (
        <Notice error>
          Could not verify the saved quotation and project link. Check the
          customer and work type. Use a new quotation for a different project.
        </Notice>
      )}
    </>
  );
}
