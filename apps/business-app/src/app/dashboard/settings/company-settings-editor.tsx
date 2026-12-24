'use client';
import { useLayoutEffect, useRef, useState } from 'react';
import { useCompanySettingsIndex } from './company-settings-context';
import { CompanySettingsFields } from './company-settings-fields';
import { CompanySettingsImages } from './company-settings-images';
import { requestCompanySettingsReview } from './company-settings-review';
import {
  companySettingsRawFormSchema,
  companySettingsSectionForKey,
  validateCompanySettingsSubmission,
} from './company-settings-schema';
import {
  canEditCompanySettings,
  canSubmitCompanySettings,
  sameCompanySettingsCurrent,
  sameCompanySettingsForm,
  sameCompanySettingsTarget,
  selectCompanySettings,
  type CompanySettingsSelection,
} from './company-settings-model';
import {
  openCompanySettingsSession,
  readCompanySettingsHistory,
  type CompanySettingsHistory,
  type CompanySettingsSession,
} from './company-settings-session';
import type {
  CompanySettingsBrandingForm,
  CompanySettingsForm,
  CompanySettingsImageField,
  CompanySettingsView,
} from './company-settings-types';
const explain = (error: unknown) =>
  error instanceof Error
    ? error.message
    : 'These settings need review. Their original inputs remain retained.';
