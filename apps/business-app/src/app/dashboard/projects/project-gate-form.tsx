'use client';

import { useId, useState, useTransition, type ReactNode } from 'react';
import { usesPhoneDraft } from '../phone-draft-mode';
import {
  PROJECT_GATE_KINDS,
  type ProjectGateAccess,
  type ProjectGateForm as Form,
} from './project-gate-types';
import {
  decodeProjectGateForm,
  newProjectGateForm,
  projectGateSelection,
  type ProjectGateActivation,
} from './project-gate-draft-model';
import { useProjectGateDraft } from './use-project-gate-draft';

/** The same fields and layout serve the existing website and local editor. */
export function ProjectGateFields({
  form,
  change,
  disabled = false,
}: {
  form?: Form;
  change?: (name: keyof Form, value: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id + '-kind'}>
        Entry type
        <select
          id={id + '-kind'}
          name="kind"
          value={form?.kind}
          onChange={
            change ? (event) => change('kind', event.target.value) : undefined
          }
          disabled={disabled}
        >
          {form?.kind === '' && <option value="">Select entry type</option>}
          {PROJECT_GATE_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kind.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={id + '-description'}>
        Description
        <textarea
          id={id + '-description'}
          name="description"
          minLength={3}
          maxLength={form ? 16000 : undefined}
          required
          rows={2}
          value={form?.description}
          onChange={
            change
              ? (event) => change('description', event.target.value)
              : undefined
          }
          disabled={disabled}
        />
      </label>
      <label htmlFor={id + '-notes'}>
        Notes
        <textarea
          id={id + '-notes'}
          name="notes"
          maxLength={form ? 16000 : undefined}
          rows={2}
          value={form?.notes}
          onChange={
            change ? (event) => change('notes', event.target.value) : undefined
          }
          disabled={disabled}
        />
      </label>
    </>
  );
}

type Props = {
  projectId: string;
  organizationId: string;
  access?: ProjectGateAccess | null | undefined;
  hosted: ReactNode;
};

export function ProjectGateForm(props: Props) {
  const [review, setReview] = useState(0);
  return (
    <GateEditor
      {...props}
      key={review}
      openInitially={review > 0}
      onReviewed={() => setReview((value) => value + 1)}
    />
  );
}

function GateEditor({
  projectId,
  organizationId,
  access,
  hosted,
  openInitially,
  onReviewed,
}: Props & { openInitially: boolean; onReviewed: () => void }) {
  const local = usesPhoneDraft();
  const selection = projectGateSelection({ projectId, organizationId, access });
  const [activation, setActivation] = useState<ProjectGateActivation | null>(
    () =>
      openInitially && local && selection
        ? { ...selection, seed: newProjectGateForm() }
        : null,
  );
  const [opened, setOpened] = useState(openInitially);
  const [form, setForm] = useState<Form>(newProjectGateForm);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const draft = useProjectGateDraft({
    local,
    activation,
    selection,
    form,
    restore: setForm,
    onReviewed,
  });
  const blocked = draft.blocked || pending;
  const feedback =
    message ||
    draft.message ||
    (opened && !selection
      ? 'A complete project sync is required before saving a gate entry.'
      : '');
  return (
    <details
      id="project-gate-entry"
      className="pv2-edit-drawer"
      open={opened}
      onToggle={(event) => {
        if (event.target !== event.currentTarget) return;
        const open = event.currentTarget.open;
        if (!open && local) draft.flush();
        if (open && local && !activation && selection)
          setActivation({ ...selection, seed: newProjectGateForm() });
        setOpened(open);
      }}
    >
      <summary>＋ Add gate / curing entry</summary>
      {local ? (
        <form
          className="pv2-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || !draft.canSubmit) return;
            start(async () => {
              try {
                await draft.submit();
                setMessage('');
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'The entry remains saved for review.',
                );
              }
            });
          }}
        >
          <div className="pv2-form-fields">
            <ProjectGateFields
              form={form}
              disabled={blocked}
              change={(name, value) => {
                setForm((current) => ({ ...current, [name]: value }));
                setMessage('');
              }}
            />
          </div>
          <button
            className="pv2-button pv2-primary"
            type="submit"
            disabled={blocked || !draft.canSubmit}
          >
            {pending ? 'Saving…' : 'Save site entry'}
          </button>
          {feedback && (
            <p role="status" className="pv2-form-feedback">
              {feedback}
            </p>
          )}
          <GateDraftControls draft={draft} feedback={feedback} />
        </form>
      ) : (
        hosted
      )}
    </details>
  );
}

