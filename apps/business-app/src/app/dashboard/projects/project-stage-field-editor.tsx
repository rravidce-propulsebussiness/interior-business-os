'use client';

import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useProjectStageFieldIndex } from './project-stage-field-context';
import { requestProjectStageFieldReview } from './project-stage-field-review';
import {
  canEditProjectStageField,
  canSubmitProjectStageField,
  sameProjectStageFieldForm,
  sameProjectStageFieldTarget,
  selectProjectStageField,
} from './project-stage-field-model';
import {
  newProjectStageFieldForm,
  openProjectStageFieldSession,
  readProjectStageFieldHistory,
  type ProjectStageFieldHistory,
  type ProjectStageFieldSession,
} from './project-stage-field-session';
import type {
  ProjectStageFieldForm,
  ProjectStageFieldKind,
} from './project-stage-field-types';
import { projectStageFieldFormSchema } from './project-stage-field-schema';

import {
  ProjectStageFieldPanel,
  type ProjectStageFieldPanelState,
  type ProjectStageFieldControls,
} from './project-stage-field-panel';
export {
  ProjectStageFieldPanel,
  type ProjectStageFieldControls,
} from './project-stage-field-panel';
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'The saved field work needs review. Its original text and evidence remain retained.';

type Binding = {
  session: ProjectStageFieldSession;
  scope: string | null;
  photoScope: string | null;
  current: ProjectStageFieldForm;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: ProjectStageFieldHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (): ProjectStageFieldPanelState => ({
  view: null,
  form: newProjectStageFieldForm(),
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});

export function ProjectStageFieldEditor({
  projectId,
  stageId,
  kind,
  index,
  engineers = [],
  prompts = [],
}: {
  projectId: string;
  stageId: string;
  engineers?: readonly { id: string; label: string }[];
  prompts?: readonly { label: string; unit: string }[];
  kind: ProjectStageFieldKind;
  index: number;
}) {
  const inventory = useProjectStageFieldIndex();
  const latest = useRef(inventory);
  const live = useRef(false);
  const opening = useRef(false);
  const binding = useRef<Binding | null>(null);
  const [state, setState] = useState<ProjectStageFieldPanelState>(empty);
  const [preview, setPreview] = useState<string | null>(null);
  useLayoutEffect(() => {
    latest.current = inventory;
  }, [inventory]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const selection = selectProjectStageField(
    inventory,
    projectId,
    stageId,
    kind,
    index,
  );
  const [scope, setScope] = useState<string | null>(null);
  const [photoScope, setPhotoScope] = useState<string | null>(null);
  const selected = () =>
    selectProjectStageField(latest.current, projectId, stageId, kind, index);
  const publish = (entry: Binding) => {
    if (!live.current || binding.current !== entry) return;
    setState({
      view: entry.session.view,
      form: structuredClone(entry.current),
      busy: entry.busy,
      pendingWrites: entry.pendingWrites,
      failed: entry.failed,
      changed: false,
      message: entry.message,
      copies: entry.copies,
      historyLoaded: entry.historyLoaded,
      next: entry.next,
    });
  };
  const owned = () => {
    const entry = binding.current;
    const current = selected();
    if (
      !entry ||
      !current ||
      entry.failed ||
      entry.scope !== current.scope ||
      entry.photoScope !== current.photoScope
    )
      throw Error(
        'Review the saved field work against the current field check, permission and photographs.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!latest.current || latest.current.projectId !== projectId)
      throw Error('Reopen this exact project to review saved field commands.');
    const current = selected();
    const session = await openProjectStageFieldSession(
      projectId,
      stageId,
      kind,
      index,
    );
    if (!live.current) return;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      photoScope: current?.photoScope ?? null,
      current: session.view.values ?? session.view.currentValues,
      busy: false,
      pendingWrites: 0,
      failed: false,
      message:
        session.view.message ||
        'Review the retained field work. Choosing an action or saving text does not submit work.',
      serial: Promise.resolve(),
      copies: [],
      historyLoaded: false,
      next: null,
    };
    binding.current = entry;
    setScope(entry.scope);
    setPhotoScope(entry.photoScope);
    publish(entry);
  };
  const run = async (task: () => Promise<void>) => {
    const entry = binding.current;
    if (opening.current || entry?.busy || (entry?.pendingWrites ?? 0) > 0)
      return;
    opening.current = true;
    if (entry) {
      entry.busy = true;
      entry.message = '';
      publish(entry);
    } else setState((prior) => ({ ...prior, busy: true, message: '' }));
    try {
      await task();
    } catch (error) {
      if (entry && binding.current === entry) {
        entry.failed = true;
        entry.message = explain(error);
        publish(entry);
      } else if (live.current)
        setState((prior) => ({
          ...prior,
          failed: true,
          message: explain(error),
        }));
    } finally {
      opening.current = false;
      if (entry && binding.current === entry) {
        entry.busy = false;
        publish(entry);
      } else if (live.current) setState((prior) => ({ ...prior, busy: false }));
    }
  };
  const controls: ProjectStageFieldControls = {
    change: (patch) => {
      let entry: Binding;
      try {
        const ownedState = owned();
        entry = ownedState.entry;
        if (
          entry.busy ||
          opening.current ||
          !canEditProjectStageField(entry.session.view, ownedState.current)
        )
          return;
        const form = projectStageFieldFormSchema.parse({
          ...entry.current,
          ...patch,
        });
        entry.current = form;
        entry.pendingWrites++;
        entry.message = '';
        publish(entry);
        const original = entry;
        const write = original.serial
          .then(async () => {
            const current = selected();
            if (
              original.failed ||
              !current ||
              original.scope !== current.scope ||
              original.photoScope !== current.photoScope
            )
              throw Error(
                'The field source or evidence changed while text was saving. Keep the visible text and review its retained copy.',
              );
            // Compare only at the head of the serialized queue. An earlier A
            // acknowledgment cannot skip A when a later B is still in flight.
            if (!sameProjectStageFieldForm(original.session.view.values, form))
              await original.session.save(form);
            original.message =
              'Field text saved on this phone. Queue the completed command explicitly.';
          })
          .catch((error: unknown) => {
            original.failed = true;
            original.message = explain(error);
          })
          .finally(() => {
            original.pendingWrites--;
            publish(original);
          });
        original.serial = write;
      } catch (error) {
        if (live.current)
          setState((prior) => ({
            ...prior,
            failed: true,
            message: explain(error),
          }));
      }
    },
    submit: () =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !canSubmitProjectStageField(
            entry.session.view,
            current,
            entry.current,
          )
        )
          throw Error(
            'Save the explicit field action and its required work details and evidence before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'field command queued for Sync. The project is unchanged until its original server receipt is confirmed.';
        publish(entry);
      }),
    review: () =>
      run(async () => {
        const entry = binding.current;
        const current = selected();
        const target =
          current?.target ??
          entry?.session.view.currentTarget ??
          entry?.session.view.target;
        if (!latest.current || !target) {
          await load();
          return;
        }
        const unchanged = await requestProjectStageFieldReview(
          projectId,
          latest.current.organizationId,
          target,
        );
        if (!live.current) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'The field source or photographs changed. Review the retained field work against the current project.';
            publish(entry);
          }
          return;
        }
        await load();
      }),
    start: (fresh) =>
      run(async () => {
        const { entry, current } = owned();
        if (
          !current.submit ||
          !entry.session.view.currentTarget ||
          !sameProjectStageFieldTarget(
            current.target,
            entry.session.view.currentTarget,
          )
        )
          throw Error(
            'Review the current field check before starting another command.',
          );
        await (fresh
          ? entry.session.startFresh()
          : entry.session.startCurrent());
        entry.current =
          entry.session.view.values ?? entry.session.view.currentValues;
        entry.copies = [];
        entry.historyLoaded = false;
        entry.next = null;
        entry.message =
          'The earlier field command is archived. Current source defaults are restored with no action or photo selected; nothing has been queued.';
        publish(entry);
      }),
    importPhoto: (file) =>
      run(async () => {
        const { entry, current } = owned();
        if (!current.upload || !entry.session.view.canUpload)
          throw Error('Current field-photo upload access is required.');
        try {
          await entry.session.importPhoto(file, entry.current);
        } finally {
          entry.current = entry.session.view.values ?? entry.current;
          publish(entry);
        }
        entry.message =
          'The complete original field photograph is retained on this phone. Queue the command explicitly when ready.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        const entry = binding.current;
        const page = entry
          ? await entry.session.history(cursor)
          : await readProjectStageFieldHistory(
              projectId,
              stageId,
              kind,
              index,
              cursor,
            );
        if (entry) {
          entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
          entry.next = page.next;
          entry.historyLoaded = true;
          publish(entry);
        } else if (live.current)
          setState((prior) => ({
            ...prior,
            copies: cursor ? [...prior.copies, ...page.items] : page.items,
            next: page.next,
            historyLoaded: true,
          }));
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry) throw Error('Open the retained field command first.');
        await entry.session.checkReceipt();
        entry.message =
          'Original field receipt check requested. Sync checks acknowledgment without submitting the command or uploading its photograph again.';
        publish(entry);
      }),
    preview: (attachment, archive) =>
      run(async () => {
        const entry = binding.current;
        if (!entry)
          throw Error(
            'Open the original saved field work before viewing its photograph.',
          );
        const file = await entry.session.readPhoto(attachment, archive);
        if (live.current) setPreview(URL.createObjectURL(file));
      }),
  };
  return (
    <div id={'project-stage-field-' + stageId + '-' + kind + '-' + index}>
      <button
        type="button"
        className="pv2-button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Review saved field command
      </button>
      {!inventory && (
        <p role="status">
          Sync and reopen this exact project to review field work.
        </p>
      )}
      {!state.view && inventory?.message && (
        <p role="status">{inventory.message}</p>
      )}
      <ProjectStageFieldPanel
        projectId={projectId}
        engineers={engineers}
        prompts={prompts}
        state={{
          ...state,
          changed:
            !!state.view &&
            (scope !== (selection?.scope ?? null) ||
              photoScope !== (selection?.photoScope ?? null)),
        }}
        selection={selection}
        controls={controls}
      />
      {preview && (
        <section aria-label="Retained field photo preview">
          <Image
            src={preview}
            width={800}
            height={600}
            unoptimized
            alt="Original retained field photograph"
            style={{ maxWidth: '100%', height: 'auto' }}
          />
          <button type="button" onClick={() => setPreview(null)}>
            Close field photo preview
          </button>
        </section>
      )}
    </div>
  );
}