export function companySettingsPhase(status: string) {
  return status === 'done'
    ? 'Original settings acknowledged'
    : status === 'pending'
      ? 'Queued for Sync'
      : status === 'sending'
        ? 'Waiting for confirmation'
        : status === 'review'
          ? 'Held for review'
          : status === 'cancelled'
            ? 'Cancelled before dispatch'
            : 'Unsent saved settings';
}
export type CompanySettingsPanelState = {
  view: CompanySettingsView | null;
  form: CompanySettingsForm | null;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  changed: boolean;
  message: string;
  copies: CompanySettingsHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
export type CompanySettingsControls = {
  change: (form: CompanySettingsForm) => void;
  submit: () => Promise<void>;
  review: () => Promise<void>;
  start: (fresh: boolean) => Promise<void>;
  checkReceipt: () => Promise<void>;
  history: (cursor?: string) => Promise<void>;
  importImage: (field: CompanySettingsImageField, file: File) => Promise<void>;
  prepareImage: (field: CompanySettingsImageField) => Promise<void>;
  clearImage: (field: CompanySettingsImageField) => Promise<void>;
};
export function CompanySettingsPanel({
  state,
  selection,
  controls,
}: {
  state: CompanySettingsPanelState;
  selection: CompanySettingsSelection | null;
  controls: CompanySettingsControls;
}) {
  const { view, form } = state,
    waiting = state.busy || state.pendingWrites > 0;
  const editable =
    !state.busy &&
    !state.failed &&
    !state.changed &&
    canEditCompanySettings(view, selection);
  const restartable =
    !waiting &&
    !state.failed &&
    !state.changed &&
    selection?.submit &&
    view?.currentTarget &&
    sameCompanySettingsTarget(view.currentTarget, selection.target) &&
    sameCompanySettingsCurrent(view, selection);
  let validation = '';
  if (view?.status === 'draft' && form) {
    try {
      validateCompanySettingsSubmission(view.target.section, form);
    } catch (error) {
      validation = explain(error);
    }
  }
  return (
    <div className="pv2-form" aria-label="Saved company settings">
      {view && (
        <>
          <h4>{view.target.title}</h4>
          <p>
            <strong>{companySettingsPhase(view.status)}</strong>.
          </p>
          {view.receipt && (
            <p role="status">
              The exact original settings were acknowledged at version{' '}
              {view.receipt.result.version}. Later changes do not replace this
              receipt.
            </p>
          )}
          {!view.currentTarget && (
            <p>
              No current editable source is available. The original settings
              remain available for review.
            </p>
          )}
        </>
      )}
      {state.changed && (
        <p role="status">
          The settings source or section access changed. Review the saved copy
          against the current settings.
        </p>
      )}
      {state.pendingWrites > 0 && (
        <p role="status">Saving settings text on this phone…</p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      {view && form && (
        <>
          <CompanySettingsFields
            target={view.target}
            values={form}
            templates={selection?.templates ?? []}
            disabled={!editable}
            change={controls.change}
          />
          {view.target.section === 'branding' && (
            <CompanySettingsImages
              organizationId={view.organizationId}
              values={form as CompanySettingsBrandingForm}
              attachments={view.attachments}
              disabled={!editable || waiting}
              readOnly={view.status !== 'draft'}
              importImage={controls.importImage}
              prepareImage={controls.prepareImage}
              clearImage={controls.clearImage}
            />
          )}
        </>
      )}
      {validation && <p role="status">{validation}</p>}
      {view?.status === 'draft' && form && (
        <div className="pv2-actions">
          <button
            type="button"
            disabled={!editable || waiting}
            onClick={() => controls.change(form)}
          >
            Save current values on this phone
          </button>
          <button
            type="button"
            className="pv2-button pv2-primary"
            disabled={
              !editable ||
              waiting ||
              !canSubmitCompanySettings(view, selection, form)
            }
            onClick={() => {
              void controls.submit();
            }}
          >
            Queue saved settings
          </button>
        </div>
      )}
      <button
        type="button"
        disabled={waiting}
        onClick={() => {
          void controls.review();
        }}
      >
        Review current settings source
      </button>
      {restartable && view.status === 'draft' && view.canStartFresh && (
        <button
          type="button"
          onClick={() => {
            void controls.start(true);
          }}
        >
          Archive unsent copy and start with current settings
        </button>
      )}
      {restartable && view.status === 'done' && view.canStartCurrent && (
        <button
          type="button"
          onClick={() => {
            void controls.start(false);
          }}
        >
          Start another settings change
        </button>
      )}
      {view && ['sending', 'review'].includes(view.status) && (
        <button
          type="button"
          disabled={waiting}
          onClick={() => {
            void controls.checkReceipt();
          }}
        >
          Check original settings receipt
        </button>
      )}
      <details>
        <summary>Earlier saved settings</summary>
        {!state.historyLoaded && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history();
            }}
          >
            Review earlier settings
          </button>
        )}
        {state.historyLoaded && !state.copies.length && (
          <p>No earlier settings are saved.</p>
        )}
        {state.copies.map((copy) => (
          <article key={copy.id}>
            <h4>{copy.target.title}</h4>
            <p>{companySettingsPhase(copy.status)}</p>
            <CompanySettingsFields
              target={copy.target}
              values={copy.values}
              readOnly
            />
            {copy.target.section === 'branding' && view && (
              <CompanySettingsImages
                organizationId={view.organizationId}
                values={copy.values as CompanySettingsBrandingForm}
                attachments={copy.attachments}
                archive={copy.id}
                readOnly
              />
            )}
          </article>
        ))}
        {state.next && (
          <button
            type="button"
            disabled={waiting}
            onClick={() => {
              void controls.history(state.next!);
            }}
          >
            Review more earlier settings
          </button>
        )}
      </details>
    </div>
  );
}
type Binding = {
  session: CompanySettingsSession;
  scope: string | null;
  current: CompanySettingsForm | null;
  busy: boolean;
  pendingWrites: number;
  failed: boolean;
  message: string;
  serial: Promise<void>;
  copies: CompanySettingsHistory['items'];
  historyLoaded: boolean;
  next: string | null;
};
const empty = (): CompanySettingsPanelState => ({
  view: null,
  form: null,
  busy: false,
  pendingWrites: 0,
  failed: false,
  changed: false,
  message: '',
  copies: [],
  historyLoaded: false,
  next: null,
});
export function CompanySettingsEditor({
  organizationId,
  sourceKey,
}: {
  organizationId: string;
  sourceKey: string;
}) {
  const inventory = useCompanySettingsIndex(),
    latest = useRef(inventory),
    live = useRef(false),
    opening = useRef(false),
    binding = useRef<Binding | null>(null);
  const [state, setState] = useState<CompanySettingsPanelState>(empty),
    [scope, setScope] = useState<string | null>(null);
  useLayoutEffect(() => {
    latest.current = inventory;
  }, [inventory]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const selection = selectCompanySettings(inventory, organizationId, sourceKey);
  const readable = () => {
    const index = latest.current,
      section = companySettingsSectionForKey(sourceKey);
    return (
      !!section &&
      index?.organizationId === organizationId &&
      !!index.access?.complete &&
      index.access.readSections.includes(section)
    );
  };
  const selected = () =>
    selectCompanySettings(latest.current, organizationId, sourceKey);
  const publish = (entry: Binding) => {
    if (live.current && binding.current === entry && readable())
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
    const entry = binding.current,
      current = selected();
    if (
      !readable() ||
      !entry ||
      !current ||
      entry.failed ||
      entry.scope !== current.scope
    )
      throw Error(
        'Review these saved settings against the current section source and permission.',
      );
    return { entry, current };
  };
  const load = async () => {
    if (!readable())
      throw Error(
        'Sync this company and its complete current section permission before reviewing settings.',
      );
    const current = selected(),
      session = await openCompanySettingsSession(organizationId, sourceKey);
    if (!live.current || !readable()) return;
    const entry: Binding = {
      session,
      scope: current?.scope ?? null,
      current: session.view.values ?? session.view.currentValues,
      busy: false,
      pendingWrites: 0,
      failed: false,
      message:
        session.view.message ||
        'Review the original settings. Saving text on this phone does not submit a company change.',
      serial: Promise.resolve(),
      copies: [],
      historyLoaded: false,
      next: null,
    };
    binding.current = entry;
    setScope(entry.scope);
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
  const image = (
    task: (
      session: CompanySettingsSession,
      values: CompanySettingsBrandingForm,
    ) => Promise<void>,
  ) =>
    run(async () => {
      const { entry, current } = owned();
      if (
        !canEditCompanySettings(entry.session.view, current) ||
        current.target.section !== 'branding' ||
        !entry.current
      )
        throw Error(
          'Review current branding and save text before changing an image.',
        );
      await task(entry.session, entry.current as CompanySettingsBrandingForm);
      entry.current =
        entry.session.view.values ?? entry.session.view.currentValues;
      entry.message =
        'Original image and its current preparation state are retained on this phone. Queue the complete settings explicitly when ready.';
      publish(entry);
    });
  const controls: CompanySettingsControls = {
    change: (values) => {
      try {
        const { entry, current } = owned();
        if (
          entry.busy ||
          opening.current ||
          !canEditCompanySettings(entry.session.view, current)
        )
          return;
        const form = companySettingsRawFormSchema.parse(
          structuredClone(values),
        );
        entry.current = form;
        entry.pendingWrites++;
        entry.message = '';
        publish(entry);
        entry.serial = entry.serial
          .then(async () => {
            const current = selected();
            if (
              entry.failed ||
              !readable() ||
              !current ||
              entry.scope !== current.scope
            )
              throw Error(
                'The settings source changed while saving text. Keep the visible values and review their retained copy.',
              );
            if (!sameCompanySettingsForm(entry.session.view.values, form))
              await entry.session.save(form);
            entry.message =
              'Settings text saved on this phone. Queue the complete change explicitly when ready.';
          })
          .catch((error: unknown) => {
            entry.failed = true;
            entry.message = explain(error);
          })
          .finally(() => {
            entry.pendingWrites--;
            publish(entry);
          });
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
          !canSubmitCompanySettings(entry.session.view, current, entry.current)
        )
          throw Error(
            'Save complete settings and all prepared images before queueing.',
          );
        await entry.session.submit();
        entry.message =
          'The original settings change is queued for Sync. Its exact values remain fixed until the receipt is confirmed.';
        publish(entry);
      }),
    review: () =>
      run(async () => {
        const entry = binding.current,
          target =
            selected()?.target ??
            entry?.session.view.currentTarget ??
            entry?.session.view.target;
        if (!target) {
          await load();
          return;
        }
        const unchanged = await requestCompanySettingsReview(
          organizationId,
          target,
        );
        if (!live.current || !readable()) return;
        if (!unchanged) {
          if (entry) {
            entry.failed = true;
            entry.message =
              'Current settings or section access changed. Reopen the saved phone copy to review the new source without replacing its original inputs.';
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
          !sameCompanySettingsTarget(
            current.target,
            entry.session.view.currentTarget,
          )
        )
          throw Error(
            'Review current settings permission before starting another change.',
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
          'The earlier copy is archived. Review the current values and explicitly queue any new changes.';
        publish(entry);
      }),
    history: (cursor = '') =>
      run(async () => {
        if (!binding.current) await load();
        const entry = binding.current;
        if (!entry || !readable()) return;
        const page = await readCompanySettingsHistory(
          organizationId,
          sourceKey,
          cursor,
        );
        entry.copies = cursor ? [...entry.copies, ...page.items] : page.items;
        entry.next = page.next;
        entry.historyLoaded = true;
        publish(entry);
      }),
    checkReceipt: () =>
      run(async () => {
        const entry = binding.current;
        if (!entry || !readable())
          throw Error('Open the original unconfirmed settings first.');
        await entry.session.checkReceipt();
        entry.message =
          entry.session.view.status === 'done'
            ? 'The exact original settings receipt is confirmed.'
            : 'A read-only original receipt check was requested. No new settings change was sent.';
        publish(entry);
      }),
    importImage: (field, file) =>
      image((session, values) => session.importImage(field, file, values)),
    prepareImage: (field) => image((session) => session.prepareImage(field)),
    clearImage: (field) => image((session) => session.clearImage(field)),
  };
  const section = companySettingsSectionForKey(sourceKey);
  if (
    !section ||
    inventory?.organizationId !== organizationId ||
    !inventory.access?.complete ||
    !inventory.access.readSections.includes(section)
  )
    return (
      <p role="status">
        Current permission to read this settings section could not be confirmed.
        Its saved copies remain retained.
      </p>
    );
  return (
    <div>
      <button
        type="button"
        disabled={state.busy || state.pendingWrites > 0}
        onClick={() => {
          void run(load);
        }}
      >
        Reopen saved phone copy
      </button>
      <CompanySettingsPanel
        state={{
          ...state,
          changed: !!state.view && scope !== (selection?.scope ?? null),
        }}
        selection={selection}
        controls={controls}
      />
    </div>
  );
}