type Draft = ReturnType<typeof useProjectGateDraft>;
type Copy = Awaited<ReturnType<Draft['history']>>['items'][number];

function EarlierEntry({ copy }: { copy: Copy }) {
  const form = decodeProjectGateForm(copy.values.form);
  const labels = {
    pending: 'Pending confirmation',
    sending: 'Sending',
    review: 'Delivery needs confirmation',
    done: 'Acknowledged entry',
  };
  return (
    <article
      aria-label={'Saved gate entry ' + (copy.entryId ?? copy.submissionId)}
    >
      <h4>{labels[copy.status]}</h4>
      <dl className="bos-facts">
        <div>
          <dt>Entry type</dt>
          <dd>{form.kind.replaceAll('_', ' ') || 'Empty'}</dd>
        </div>
        <div>
          <dt>Description</dt>
          <dd className="whitespace-pre-wrap break-words">
            {form.description || 'Empty'}
          </dd>
        </div>
        <div>
          <dt>Notes</dt>
          <dd className="whitespace-pre-wrap break-words">
            {form.notes || 'Empty'}
          </dd>
        </div>
      </dl>
    </article>
  );
}

function GateDraftControls({
  draft,
  feedback,
}: {
  draft: Draft;
  feedback: string;
}) {
  const [copies, setCopies] = useState<Copy[]>([]);
  const [next, setNext] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const perform = (action: () => Promise<void>, resetHistory = false) =>
    start(async () => {
      try {
        await action();
        setMessage('');
        if (resetHistory) {
          setLoaded(false);
          setCopies([]);
          setNext('');
        }
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'The saved entry remains held for review.',
        );
      }
    });
  const load = (cursor = '') =>
    start(async () => {
      try {
        const page = await draft.history(cursor);
        page.items.forEach((copy) => {
          if (!['pending', 'sending', 'review', 'done'].includes(copy.status))
            throw Error('An earlier gate entry could not be confirmed.');
          decodeProjectGateForm(copy.values.form);
        });
        setCopies((current) =>
          cursor ? [...current, ...page.items] : page.items,
        );
        setNext(page.next ?? '');
        setLoaded(true);
        setMessage('');
      } catch (error) {
        setMessage(
          error instanceof Error
            ? error.message
            : 'Earlier saved entries could not be opened.',
        );
      }
    });
  return (
    <div className="space-y-3" data-project-gate-review>
      {draft.canReview && (
        <button
          type="button"
          className="pv2-button"
          disabled={pending}
          onClick={() => perform(draft.review)}
        >
          Review saved entry
        </button>
      )}
      {draft.canStartAnother && (
        <div className="space-y-2">
          <p>
            The confirmed entry will stay in Earlier saved entries. The new form
            starts empty with entry type labour.
          </p>
          <button
            type="button"
            className="pv2-button"
            disabled={pending}
            onClick={() => perform(draft.startAnother, true)}
          >
            {pending ? 'Starting…' : 'Start another entry'}
          </button>
        </div>
      )}
      {draft.canWriteNext && !draft.canStartAnother && (
        <div className="space-y-2">
          <p>
            This entry stays saved with its original delivery status. The next
            form starts empty; opening it does not confirm or resend this entry.
          </p>
          <button
            type="button"
            className="pv2-button"
            disabled={pending}
            onClick={() => perform(draft.writeNext, true)}
          >
            {pending
              ? 'Opening…'
              : draft.nextUnconfirmed
                ? 'Check next entry'
                : 'Write next entry'}
          </button>
        </div>
      )}
      <details>
        <summary>Earlier saved entries</summary>
        <div className="space-y-3 pt-3">
          {!loaded && (
            <button
              type="button"
              className="pv2-button"
              disabled={pending || !draft.ready}
              onClick={() => load()}
            >
              Review earlier entries
            </button>
          )}
          {loaded && copies.length === 0 && (
            <p>No earlier gate entries are saved on this phone.</p>
          )}
          {copies.map((copy) => (
            <EarlierEntry key={copy.id} copy={copy} />
          ))}
          {loaded && next && (
            <button
              type="button"
              className="pv2-button"
              disabled={pending}
              onClick={() => load(next)}
            >
              Load earlier entries
            </button>
          )}
        </div>
      </details>
      {message && message !== feedback && (
        <p role="status" className="pv2-form-feedback bad">
          {message}
        </p>
      )}
    </div>
  );
}
