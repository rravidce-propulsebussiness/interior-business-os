import { openSitePreparation } from './projects/project-site-preparation';
import { attendanceSession } from './employees/attendance-drafts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { phoneSite } from './phone-site';
import {
  stageRecord,
  saveWork,
  submitDraft,
  draftReview,
  readAttachment,
  storeCutlist,
  phoneRows,
  storeBoq,
  storeBill,
  billRevision,
  storeQuote,
  storeEstimate,
  syncEditors,
  saveContactDraft,
  restoreRecovery,
  continueRecovered,
  createContactSession,
  registerContactEditor,
  recoverContact,
  readSavedSftDraft,
  saveSavedSftDraft,
  openQuotationDraft,
  openOperationDraft,
  openProjectScheduleDraft,
  canCheckProjectScheduleReceipt,
  openProjectGateDraft,
  canCheckProjectGateReceipt,
  removeReviewed,
  type QuotationDraftSection,
  type OperationDraftAction,
  type ContactDraft,
  type PhoneRow,
} from './phone-editor';
import type { ProjectScheduleTarget } from './projects/project-schedule-types';

afterEach(() => vi.unstubAllGlobals());
function device(lostPartReplies = 0, attachmentIntegrity = false) {
  let rows: PhoneRow[] = [];
  const blocks = new Map<string, string>();
  let version = 0;
  let disconnected = true;
  let nativeConnected: boolean | undefined;
  let procurementCapability: number | undefined;
  let generation: string | undefined = 'generation-one';
  let changeOnWrite = false;
  let contact: ContactDraft | null = null;
  let contactRevision = 1;
  const contactToken = () => 'contact-' + contactRevision;
  const reopen = vi.fn();
  const requests: Record<string, unknown>[] = [];
  const recovery = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const quotation = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const conditions = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const operationDraft = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const operationCommand = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const projectScheduleDraft = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const projectScheduleCommand = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const projectGateDraft = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const projectGateCommand = vi.fn<
    (command: Record<string, unknown>) => Record<string, unknown>
  >(() => ({}));
  const bridge = {
    onmessage: vi.fn<(event: { data: string }) => void>(),
    postMessage(raw: string) {
      const input = JSON.parse(raw);
      requests.push(input);
      const reply = (result: Record<string, unknown>) =>
        bridge.onmessage({
          data: JSON.stringify({
            ok: true,
            id: input.id,
            generation,
            attachmentIntegrity,
            syncConnected: nativeConnected,
            reviewedProcurement: procurementCapability,
            rows,
            version,
            ...result,
          }),
        });
      const writes =
        input.rows ||
        input.contactDraft ||
        input.part ||
        input.conditionsCommand ||
        input.quotationCommand ||
        input.operationCommand ||
        input.projectScheduleCommand ||
        input.projectGateCommand ||
        ['save', 'submit', 'startAnother', 'writeNext'].includes(
          input.projectGateDraft?.action,
        ) ||
        ['save', 'submit', 'start', 'startFresh'].includes(
          input.projectScheduleDraft?.action,
        ) ||
        ['save', 'submit', 'start', 'startFresh'].includes(
          input.operationDraft?.action,
        ) ||
        ['save', 'submit', 'start'].includes(input.quotationDraft?.action) ||
        ['restore', 'release', 'contact_restore'].includes(
          input.recovery?.action,
        );
      if (writes && changeOnWrite) {
        generation = 'generation-two';
        changeOnWrite = false;
      }
      if (writes && generation && input.generation !== generation) {
        reply({
          ok: false,
          message: 'Workspace changed. Reopen before saving.',
        });
        return;
      }
      if (input.part) {
        const key = input.part + ':' + input.index;
        if (input.data) {
          blocks.set(key, input.data);
          if (lostPartReplies > 0) {
            lostPartReplies--;
            return;
          }
        }
        reply({
          data: blocks.get(key),
          written: !!input.data,
          ...(attachmentIntegrity && input.data
            ? {
                stagedBytes: Array.from(blocks.entries())
                  .filter(([id]) => id.startsWith(input.part + ':'))
                  .reduce((sum, [, value]) => sum + atob(value).length, 0),
              }
            : {}),
        });
        return;
      }
      if (input.recovery) {
        try {
          const value = recovery(input.recovery);
          reply(
            input.recovery.action === 'contact_inspect'
              ? { contactRecovery: value }
              : { recovery: value },
          );
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (input.projectGateDraft || input.projectGateCommand) {
        try {
          reply(
            input.projectGateDraft
              ? { projectGateDraft: projectGateDraft(input.projectGateDraft) }
              : {
                  projectGateCommand: projectGateCommand(
                    input.projectGateCommand,
                  ),
                },
          );
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (input.projectScheduleDraft || input.projectScheduleCommand) {
        try {
          reply(
            input.projectScheduleDraft
              ? {
                  projectScheduleDraft: projectScheduleDraft(
                    input.projectScheduleDraft,
                  ),
                }
              : {
                  projectScheduleCommand: projectScheduleCommand(
                    input.projectScheduleCommand,
                  ),
                },
          );
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (input.operationDraft || input.operationCommand) {
        try {
          reply(
            input.operationDraft
              ? { operationDraft: operationDraft(input.operationDraft) }
              : { operationCommand: operationCommand(input.operationCommand) },
          );
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (
        input.quotationDraft ||
        input.conditionsCommand ||
        input.quotationCommand
      ) {
        try {
          reply(
            input.quotationDraft
              ? { quotationDraft: quotation(input.quotationDraft) }
              : input.conditionsCommand
                ? { conditionsCommand: conditions(input.conditionsCommand) }
                : { quotationCommand: conditions(input.quotationCommand) },
          );
        } catch (error) {
          reply({ ok: false, message: (error as Error).message });
        }
        return;
      }
      if (input.contactDraft || input.contactToken) {
        if (input.contactToken !== contactToken()) {
          reply({
            ok: false,
            message: 'This contact form changed. Reopen it before saving.',
          });
          return;
        }
      }
      if (input.contactDraft) {
        contact = input.contactDraft;
        contactRevision++;
        reply({ contactToken: contactToken() });
        return;
      }
      if (input.rows) {
        expect(input.version).toBe(version++);
        rows = input.rows;
      }
      if (input.rows && input.contactToken) {
        contact = null;
        contactRevision++;
      }
      reply({ contactToken: contactToken() });
    },
  };
  vi.stubGlobal('window', {
    BusinessEditorStore: bridge,
    businessPhoneOffline: () => disconnected,
    setTimeout,
    clearTimeout,
    dispatchEvent: vi.fn(),
    location: { replace: reopen },
  });
  vi.stubGlobal('document', {
    querySelector: () => ({ dataset: { editorOwner: 'account' } }),
  });
  const post = vi.fn(async (_path: string, request: RequestInit) => {
    const body = JSON.parse(String(request.body));
    return Response.json({
      ok: true,
      revisionId: 'revision',
      id: body.input.id ?? 'boq-server',
      version: 2,
    });
  });
  vi.stubGlobal('fetch', post);
  return {
    blocks,
    post,
    requests,
    recovery,
    quotation,
    conditions,
    operationDraft,
    operationCommand,
    projectScheduleDraft,
    projectScheduleCommand,
    projectGateDraft,
    projectGateCommand,
    reopen,
    contact: () => contact,
    contactToken,
    replaceContact: (value: ContactDraft) => {
      contact = structuredClone(value);
      contactRevision++;
    },
    seed: (saved: PhoneRow[]) => {
      rows = structuredClone(saved);
    },
    changeBeforeWrite: () => {
      changeOnWrite = true;
    },
    legacy: () => {
      generation = undefined;
    },
    bundled: (connected?: boolean, capability = 1) => {
      Object.assign(window, { businessBundledWorkspace: true });
      nativeConnected = connected;
      procurementCapability = capability;
    },
    online: () => {
      disconnected = false;
    },
    offline: () => {
      disconnected = true;
    },
  };
}

// Protocol fixture only. Kotlin tests exercise authorization, transaction
// rollback, immutable archives and the actual native state machine separately.
function sectionDevice() {
  const d = device();
  type Entry = {
    version: number;
    values: Record<string, unknown> | null;
    epoch: number;
    status: string;
    operation?: string;
    sourceToken?: string;
    restart?: string;
    restartToken?: string;
  };
  const saved = new Map<string, Entry>();
  const archives = new Map<
    string,
    Array<{
      id: string;
      version: number;
      status: 'done';
      values: Record<string, unknown>;
    }>
  >();
  const rows: PhoneRow[] = [];
  let currentVersion = 3;
  let capability = 1;
  let allowed = true;
  let lost = false;
  let loseReply = false;
  let acknowledged = 0;
  let actionSupport = true;
  const token = (id: string, section: string, value: Entry) =>
    `${id}:${section}:${value.epoch}:${currentVersion}:${capability}`;
  const get = (id: string, section: string, version: number) => {
    const key = id + ':' + section;
    if (!saved.has(key))
      saved.set(key, { version, values: null, epoch: 0, status: 'draft' });
    return saved.get(key)!;
  };
  const sync = () => d.seed(rows);
  d.quotation.mockImplementation((command) => {
    if (!allowed) throw Error('Current quotation editing access is needed.');
    const id = String(command.id);
    const section = String(command.section);
    const version = Number(command.version);
    const entry = get(id, section, version);
    const response = () => ({
      supported: true,
      token: token(id, section, entry),
      version: entry.version,
      currentVersion,
      values: entry.values,
      status: entry.status,
      conflict: version !== currentVersion || entry.version !== version || lost,
      message:
        entry.status === 'draft'
          ? ''
          : 'This section is retained for review or awaits confirmation.',
    });
    if (command.action === 'read') return response();
    if (command.action === 'history')
      return {
        ...response(),
        history: { items: archives.get(section) ?? [], next: null },
      };
    if (
      command.action === 'submit' &&
      entry.operation === command.submission &&
      entry.sourceToken === command.token
    )
      return response();
    if (
      command.action === 'start' &&
      entry.restart === command.restart &&
      entry.restartToken === command.token
    )
      return response();
    if (
      command.token !== token(id, section, entry) ||
      version !== currentVersion ||
      lost
    )
      throw Error('The reviewed section changed.');
    if (command.action === 'start') {
      if (entry.status !== 'done')
        throw Error('Only an acknowledged section can start a new draft.');
      const history = archives.get(section) ?? [];
      history.push({
        id: 'archive-' + history.length,
        version: entry.version,
        status: 'done',
        values: structuredClone(entry.values!),
      });
      archives.set(section, history);
      entry.version = version;
      entry.status = 'draft';
      delete entry.operation;
      entry.restart = String(command.restart);
      entry.restartToken = String(command.token);
    } else if (entry.status !== 'draft')
      throw Error('This section awaits confirmation.');
    if (command.action === 'save' || command.action === 'start') {
      entry.values = structuredClone(command.values as Record<string, unknown>);
      entry.epoch++;
    } else if (command.action === 'submit') {
      if (
        !entry.values ||
        (!actionSupport && !['terms', 'payments'].includes(section))
      )
        throw Error('Keep these unfinished inputs.');
      // This synthetic native response checks the JS transport contract. The
      // authoritative form/reference validators have separate Kotlin tests.
      const form = entry.values.form as Record<string, unknown>;
      let kind: PhoneRow['kind'] = 'conditions';
      let input: Record<string, unknown> = {
        id,
        version,
        conditions: structuredClone(entry.values.conditions),
      };
      if (section === 'custom-pricing') {
        kind = 'custom-brand';
        input = {
          id,
          version,
          areaSqft: form.area,
          ids: Object.values(form.chosen as Record<string, string>),
        };
      } else if (section === 'interior') {
        kind =
          form.packageId === 'custom' ? 'interior-line' : 'interior-package';
        input =
          kind === 'interior-line'
            ? { id, version, ...(form.entry as Record<string, unknown>) }
            : {
                id,
                version,
                packageId: form.packageId,
                quantity: form.packageQuantity,
              };
      }
      entry.status = 'pending';
      entry.operation = String(command.submission);
      entry.sourceToken = String(command.token);
      entry.epoch++;
      rows.push({
        key: entry.operation,
        kind,
        state: 'pending',
        label: section,
        input,
      });
      sync();
      if (loseReply) {
        loseReply = false;
        throw Error('Submission acknowledgement interrupted.');
      }
    }
    return response();
  });
  d.conditions.mockImplementation((command) => {
    const row = rows.find((item) => item.key === command.key)!;
    const section =
      row.kind === 'conditions'
        ? (row.input.conditions as { kind: string }).kind
        : row.kind === 'custom-brand'
          ? 'custom-pricing'
          : 'interior';
    const entry = get(String(row.input.id), section, Number(row.input.version));
    const claim = 'claim-' + row.key;
    if (command.action === 'claim') {
      if (row.state !== 'pending') throw Error('Not pending');
      if (
        Number(row.input.version) !== currentVersion ||
        acknowledged > Number(row.input.version) ||
        (!actionSupport && row.kind !== 'conditions')
      ) {
        row.state = 'review';
        entry.status = 'review';
        sync();
        return { held: true };
      }
      row.state = 'sending';
      entry.status = 'sending';
      sync();
      return { row: structuredClone(row), claim };
    }
    if (command.claim !== claim || row.state !== 'sending')
      throw Error('Claim changed');
    const result = command.result as {
      ok?: boolean;
      id?: string;
      version?: number;
    };
    const ok =
      result.ok === true &&
      result.id === row.input.id &&
      result.version === Number(row.input.version) + 1;
    row.state = ok ? 'done' : 'review';
    entry.status = row.state;
    if (ok) acknowledged = result.version!;
    sync();
    return { resolved: true, acknowledged: ok, revisionId: row.input.id };
  });
  return {
    ...d,
    entries: saved,
    archives,
    freshVersion: (version: number) => {
      currentVersion = version;
    },
    revoke: () => {
      allowed = false;
    },
    loseCapability: () => {
      capability++;
      lost = true;
    },
    loseSubmissionReply: () => {
      loseReply = true;
    },
    denyNewActions: () => {
      actionSupport = false;
    },
    entry: (id: string, section: QuotationDraftSection) =>
      get(id, section, currentVersion),
  };
}

function sectionValues(section: 'terms' | 'payments', text: string) {
  return { form: { text }, conditions: { kind: section, note: text } };
}
function contactDraft(notes = 'Contact notes'): ContactDraft {
  return {
    key: '33333333-3333-4333-8333-333333333333',
    leadId: '',
    industryKey: 'construction',
    data: {
      clientName: 'Contact client',
      phone: '123456',
      email: '',
      location: '',
      plotSize: '',
      projectType: 'Residential',
      notes,
    },
  };
}
// Transport fixture only: native grant, immutable source and SQLite CAS tests
// live in OperationWorkspacesTest and OperationDraftsTest.
function operationDevice() {
  const d = device();
  type Entry = {
    version: number;
    values: Record<string, unknown> | null;
    epoch: number;
    status: PhoneRow['state'];
    submission?: string;
    sourceToken?: string;
    restart?: string;
    restartToken?: string;
    restartMode?: 'start' | 'startFresh';
    restartEpoch?: number;
    restartValues?: string;
    acknowledgedVersion?: number;
  };
  const entries = new Map<string, Entry>();
  const rows: PhoneRow[] = [];
  const archives = new Map<
    string,
    Array<{
      id: string;
      version: number;
      status: 'draft' | 'done';
      values: Record<string, unknown>;
    }>
  >();
  let currentVersion = 3;
  let allowed = true;
  let capability = true;
  let lostReply = false;
  let lostFreshReply = false;
  let legacyHeld = false;
  let completion = true;
  const seeds = new Map<OperationDraftAction, Record<string, unknown>>();
  const currentSeed = (operation: OperationDraftAction) =>
    seeds.get(operation) ??
    (operation === 'site_note'
      ? { form: { note: '' } }
      : operationValues('', '40'));
  const storage = (id: string, operation: OperationDraftAction) =>
    operation === 'milestone_progress' ? id : `${operation}:${id}`;
  const get = (
    id: string,
    version: number,
    operation: OperationDraftAction,
  ) => {
    const key = storage(id, operation);
    if (!entries.has(key))
      entries.set(key, { version, values: null, epoch: 0, status: 'draft' });
    return entries.get(key)!;
  };
  const related = (id: string, operation: OperationDraftAction) => {
    const sibling =
      operation === 'site_note'
        ? 'task_progress'
        : operation === 'task_progress'
          ? 'site_note'
          : undefined;
    const entry = sibling ? entries.get(storage(id, sibling)) : undefined;
    return {
      version: entry?.acknowledgedVersion ?? 0,
      pending:
        entry !== undefined &&
        ['pending', 'sending', 'review'].includes(entry.status),
    };
  };
  const completes = (input: Record<string, unknown>) =>
    input.status !== 'cancelled' &&
    (input.status === 'done' || Number(input.completion_percentage) === 100);
  const token = (id: string, entry: Entry, operation: OperationDraftAction) =>
    `${storage(id, operation)}:${entry.epoch}:${currentVersion}:${capability}:${operation === 'task_progress' ? completion : ''}:${JSON.stringify(related(id, operation))}`;
  d.operationDraft.mockImplementation((command) => {
    if (
      !allowed ||
      !['milestone_progress', 'site_note', 'task_progress'].includes(
        String(command.operation),
      )
    )
      throw Error('Current operation access is needed.');
    const operation = command.operation as OperationDraftAction;
    const id = String(command.id);
    const version = Number(command.version);
    const key = storage(id, operation);
    const entry = get(id, version, operation);
    const sibling = related(id, operation);
    const queueHeld = rows.some((row) => {
      const target = row.input.input as { id?: string } | undefined;
      return (
        row.kind === 'operation' &&
        target?.id === id &&
        row.state !== 'done' &&
        (row.input.action === 'milestone_progress') ===
          (operation === 'milestone_progress')
      );
    });
    const canStartFresh = () =>
      entry.status === 'draft' &&
      entry.values !== null &&
      !('submission' in entry) &&
      entry.version < version &&
      version === currentVersion &&
      capability &&
      !legacyHeld &&
      !queueHeld &&
      !sibling.pending &&
      Math.max(sibling.version, entry.acknowledgedVersion ?? 0) <= version;
    const currentToken = () =>
      token(id, entry, operation) +
      (canStartFresh()
        ? ':fresh:' + JSON.stringify(currentSeed(operation))
        : '');
    const response = () => ({
      supported: true,
      token: currentToken(),
      values: entry.values,
      version: entry.version,
      currentVersion,
      status: entry.status,
      canStartFresh: canStartFresh(),
      canStartCurrent:
        entry.status === 'done' &&
        entry.version < currentVersion &&
        version === currentVersion &&
        capability &&
        !legacyHeld &&
        !sibling.pending &&
        sibling.version <= version,
      conflict:
        entry.version !== version ||
        version !== currentVersion ||
        !capability ||
        legacyHeld ||
        sibling.pending ||
        sibling.version > version,
      message: entry.status === 'draft' ? '' : 'Operation retained for review.',
    });
    if (command.action === 'read') return response();
    if (command.action === 'history')
      return {
        ...response(),
        values: null,
        history: { items: archives.get(key) ?? [], next: null },
      };
    if (
      command.action === 'submit' &&
      entry.submission === command.submission &&
      entry.sourceToken === command.token
    )
      return response();
    if (
      command.action === 'start' &&
      entry.restartMode !== 'startFresh' &&
      entry.restart === command.restart &&
      entry.restartToken === command.token
    )
      return response();
    if (command.action === 'startFresh' && entry.restart === command.restart) {
      if (
        entry.restartMode !== 'startFresh' ||
        entry.restartToken !== command.token ||
        entry.restartEpoch !== entry.epoch ||
        'submission' in entry ||
        entry.status !== 'draft' ||
        version !== currentVersion ||
        !capability ||
        legacyHeld ||
        queueHeld ||
        sibling.pending ||
        Math.max(sibling.version, entry.acknowledgedVersion ?? 0) > version ||
        entry.restartValues !== JSON.stringify(command.values) ||
        entry.restartValues !== JSON.stringify(currentSeed(operation)) ||
        entry.restartValues !== JSON.stringify(entry.values)
      )
        throw Error('The fresh operation copy changed.');
      return response();
    }
    if (
      command.token !== currentToken() ||
      version !== currentVersion ||
      !capability ||
      legacyHeld ||
      sibling.pending ||
      sibling.version > version
    )
      throw Error('The operation form changed.');
    if (command.action === 'start' || command.action === 'startFresh') {
      const fresh = command.action === 'startFresh';
      if (
        fresh
          ? !canStartFresh() ||
            JSON.stringify(command.values) !==
              JSON.stringify(currentSeed(operation))
          : entry.status !== 'done'
      )
        throw Error('Only an acknowledged update can start a new draft.');
      const history = archives.get(key) ?? [];
      history.push({
        id: 'history-' + history.length,
        version: entry.version,
        status: fresh ? 'draft' : 'done',
        values: structuredClone(entry.values!),
      });
      archives.set(key, history);
      entry.version = version;
      entry.status = 'draft';
      delete entry.submission;
      entry.restart = String(command.restart);
      entry.restartToken = String(command.token);
      entry.restartMode = command.action;
      entry.restartValues = JSON.stringify(command.values);
    } else if (entry.status !== 'draft' || entry.version !== version)
      throw Error('This milestone update is held.');
    if (
      command.action === 'save' ||
      command.action === 'start' ||
      command.action === 'startFresh'
    ) {
      entry.values = structuredClone(command.values as Record<string, unknown>);
      entry.epoch++;
      if (command.action !== 'save') entry.restartEpoch = entry.epoch;
      if (command.action === 'startFresh' && lostFreshReply) {
        lostFreshReply = false;
        throw Error('Fresh draft acknowledgement interrupted.');
      }
    } else if (command.action === 'submit') {
      if (!entry.values) throw Error('Save this milestone form first.');
      const form = entry.values.form as Record<string, unknown>;
      if (
        operation === 'site_note' &&
        (typeof form.note !== 'string' || !form.note.trim())
      )
        throw Error('Write a site note before submitting.');
      if (operation === 'task_progress') {
        if (
          typeof form.completion_percentage !== 'string' ||
          form.completion_percentage.length > 25 ||
          !/^\d+(\.\d{1,6})?$/.test(form.completion_percentage) ||
          Number(form.completion_percentage) > 100 ||
          typeof form.reason !== 'string' ||
          form.reason.length > 3000 ||
          !['todo', 'in_progress', 'blocked', 'done', 'cancelled'].includes(
            String(form.status),
          )
        )
          throw Error('Complete the current task form.');
        if (
          form.status === 'cancelled' &&
          Number(form.completion_percentage) === 100
        )
          throw Error('Cancelled task cannot have 100 percent progress.');
        if (completes(form) && !completion)
          throw Error('Current completion eligibility is required.');
        if (
          !completes(form) &&
          form.status === 'blocked' &&
          form.reason.trim().length < 3
        )
          throw Error('Blocked task reason required.');
      }
      entry.submission = String(command.submission);
      entry.sourceToken = String(command.token);
      entry.status = 'pending';
      entry.epoch++;
      rows.push({
        key: entry.submission,
        kind: 'operation',
        state: 'pending',
        label:
          operation === 'site_note'
            ? 'Site note'
            : operation === 'task_progress'
              ? 'Task progress'
              : 'Milestone progress',
        input: {
          action: operation,
          input:
            operation === 'site_note'
              ? { id, version, note: form.note }
              : {
                  id,
                  version,
                  status: form.status,
                  completion_percentage: form.completion_percentage,
                  ...(operation === 'task_progress' || form.reason
                    ? { reason: form.reason }
                    : {}),
                },
        },
      });
      d.seed(rows);
      if (lostReply) {
        lostReply = false;
        throw Error('Submission acknowledgement interrupted.');
      }
    }
    return response();
  });
  d.operationCommand.mockImplementation((command) => {
    const row = rows.find((item) => item.key === command.key)!;
    const input = row.input.input as {
      id: string;
      version: number;
      status?: string;
      completion_percentage?: string;
    };
    const operation = row.input.action as OperationDraftAction;
    const entry = get(input.id, input.version, operation);
    const claim = 'claim-' + row.key;
    if (command.action === 'claim') {
      if (!allowed || row.state !== 'pending')
        throw Error('Current milestone access is needed.');
      const sibling = related(input.id, operation);
      if (
        !capability ||
        legacyHeld ||
        currentVersion !== input.version ||
        sibling.pending ||
        sibling.version > input.version ||
        (operation === 'task_progress' && completes(input) && !completion)
      ) {
        row.state = 'review';
        entry.status = 'review';
        d.seed(rows);
        return { held: true };
      }
      row.state = 'sending';
      entry.status = 'sending';
      entry.epoch++;
      d.seed(rows);
      return { row: structuredClone(row), claim };
    }
    if (command.claim !== claim || row.state !== 'sending')
      throw Error('Claim changed.');
    const result = command.result as Record<string, unknown>;
    const acknowledged =
      result.ok === true &&
      result.id === input.id &&
      result.entity ===
        (operation === 'milestone_progress'
          ? 'project_milestones'
          : 'project_tasks') &&
      result.version === input.version + 1;
    row.state = acknowledged ? 'done' : 'review';
    entry.status = row.state;
    if (acknowledged) entry.acknowledgedVersion = input.version + 1;
    entry.epoch++;
    d.seed(rows);
    return {
      resolved: true,
      acknowledged,
      sourceId: input.id,
      projectId: 'project',
    };
  });
  return {
    ...d,
    entries,
    archives,
    currentSeed,
    setCurrentSeed: (
      operation: OperationDraftAction,
      value: Record<string, unknown>,
    ) => {
      seeds.set(operation, structuredClone(value));
    },
    revoke: () => {
      allowed = false;
    },
    loseCapability: () => {
      capability = false;
    },
    loseCompletion: () => {
      completion = false;
    },
    pruneDone: () => {
      for (let i = rows.length - 1; i >= 0; i--)
        if (rows[i]?.state === 'done') rows.splice(i, 1);
      d.seed(rows);
    },
    legacyHold: () => {
      legacyHeld = true;
    },
    freshVersion: (version: number) => {
      currentVersion = version;
    },
    loseSubmissionReply: () => {
      lostReply = true;
    },
    loseFreshReply: () => {
      lostFreshReply = true;
    },
  };
}
function operationValues(reason = 'Awaiting inspection', progress = '33.25') {
  return {
    form: { status: 'in_progress', completion_percentage: progress, reason },
  };
}

describe('encrypted Android editor queue', () => {
  it('binds direct draft writes to the generation read from native storage', async () => {
    const d = device();
    await saveContactDraft(contactDraft(), d.contactToken());
    expect(d.requests).toHaveLength(2);
    expect(d.requests[0]?.generation).toBeUndefined();
    expect(d.requests[1]).toMatchObject({
      generation: 'generation-one',
      contactToken: 'contact-1',
      contactDraft: { key: contactDraft().key },
    });
    expect(d.post).not.toHaveBeenCalled();
  });

  it('advances a mounted contact token only through its own confirmed saves', async () => {
    const d = device();
    const session = createContactSession(d.contactToken());
    await Promise.all([
      session.save(contactDraft('First typing')),
      session.save(contactDraft('Later typing')),
    ]);
    expect(
      d.requests
        .filter((request) => request.contactDraft)
        .map((request) => request.contactToken),
    ).toEqual(['contact-1', 'contact-2']);
    expect(d.contact()?.data.notes).toBe('Later typing');
    expect(d.post).not.toHaveBeenCalled();
  });

  it('does not refresh a stale mounted token from generic reads or create an old quotation after replacement', async () => {
    const d = device();
    const session = createContactSession(d.contactToken());
    await session.save(contactDraft('Old mounted values'));
    d.replaceContact(contactDraft('Recovered values'));
    await phoneRows(); // A new generation/read is not an edit-session acknowledgement.
    await expect(
      session.save(contactDraft('Late pagehide autosave')),
    ).rejects.toThrow('contact form changed');
    await expect(
      session.submit({
        key: contactDraft().key,
        kind: 'quote',
        state: 'pending',
        label: 'Old form',
        input: {},
      }),
    ).rejects.toThrow('contact form changed');
    expect(d.contact()?.data.notes).toBe('Recovered values');
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('binds a mounted contact session to the original account', async () => {
    const d = device();
    const session = createContactSession(d.contactToken());
    vi.stubGlobal('document', {
      querySelector: () => ({ dataset: { editorOwner: 'different-account' } }),
    });
    await expect(session.save(contactDraft())).rejects.toThrow(
      'contact form changed',
    );
    expect(d.requests).toEqual([]);
  });

  it('flushes the actual form before reviewing replacement and reopens only after confirmed contact restore', async () => {
    const d = device();
    const session = createContactSession(d.contactToken());
    const resume = vi.fn();
    const unregister = registerContactEditor(async () => {
      await session.save(contactDraft('Latest unsent typing'));
      return resume;
    });
    const earlier = contactDraft('Earlier recovered text');
    const item = {
      source: 'menu:earlier',
      key: earlier.key,
      fingerprint: 'earlier',
      kind: 'contact',
      label: 'Earlier',
      state: 'draft',
    };
    d.recovery.mockImplementation((request) => {
      if (request.action === 'contact_inspect')
        return {
          draft: earlier,
          currentDraft: d.contact(),
          currentExists: true,
          contactToken: d.contactToken(),
        };
      expect(request).toMatchObject({
        action: 'contact_restore',
        expectedContactToken: d.contactToken(),
        replaceCurrent: true,
      });
      d.replaceContact(earlier);
      return {
        restored: true,
        contactToken: d.contactToken(),
        reopen: '/dashboard/device-quotation',
      };
    });
    try {
      expect(
        await recoverContact(item, (view) => {
          expect(view.currentDraft?.data.notes).toBe('Latest unsent typing');
          return true;
        }),
      ).toBe(true);
      expect(d.contact()?.data.notes).toBe('Earlier recovered text');
      expect(d.reopen).toHaveBeenCalledWith('/dashboard/device-quotation');
      expect(resume).not.toHaveBeenCalled();
      expect(await phoneRows()).toEqual([]);
      expect(d.post).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('resumes the current form on cancel and refuses a contact changed during confirmation', async () => {
    const d = device();
    const resume = vi.fn();
    const unregister = registerContactEditor(async () => resume);
    const earlier = contactDraft('Earlier text');
    const item = {
      source: 'archive:earlier',
      key: earlier.key,
      fingerprint: 'earlier',
      kind: 'contact',
      label: 'Earlier',
      state: 'draft',
    };
    d.recovery.mockImplementation((request) => {
      if (request.action === 'contact_inspect')
        return {
          draft: earlier,
          currentExists: false,
          contactToken: d.contactToken(),
        };
      if (request.expectedContactToken !== d.contactToken())
        throw Error(
          'The current contact draft changed. Review both copies again.',
        );
      return {};
    });
    try {
      expect(await recoverContact(item, () => false)).toBe(false);
      expect(resume).toHaveBeenCalledTimes(1);
      await expect(
        recoverContact(item, () => {
          d.replaceContact(contactDraft('Another form saved'));
          return true;
        }),
      ).rejects.toThrow('current contact draft changed');
      expect(resume).toHaveBeenCalledTimes(2);
      expect(d.contact()?.data.notes).toBe('Another form saved');
      expect(d.reopen).not.toHaveBeenCalled();
      expect(d.post).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });

  it('rejects a stale generation without reporting a save or overwriting the new workspace', async () => {
    const d = device();
    d.changeBeforeWrite();
    const row: PhoneRow = {
      key: 'new',
      kind: 'quote',
      state: 'draft',
      label: 'Draft',
      input: {},
    };
    await expect(storeQuote(row)).rejects.toThrow('Workspace changed');
    expect(await phoneRows()).toEqual([]);
    await storeQuote(row);
    expect(await phoneRows()).toEqual([row]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('keeps recovery holds out of automatic sync even if a saved state says pending', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'restored',
      kind: 'boq',
      state: 'pending',
      label: 'Saved work',
      input: {},
      recovery: {
        handle: 'saved-operation',
        state: 'pending',
        ambiguous: false,
      },
    };
    d.seed([row]);
    d.online();
    await syncEditors();
    await syncEditors();
    expect(await phoneRows()).toEqual([row]);
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('requires a confirmed recovery acknowledgement and never sends a restored review copy', async () => {
    const d = device();
    const item = {
      source: 'old-menu',
      key: 'restored',
      fingerprint: 'payload',
      kind: 'boq',
      label: 'Saved',
      state: 'pending',
    };
    d.online();
    await expect(restoreRecovery(item)).rejects.toThrow('not confirmed');
    d.recovery.mockImplementationOnce(() => {
      d.seed([
        {
          key: item.key,
          kind: 'boq',
          state: 'review',
          label: item.label,
          input: {},
          recovery: {
            handle: 'saved-operation',
            state: 'pending',
            ambiguous: false,
          },
        },
      ]);
      return { restored: true };
    });
    await restoreRecovery(item);
    await syncEditors();
    expect((await phoneRows())[0]?.state).toBe('review');
    expect(d.post).not.toHaveBeenCalled();
    await expect(
      continueRecovered(item.key, 'saved-operation'),
    ).rejects.toThrow('not confirmed');
    expect(d.recovery).toHaveBeenLastCalledWith({
      action: 'release',
      key: item.key,
      handle: 'saved-operation',
    });
    expect((await phoneRows())[0]?.recovery).toBeDefined();
    expect(
      d.requests
        .filter((request) => request.recovery)
        .every((request) => request.generation === 'generation-one'),
    ).toBe(true);
  });

  it('retains compatibility when an older native bridge omits generation metadata', async () => {
    const d = device();
    d.legacy();
    await storeQuote({
      key: 'legacy',
      kind: 'quote',
      state: 'draft',
      label: 'Draft',
      input: {},
    });
    expect((await phoneRows())[0]?.key).toBe('legacy');
    expect(d.post).not.toHaveBeenCalled();
  });

  it('rejects stale supplier edits without replacing the newer attachment', async () => {
    device();
    const save = (name: string, expected: string | null) =>
      storeBill(
        'a',
        'purchase_bill',
        { partyName: name },
        {},
        new File([name], name + '.pdf'),
        expected,
      );
    const first = await save('one', null);
    const second = await save('two', first);
    await expect(save('stale', first)).rejects.toThrow('changed');
    const row = (await phoneRows())[0]!;
    expect(billRevision(row)).toBe(second);
    expect(await (await readAttachment(row)).text()).toBe('two');
    await removeReviewed('a');
    await expect(save('discarded', second)).rejects.toThrow('discarded');
    expect(await phoneRows()).toHaveLength(0);
  });
  it('upgrades legacy invoice drafts and rejects a second editor holding the original', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'legacy',
      kind: 'bill',
      state: 'draft',
      label: 'Invoice',
      input: { kind: 'sales_invoice', fields: {}, state: { lines: [1] } },
    };
    d.seed([row]);
    const initial = billRevision(row);
    const save = () =>
      storeBill(
        'legacy',
        'sales_invoice',
        {},
        { lines: [2] },
        undefined,
        initial,
      );
    const version = await save();
    expect(version).not.toBe(initial);
    await expect(save()).rejects.toThrow('changed');
    expect(billRevision((await phoneRows())[0]!)).toBe(version);
  });
  it('keeps edited invoice drafts local when Sync turns on', async () => {
    const d = device();
    await storeBill(
      'a',
      'sales_invoice',
      { partyName: 'Example' },
      { lines: [1] },
    );
    await storeBill(
      'a',
      'sales_invoice',
      { partyName: 'Example' },
      { lines: [2] },
    );
    await storeBill(
      'b',
      'purchase_bill',
      { partyName: 'Supplier' },
      { lines: [3] },
    );
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    const rows = await phoneRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]?.input.state).toEqual({ lines: [2] });
  });
  it('keeps saved-revision measurements as a version-bound draft until explicit Save', async () => {
    const d = device();
    const id = '00000000-0000-4000-8000-000000000009';
    await saveSavedSftDraft(id, 4, 'Saved quote', {
      rows: [{ lengthFeet: '40' }],
    });
    await saveSavedSftDraft(id, 4, 'Saved quote', {
      rows: [{ lengthFeet: '41' }],
    });
    expect(await readSavedSftDraft(id, 4)).toEqual({
      rows: [{ lengthFeet: '41' }],
    });
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect((await phoneRows())[0]).toMatchObject({
      kind: 'sft',
      state: 'draft',
      input: { id, version: 4 },
    });
    d.offline();
    await storeEstimate(id, 'Saved quote', 4, { rows: [{ lengthFeet: '41' }] });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.post.mock.calls[0]![1].body))).toMatchObject({
      kind: 'sft',
      input: { id, version: 4, input: { rows: [{ lengthFeet: '41' }] } },
    });
  });

  it('preserves stale, held and queued saved-revision measurements instead of autosaving over them', async () => {
    const d = device();
    const id = '00000000-0000-4000-8000-000000000009';
    await saveSavedSftDraft(id, 4, 'Saved quote', {
      note: 'Retained old values',
    });
    await expect(readSavedSftDraft(id, 5)).rejects.toThrow(
      'Saved measurements changed',
    );
    await expect(
      saveSavedSftDraft(id, 5, 'New version', { note: 'New values' }),
    ).rejects.toThrow('Saved measurements changed');
    await expect(storeEstimate(id, 'New version', 5, {})).rejects.toThrow(
      'Saved measurements changed',
    );
    expect(await readSavedSftDraft(id, 4)).toEqual({
      note: 'Retained old values',
    });
    await storeEstimate(id, 'Saved quote', 4, { note: 'Approved values' });
    await expect(saveSavedSftDraft(id, 4, 'Autosave', {})).rejects.toThrow(
      'await confirmation',
    );
    const row = (await phoneRows())[0]!;
    d.seed([
      {
        ...row,
        state: 'draft',
        recovery: { handle: 'held', state: 'draft', ambiguous: false },
      },
    ]);
    await expect(readSavedSftDraft(id, 4)).rejects.toThrow(
      'await confirmation',
    );
    expect(d.post).not.toHaveBeenCalled();
  });

  it('coalesces a new BOQ and later autosaves before a single create', async () => {
    const d = device();
    const base = { title: 'Home', projectId: 'p' };
    const { id } = await storeBoq(base);
    await storeBoq({ ...base, id, version: 3, items: [{ name: 'Slab' }] });
    await expect(storeBoq(base)).rejects.toThrow('pending BOQ');
    expect(d.post).not.toHaveBeenCalled();
    d.online();
    await Promise.all([syncEditors(), syncEditors()]);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.post.mock.calls[0]?.[1].body)).input).toEqual({
      ...base,
      items: [{ name: 'Slab' }],
    });
    expect((await phoneRows())[0]?.remote).toBe('boq-server');
  });
  it('uses the original cloud version for subsequent disconnected BOQ edits', async () => {
    device();
    await storeBoq({ id: 'saved', version: 7, title: 'A' });
    await storeBoq({ id: 'saved', version: 8, title: 'B' });
    expect((await phoneRows())[0]?.input).toMatchObject({
      version: 7,
      title: 'B',
    });
  });
  it('creates a quote before attaching the saved floor measurements', async () => {
    const d = device();
    await storeQuote({
      kind: 'quote',
      key: 'temp',
      input: { clientName: 'Demo' },
      label: 'Demo',
      state: 'draft',
    });
    await storeEstimate('temp', 'Demo', 1, { rows: [{ lengthFeet: '40' }] });
    expect(d.post).not.toHaveBeenCalled();
    d.online();
    await syncEditors();
    await syncEditors();
    const posts = d.post.mock.calls.map((call) =>
      JSON.parse(String(call[1].body)),
    );
    expect(posts.map((p) => p.kind)).toEqual(['quote', 'sft']);
    expect(posts[1].input).toMatchObject({
      id: 'revision',
      input: { rows: [{ lengthFeet: '40' }] },
    });
  });
  it('keeps an unconfirmed create for review without submitting a duplicate', async () => {
    const d = device();
    await storeQuote({
      key: 'draft',
      kind: 'quote',
      state: 'pending',
      input: {},
      label: 'Demo',
    });
    d.post.mockRejectedValueOnce(Error('lost reply'));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.state).toBe('review');
  });

  it('shares identical evidence only within the same project and rejects damaged bytes', async () => {
    const d = device(0, true);
    const add = (projectId: string, caption: string, body: string) =>
      saveWork(
        {
          key: crypto.randomUUID(),
          kind: 'site',
          state: 'pending',
          label: 'Photo',
          input: { projectId, operation: 'upload', caption },
        },
        new File([body], 'photo.jpg'),
      );
    await add('a', 'one', 'abc');
    await add('a', 'two', 'abc');
    await add('b', 'one', 'abc');
    await add('a', 'one', 'xyz');
    await expect(add('a', 'one', 'abc')).rejects.toThrow('Already saved');
    const rows = await phoneRows();
    expect(rows).toHaveLength(4);
    expect(d.blocks.size).toBe(3);
    expect(rows[0]!.file!.key).toBe(rows[1]!.file!.key);
    expect(rows[0]!.file!.key).not.toBe(rows[2]!.file!.key);
    expect((await readAttachment(rows[3]!)).size).toBe(3);
    d.blocks.set(rows[0]!.file!.key + ':0', btoa('bad'));
    await expect(readAttachment(rows[0]!)).rejects.toThrow(
      'verification failed',
    );
    expect(d.post).not.toHaveBeenCalled();
  });

  it('resumes a reselected supplier bill after an interrupted staging operation', async () => {
    const d = device(0, true);
    const file = new File([new Uint8Array(400000)], 'bill.pdf');
    await storeBill('bill', 'purchase_bill', {}, {}, file);
    const row = (await phoneRows())[0]!;
    const key = row.file!.key;
    d.seed([]);
    d.blocks.delete(key + ':2');
    d.requests.length = 0;
    await storeBill('bill', 'purchase_bill', {}, {}, file);
    expect(d.requests.filter((r) => r.part).map((r) => r.index)).toEqual([
      0, 2,
    ]);
    expect((await phoneRows())[0]!.file!.key).toBe(key);
    expect((await readAttachment(row)).size).toBe(file.size);
  });

  it('replays only the identical attachment part after a lost local reply', async () => {
    vi.useFakeTimers();
    try {
      for (const lost of [1, 2]) {
        const d = device(lost);
        const form = new FormData();
        form.set('file', new File(['photo'], 'site.jpg'));
        const save = phoneSite('upload', 'siteA', form);
        await vi.advanceTimersByTimeAsync(30001);
        expect(await save).toMatchObject({ onPhone: lost === 1 });
        const parts = d.requests.filter((r) => r.part);
        expect(parts).toHaveLength(2);
        expect(parts[1]).toMatchObject({
          part: parts[0]!.part,
          index: 0,
          data: parts[0]!.data,
          generation: parts[0]!.generation,
        });
        expect(parts[1]!.id).not.toBe(parts[0]!.id);
        expect(d.requests.filter((r) => r.rows)).toHaveLength(
          lost === 1 ? 1 : 0,
        );
        expect(d.post).not.toHaveBeenCalled();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('reconciles a lost curing reply with one lookup and never reposts', async () => {
    const d = device();
    const projectId = crypto.randomUUID();
    await phoneSite('plan', projectId, new FormData());
    const submissionId = (await phoneRows())[0]!.key;
    d.post
      .mockRejectedValueOnce(Error('connection lost'))
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          operation: 'plan',
          projectId,
          submissionId,
          id: crypto.randomUUID(),
        }),
      );
    d.online();
    await syncEditors();
    await syncEditors();
    expect(
      d.post.mock.calls.map(([, r]) => JSON.parse(String(r.body)).kind),
    ).toEqual(['project-curing', 'project-curing-receipt']);
    for (const [, r] of d.post.mock.calls)
      expect(JSON.parse(String(r.body)).submissionId).toBe(submissionId);
    expect((await phoneRows())[0]!.state).toBe('done');
  });

  it('requires a material receipt for the exact work item and every line', async () => {
    for (const variant of [
      'valid',
      'missing',
      'duplicate',
      'wrong target',
      'wrong submission',
    ]) {
      const d = device();
      const projectId = crypto.randomUUID(),
        stageId = crypto.randomUUID(),
        id = crypto.randomUUID();
      const form = new FormData();
      form.set('items', JSON.stringify([{ quantity: '1' }, { quantity: '2' }]));
      await phoneSite('materials', projectId, form, { stageId, index: 1 });
      const submissionId = (await phoneRows())[0]!.key;
      d.post.mockResolvedValueOnce(
        Response.json({
          ok: true,
          operation: 'materials',
          projectId,
          stageId,
          index: variant === 'wrong target' ? 2 : 1,
          submissionId:
            variant === 'wrong submission' ? crypto.randomUUID() : submissionId,
          materialIds:
            variant === 'missing'
              ? [id]
              : [id, variant === 'duplicate' ? id : crypto.randomUUID()],
        }),
      );
      d.online();
      await syncEditors();
      expect(JSON.parse(String(d.post.mock.calls[0]![1].body)).kind).toBe(
        'project-material-request',
      );
      expect((await phoneRows())[0]!.state).toBe(
        variant === 'valid' ? 'done' : 'review',
      );
    }
  });

  it('keeps an unconfirmed curing photograph without a receipt-only retry', async () => {
    const d = device();
    const form = new FormData();
    form.set('file', new File(['proof'], 'photo.jpg'));
    await phoneSite('curing', crypto.randomUUID(), form);
    d.post.mockRejectedValueOnce(Error('response lost'));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    const row = (await phoneRows())[0]!;
    expect(row.state).toBe('review');
    expect(await (await readAttachment(row)).text()).toBe('proof');
  });

  it('restores multi-part evidence locally and removes the attachment after confirmation', async () => {
    const d = device();
    const form = new FormData();
    const bytes = Uint8Array.from({ length: 400000 }, (_, i) => i % 251);
    form.set('file', new File([bytes], 'site.jpg', { type: 'image/jpeg' }));
    form.set('caption', 'Footing');
    expect(await phoneSite('upload', 'siteA', form)).toMatchObject({
      onPhone: true,
    });
    const row = (await phoneRows())[0]!;
    expect(
      Buffer.compare(
        Buffer.from(await (await readAttachment(row)).arrayBuffer()),
        bytes,
      ),
    ).toBe(0);
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockResolvedValueOnce(Response.json({ ok: true }));
    d.online();
    await syncEditors();
    const body = d.post.mock.calls[0]![1].body as FormData;
    expect(JSON.parse(String(body.get('envelope')))).toMatchObject({
      owner: 'account',
      kind: 'site',
      input: {
        operation: 'upload',
        projectId: 'siteA',
        values: { caption: 'Footing' },
      },
    });
    expect((body.get('file') as File).size).toBe(bytes.length);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[0]?.file).toBeUndefined();
  });
  it('claims a confirmed attendance draft once after reconnect', async () => {
    const d = device();
    const session = attendanceSession('one');
    const values = {
      employeeId: 'one',
      date: '2026-12-20',
      status: 'present' as const,
      notes: 'Site A',
    };
    const first = await session.save(values, '');
    const changed = { ...values, notes: 'Edited' };
    await expect(session.queue(changed, first.token)).rejects.toThrow();
    await session.queue(values, first.token);
    await expect(session.queue(values, first.token)).rejects.toThrow();
    expect(await phoneRows()).toMatchObject([{ state: 'pending' }]);
    d.online();
    d.post.mockRejectedValueOnce(Error('connection lost'));
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(await phoneRows()).toMatchObject([{ state: 'review' }]);
  });
  it('isolates attendance drafts and rejects stale or duplicate writes', async () => {
    const d = device();
    const session = attendanceSession('one');
    const values = {
      employeeId: 'one',
      date: '2026-12-20',
      status: 'present' as const,
      notes: 'Site A',
    };
    const first = await session.save(values, '');
    const reopened = attendanceSession('one');
    expect(await reopened.read()).toHaveLength(1);
    expect(await attendanceSession('two').read()).toEqual([]);
    await expect(reopened.save(values, '')).rejects.toThrow();
    await reopened.save({ ...values, notes: 'Updated' }, first.token);
    await expect(session.save(values, first.token)).rejects.toThrow();
    d.online();
    await expect(submitDraft(first.rows[0]!.key)).rejects.toThrow('attendance');
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(await reopened.read()).toMatchObject([
      { state: 'draft', input: { notes: 'Updated' } },
    ]);
  });
  it('retains earlier workflow preparation and rejects generic replacement or publication', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'workflow',
      kind: 'workflow',
      state: 'draft',
      label: 'Payment stages',
      input: { industry: 'construction', rows: [], localPreparation: true },
    };
    await expect(saveWork(row)).rejects.toThrow('retained Settings editor');
    expect(await phoneRows()).toEqual([]);
    d.seed([row]);
    d.online();
    await expect(submitDraft(row.key)).rejects.toThrow('review only');
    await syncEditors();
    expect(await phoneRows()).toMatchObject([{ state: 'draft' }]);
    await expect(removeReviewed(row.key)).rejects.toThrow();
    expect((await phoneRows())[0]!.input).toEqual(row.input);
    d.seed([{ ...row, state: 'pending' }]);
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(await phoneRows()).toMatchObject([{ state: 'pending' }]);
  });

  it('requires native connectivity and preserves legacy permission drafts for dedicated review', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'original-permission',
      kind: 'site',
      state: 'draft',
      label: 'Ordering permission',
      input: {
        operation: 'material_permission',
        projectId: 'siteA',
        values: {
          user_id: '22222222-2222-4222-8222-222222222222',
          allowed: 'false',
        },
      },
    };
    d.seed([row]);
    const key = row.key;
    for (const connected of [undefined, false]) {
      d.bundled(connected);
      await expect(submitDraft(key)).rejects.toThrow('Turn on Sync');
      expect(await phoneRows()).toMatchObject([{ state: 'draft' }]);
    }
    for (const capability of [0, 1]) {
      d.bundled(true, capability);
      await expect(submitDraft(key)).rejects.toThrow(
        'retained procurement command',
      );
      expect(await phoneRows()).toEqual([row]);
    }
    expect(d.post).not.toHaveBeenCalled();
  });

  it('holds earlier order amount drafts for dedicated material review', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'original-amount',
      kind: 'site',
      state: 'draft',
      label: 'Order amount',
      input: {
        operation: 'order_amount',
        projectId: 'siteA',
        material_id: 'material',
        order_amount: ' 00500.25 ',
      },
    };
    d.seed([row]);
    d.bundled(true);
    await expect(submitDraft(row.key)).rejects.toThrow(
      'retained material command',
    );
    await expect(saveWork({ ...row, key: 'replacement' })).rejects.toThrow(
      'retained material command',
    );
    await syncEditors();
    expect(await phoneRows()).toEqual([row]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('binds a hosted generic draft submission to the displayed original input and unique key', async () => {
    const d = device();
    const row: PhoneRow = {
      key: 'reviewed-catalog',
      kind: 'record',
      state: 'draft',
      label: 'Catalog draft',
      input: { section: 'catalog', name: 'Original' },
    };
    d.online();
    d.seed([row, structuredClone(row)]);
    await expect(submitDraft(row.key, draftReview(row))).rejects.toThrow(
      'review before submitting',
    );
    d.seed([row]);
    await expect(
      submitDraft(
        row.key,
        draftReview({ ...row, input: { section: 'catalog', name: 'Changed' } }),
      ),
    ).rejects.toThrow('review before submitting');
    expect(d.post).not.toHaveBeenCalled();
    expect(await phoneRows()).toEqual([row]);
    await submitDraft(row.key, draftReview(row));
    expect(d.post).toHaveBeenCalledOnce();
  });

  it('requires the retained ordering editor before creating a new permission command', async () => {
    const d = device();
    d.bundled(true);
    const form = new FormData();
    form.set('user_id', '22222222-2222-4222-8222-222222222222');
    form.set('allowed', 'false');
    const result = await phoneSite('material_permission', 'siteA', form);
    expect(result).toMatchObject({ saved: false, onPhone: false, ok: false });
    expect(result?.message).toMatch(/retained procurement editor/);
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('keeps receipt preparation out of the generic submit queue', async () => {
    const d = device();
    await saveWork({
      kind: 'finance',
      state: 'draft',
      key: 'receipt',
      input: { action: 'receipt_draft', contract_id: 'test' },
      label: 'Receipt',
    });
    d.online();
    await expect(submitDraft('receipt')).rejects.toThrow('Review this receipt');
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(await phoneRows()).toMatchObject([{ state: 'draft' }]);
  });
  it('holds finance and sign-off drafts for confirmation and never repeats an uncertain submission', async () => {
    const d = device();
    await saveWork({
      kind: 'finance',
      state: 'draft',
      key: 'f',
      input: { action: 'contract_status' },
      label: 'Contract',
    });
    await phoneSite('client_approve', 'siteA', new FormData());
    await expect(submitDraft('f')).rejects.toThrow();
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockRejectedValueOnce(Error('connection lost'));
    await submitDraft('f');
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'review',
      'draft',
    ]);
  });
  it('blocks dependent changes on one site after an interrupted response while syncing another site', async () => {
    const d = device();
    for (const [id, note] of [
      ['first', 'a'],
      ['first', 'b'],
      ['second', 'c'],
    ] as const) {
      const form = new FormData();
      form.set('notes', note);
      await phoneSite('gate_add', id, form);
    }
    d.post.mockRejectedValueOnce(Error('lost reply'));
    d.online();
    await syncEditors();
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'review',
      'pending',
      'done',
    ]);
  });
  it('queues an attachment for one conversation and checks both scoped requests', async () => {
    const d = device();
    const message = { connectionId: 'line', to: 'person', caption: 'Estimate' };
    await saveWork(
      {
        kind: 'media',
        state: 'pending',
        key: crypto.randomUUID(),
        label: 'Attachment',
        input: message,
      },
      new File(['document'], 'estimate.pdf', { type: 'application/pdf' }),
    );
    expect(d.post).not.toHaveBeenCalled();
    d.post
      .mockResolvedValueOnce(
        Response.json({
          mediaId: 'file',
          mediaType: 'document',
          fileName: 'estimate.pdf',
        }),
      )
      .mockResolvedValueOnce(Response.json({ sent: true }));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post.mock.calls.map((c) => c[0])).toEqual([
      '/api/whatsapp/media',
      '/api/whatsapp/messages',
    ]);
    for (const [, req] of d.post.mock.calls)
      expect(new Headers(req.headers).get('X-Workspace-Scope')).toBe('account');
    expect(JSON.parse(String(d.post.mock.calls[1]![1].body))).toMatchObject({
      ...message,
      mediaId: 'file',
      filename: 'estimate.pdf',
    });
    expect((await phoneRows())[0]?.state).toBe('done');
  });
  it('does not send a file to another workspace if the active user changes after upload', async () => {
    const d = device();
    await saveWork(
      {
        kind: 'media',
        state: 'pending',
        key: crypto.randomUUID(),
        label: 'Photo',
        input: { connectionId: 'line', to: 'person' },
      },
      new File(['photo'], 'photo.jpg'),
    );
    d.post.mockImplementationOnce(async () => {
      vi.stubGlobal('document', {
        querySelector: () => ({ dataset: { editorOwner: 'different' } }),
      });
      return Response.json({ mediaId: 'file', mediaType: 'image' });
    });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
  });
  it('retains the last supplier bill attachment without issuing it', async () => {
    const d = device();
    for (const name of ['one.pdf', 'two.pdf'])
      await storeBill('bill', 'purchase_bill', {}, {}, new File([name], name));
    expect(await (await readAttachment((await phoneRows())[0]!)).text()).toBe(
      'two.pdf',
    );
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
  });
  it('coalesces cutlist edits while retaining the original cloud version', async () => {
    const d = device();
    await storeCutlist('c', { projectName: 'Kitchen' }, 4);
    await storeCutlist('c', { projectName: 'Kitchen updated' }, 5);
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(String(d.post.mock.calls[0]![1].body)).input,
    ).toMatchObject({
      id: 'c',
      version: 4,
      document: { projectName: 'Kitchen updated' },
    });
  });

  it('keeps stock, catalog, branding, lead details and proof decisions local until individually submitted', async () => {
    const d = device();
    for (const section of ['operations', 'catalog'] as const)
      await stageRecord(section, section, { action: 'saved' });
    const legacyBranding: PhoneRow = {
      key: 'earlier-branding',
      kind: 'record',
      state: 'draft',
      label: 'Original branding',
      input: { section: 'branding', values: { name: ' Original company ' } },
    };
    d.seed([...(await phoneRows()), legacyBranding]);
    expect(
      await stageRecord('branding', 'branding', { action: 'saved' }),
    ).toContain('retained Settings editor');
    for (const section of ['lead', 'proof'] as const)
      await stageRecord(section, section, { action: 'saved' });
    d.online();
    await syncEditors();
    const rows = await phoneRows();
    expect(rows).toHaveLength(5);
    expect(d.post).not.toHaveBeenCalled();
    await expect(submitDraft(legacyBranding.key)).rejects.toThrow(
      'retained settings',
    );
    expect((await phoneRows())[2]!.input).toEqual(legacyBranding.input);
    await submitDraft(rows[0]!.key);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(d.post.mock.calls[0]![1].body))).toMatchObject({
      kind: 'record',
      input: { section: 'operations', values: { action: 'saved' } },
    });
    expect((await phoneRows()).map((r) => r.state)).toEqual([
      'done',
      'draft',
      'draft',
      'draft',
      'draft',
    ]);
  });
});

describe('independent saved quotation sections', () => {
  const id = '00000000-0000-4000-8000-000000000009';

  it('serializes interleaved section saves without queuing either unfinished form', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    const payments = await openQuotationDraft(id, 3, 'payments');
    await Promise.all([
      terms.save(sectionValues('terms', 'Warranty draft')),
      payments.save(sectionValues('payments', 'Advance draft')),
      terms.save(sectionValues('terms', 'Newer warranty draft')),
    ]);
    expect(terms.view.values).toEqual(
      sectionValues('terms', 'Newer warranty draft'),
    );
    expect(payments.view.values).toEqual(
      sectionValues('payments', 'Advance draft'),
    );
    expect(d.entry(id, 'payments').values).toEqual(
      sectionValues('payments', 'Advance draft'),
    );
    expect(await phoneRows()).toEqual([]);
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
  });

  it('never adopts another mounted form token from an inspection or generic read', async () => {
    const d = sectionDevice();
    const older = await openQuotationDraft(id, 3, 'terms');
    const newer = await openQuotationDraft(id, 3, 'terms');
    await newer.save(sectionValues('terms', 'Kept newer text'));
    await phoneRows();
    await older.history();
    await expect(
      older.save(sectionValues('terms', 'Late old form')),
    ).rejects.toThrow('reviewed section changed');
    await expect(older.submit()).rejects.toThrow('reviewed section changed');
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Kept newer text'),
    );
    expect(await phoneRows()).toEqual([]);
  });

  it('preserves prior text on version, capability, owner and generation changes', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    await terms.save(sectionValues('terms', 'Original version'));
    d.freshVersion(4);
    const current = await openQuotationDraft(id, 4, 'terms');
    expect(current.view.conflict).toBe(true);
    expect(current.view.values).toEqual(
      sectionValues('terms', 'Original version'),
    );
    await expect(
      current.save(sectionValues('terms', 'Implicit rebase')),
    ).rejects.toThrow();
    await expect(
      current.startCurrent(sectionValues('terms', 'Discard unsent')),
    ).rejects.toThrow('acknowledged copy');
    d.freshVersion(3);
    d.loseCapability();
    await expect(
      terms.save(sectionValues('terms', 'Lost discount access')),
    ).rejects.toThrow();
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Original version'),
    );
    vi.stubGlobal('document', {
      querySelector: () => ({ dataset: { editorOwner: 'other-account' } }),
    });
    await expect(
      terms.save(sectionValues('terms', 'Other owner')),
    ).rejects.toThrow('account changed');
    expect(d.post).not.toHaveBeenCalled();
  });

  it('rejects changed generations and missing native capability without a generic fallback', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    await terms.save(sectionValues('terms', 'Retain this generation'));
    d.changeBeforeWrite();
    await expect(
      terms.save(sectionValues('terms', 'Unconfirmed generation')),
    ).rejects.toThrow('Workspace changed');
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Retain this generation'),
    );
    const legacy = device();
    await expect(openQuotationDraft(id, 3, 'terms')).rejects.toThrow(
      'Update the Android app',
    );
    expect(legacy.requests.some((request) => request.rows)).toBe(false);
    expect(legacy.post).not.toHaveBeenCalled();
  });

  it('uses one stable submission identity on a lost acknowledgement while preserving a second section', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    const payments = await openQuotationDraft(id, 3, 'payments');
    await terms.save(sectionValues('terms', 'Agreed terms'));
    await payments.save(sectionValues('payments', 'Unsubmitted payment plan'));
    d.loseSubmissionReply();
    await expect(terms.submit()).rejects.toThrow('acknowledgement interrupted');
    await terms.submit();
    const submitted = d.quotation.mock.calls
      .map(([request]) => request)
      .filter((request) => request.action === 'submit');
    expect(submitted).toHaveLength(2);
    expect(submitted[0]!.submission).toBe(submitted[1]!.submission);
    expect(await phoneRows()).toHaveLength(1);
    expect(terms.view.status).toBe('pending');
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Agreed terms'),
    );
    expect(d.entry(id, 'payments').values).toEqual(
      sectionValues('payments', 'Unsubmitted payment plan'),
    );
    await expect(
      terms.startCurrent(sectionValues('terms', 'Overwrite pending')),
    ).rejects.toThrow();
    await payments.submit();
    const rows = await phoneRows();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.key)).size).toBe(2);
    expect(d.requests.some((request) => request.rows)).toBe(false);
    expect(d.post).not.toHaveBeenCalled();
  });

  it('uses dedicated claims and keeps uncertain delivery in review without another POST', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    await terms.save(sectionValues('terms', 'Original server-bound values'));
    await terms.submit();
    d.post.mockImplementation(async () => {
      throw Error('Connection ended after send');
    });
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect(d.conditions.mock.calls.map(([request]) => request.action)).toEqual([
      'claim',
      'resolve',
    ]);
    expect((await phoneRows())[0]?.state).toBe('review');
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Original server-bound values'),
    );
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('archives acknowledged inputs before an explicit new current-version form and keeps the other section', async () => {
    const d = sectionDevice();
    const terms = await openQuotationDraft(id, 3, 'terms');
    const payments = await openQuotationDraft(id, 3, 'payments');
    await terms.save(sectionValues('terms', 'First submitted terms'));
    await payments.save(sectionValues('payments', 'Keep unfinished payments'));
    await terms.submit();
    d.post.mockImplementation(async (_path, request) => {
      const body = JSON.parse(String(request.body));
      return Response.json({
        ok: true,
        id: body.input.id,
        version: body.input.version + 1,
      });
    });
    d.online();
    await syncEditors();
    expect((await phoneRows())[0]?.state).toBe('done');
    expect(d.entry(id, 'terms').version).toBe(3);
    d.freshVersion(4);
    const reopened = await openQuotationDraft(id, 4, 'terms');
    expect(reopened.view).toMatchObject({
      status: 'done',
      conflict: true,
      version: 3,
      currentVersion: 4,
    });
    await reopened.startCurrent(
      sectionValues('terms', 'Fresh server initial terms'),
    );
    expect(reopened.view).toMatchObject({
      status: 'draft',
      conflict: false,
      version: 4,
    });
    const history = await reopened.history();
    expect(history.items[0]?.values).toEqual(
      sectionValues('terms', 'First submitted terms'),
    );
    expect(d.entry(id, 'payments').values).toEqual(
      sectionValues('payments', 'Keep unfinished payments'),
    );
    await reopened.save(sectionValues('terms', 'Second explicit edit'));
    await reopened.submit();
    expect((await phoneRows()).map((row) => row.input.version)).toEqual([3, 4]);
    expect(d.post).toHaveBeenCalledTimes(1);
  });

  it('keeps custom and interior inputs durable when native lacks the new action capability', async () => {
    const d = sectionDevice();
    d.denyNewActions();
    const custom = await openQuotationDraft(id, 3, 'custom-pricing');
    const interior = await openQuotationDraft(id, 3, 'interior');
    await custom.save({
      form: { area: '1200', chosen: { cement: 'saved-brand' } },
    });
    await interior.save({
      form: { entry: { room: 'Kitchen', rate: '200' }, packageId: 'custom' },
    });
    await expect(custom.submit()).rejects.toThrow('unfinished inputs');
    await expect(interior.submit()).rejects.toThrow('unfinished inputs');
    expect(
      (await openQuotationDraft(id, 3, 'custom-pricing')).view.values,
    ).toEqual(custom.view.values);
    expect((await openQuotationDraft(id, 3, 'interior')).view.values).toEqual(
      interior.view.values,
    );
    d.revoke();
    await expect(
      interior.save({ form: { entry: { room: 'Overwrite' } } }),
    ).rejects.toThrow('editing access');
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });

  it.each([
    [
      'custom-pricing',
      'custom-brand',
      { area: '1200', chosen: { cement: 'brand-id' } },
    ],
    [
      'interior',
      'interior-line',
      {
        packageId: 'custom',
        packageQuantity: '2',
        entry: {
          room: 'Kitchen',
          item: 'Wardrobe',
          length: '10',
          width: '4',
          rate: '200',
          remarks: 'Retained',
        },
      },
    ],
    [
      'interior',
      'interior-package',
      {
        packageId: 'package-id',
        packageQuantity: '2',
        entry: { room: 'Keep inactive manual form', rate: '200' },
      },
    ],
  ] as const)(
    'submits %s as a fixed %s command without sending a caller payload or clearing raw form',
    async (section, kind, form) => {
      const d = sectionDevice();
      const session = await openQuotationDraft(id, 3, section);
      const values = { form: structuredClone(form) };
      await session.save(values);
      expect(await phoneRows()).toEqual([]);
      await session.submit();
      const request = d.quotation.mock.calls
        .map(([command]) => command)
        .find((command) => command.action === 'submit')!;
      expect(request).not.toHaveProperty('input');
      expect(request).not.toHaveProperty('values');
      expect(request).not.toHaveProperty('kind');
      const pending = (await phoneRows())[0]!;
      expect(pending.kind).toBe(kind);
      expect(d.entry(id, section).values).toEqual(values);
      expect(d.post).not.toHaveBeenCalled();
      d.post.mockImplementation(async (_path, request) => {
        const body = JSON.parse(String(request.body));
        expect(body.kind).toBe(kind);
        expect(body.input).toEqual(pending.input);
        return Response.json({ ok: true, id, version: 4 });
      });
      d.online();
      await syncEditors();
      expect((await phoneRows())[0]).toMatchObject({
        kind,
        state: 'done',
        input: pending.input,
      });
      expect(d.entry(id, section).values).toEqual(values);
      expect(
        d.requests
          .filter((request) => request.quotationCommand)
          .map(
            (request) =>
              (request.quotationCommand as { action: string }).action,
          ),
      ).toEqual(['claim', 'resolve']);
      expect(
        d.requests.some((request) => request.rows || request.conditionsCommand),
      ).toBe(false);
      d.freshVersion(4);
      const next = await openQuotationDraft(id, 4, section);
      await next.startCurrent({
        form: { ...structuredClone(form), reviewed: true },
      });
      expect((await next.history()).items[0]?.values).toEqual(values);
      expect(d.post).toHaveBeenCalledTimes(1);
    },
  );

  it('holds another quotation section after an uncertain new action without automatic replay', async () => {
    const d = sectionDevice();
    const custom = await openQuotationDraft(id, 3, 'custom-pricing');
    const terms = await openQuotationDraft(id, 3, 'terms');
    await custom.save({
      form: { area: '100', chosen: { cement: 'brand-id' } },
    });
    await terms.save(sectionValues('terms', 'Keep other section'));
    await custom.submit();
    await terms.submit();
    d.post.mockImplementation(async () => {
      throw Error('Response lost');
    });
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows()).map((row) => [row.kind, row.state])).toEqual([
      ['custom-brand', 'review'],
      ['conditions', 'pending'],
    ]);
    expect(d.entry(id, 'terms').values).toEqual(
      sectionValues('terms', 'Keep other section'),
    );
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });

  it('does not fall back to generic transmission when the new native command bridge is missing', async () => {
    const d = sectionDevice();
    const custom = await openQuotationDraft(id, 3, 'custom-pricing');
    await custom.save({
      form: { area: '100', chosen: { cement: 'brand-id' } },
    });
    await custom.submit();
    d.conditions.mockReturnValue({});
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect((await phoneRows())[0]?.state).toBe('pending');
    expect(
      d.requests.some((request) => request.rows || request.conditionsCommand),
    ).toBe(false);
  });
});

describe('independent milestone drafts', () => {
  it('saves raw fields independently by target and rejects another mounted token without creating commands', async () => {
    const d = operationDevice();
    const first = await openOperationDraft('first', 3);
    const stale = await openOperationDraft('first', 3);
    const other = await openOperationDraft('other', 3);
    await first.save(operationValues('First target', '33.'));
    await other.save(operationValues('Other target', ''));
    await expect(
      stale.save(operationValues('Stale overwrite')),
    ).rejects.toThrow('changed');
    expect((await openOperationDraft('first', 3)).view.values).toEqual(
      operationValues('First target', '33.'),
    );
    expect((await openOperationDraft('other', 3)).view.values).toEqual(
      operationValues('Other target', ''),
    );
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('uses a stable submission UUID across an interrupted local acknowledgement and sends only through native claim', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('first', 3);
    await session.save(operationValues());
    d.loseSubmissionReply();
    await expect(session.submit()).rejects.toThrow('interrupted');
    await session.submit();
    expect(await phoneRows()).toHaveLength(1);
    const submissions = d.requests
      .map(
        (request) =>
          request.operationDraft as Record<string, unknown> | undefined,
      )
      .filter((value) => value?.action === 'submit');
    expect(submissions[0]?.submission).toBe(submissions[1]?.submission);
    expect(submissions[0]).not.toHaveProperty('input');
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockImplementation(async (_path, request) => {
      expect(d.operationCommand.mock.calls[0]?.[0].action).toBe('claim');
      const sent = JSON.parse(String(request.body));
      expect(sent).toEqual({
        owner: 'account',
        kind: 'operation',
        input: {
          action: 'milestone_progress',
          input: {
            id: 'first',
            version: 3,
            status: 'in_progress',
            completion_percentage: '33.25',
            reason: 'Awaiting inspection',
          },
        },
      });
      return Response.json({
        ok: true,
        id: 'first',
        entity: 'project_milestones',
        version: 4,
      });
    });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[0]?.input).toEqual({
      action: 'milestone_progress',
      input: {
        id: 'first',
        version: 3,
        status: 'in_progress',
        completion_percentage: '33.25',
        reason: 'Awaiting inspection',
      },
    });
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
  });
  it('retains a lost receipt for review and never retries or discards its operation', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('first', 3);
    await session.save(operationValues());
    await session.submit();
    d.post.mockRejectedValueOnce(Error('Lost reply'));
    d.online();
    await syncEditors();
    await syncEditors();
    const row = (await phoneRows())[0]!;
    expect(row.state).toBe('review');
    expect(d.post).toHaveBeenCalledTimes(1);
    await expect(removeReviewed(row.key)).rejects.toThrow('remain saved');
    const held = await openOperationDraft('first', 3);
    expect(held.view.values).toEqual(operationValues());
    await expect(held.submit()).rejects.toThrow('review');
  });
  it('requires a fresh reopen and explicit archive before repeating an acknowledged edit', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('first', 3);
    await session.save(operationValues());
    await session.submit();
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'first',
        entity: 'project_milestones',
        version: 4,
      }),
    );
    d.online();
    await syncEditors();
    d.freshVersion(4);
    const current = await openOperationDraft('first', 4);
    expect(current.view.status).toBe('done');
    expect(current.view.conflict).toBe(true);
    await current.startCurrent(operationValues('Current server form', '40'));
    expect(current.view).toMatchObject({
      status: 'draft',
      version: 4,
      currentVersion: 4,
      conflict: false,
    });
    expect((await current.history()).items[0]?.values).toEqual(
      operationValues(),
    );
    await current.save(operationValues('Second edit', '45'));
    await current.submit();
    expect(await phoneRows()).toHaveLength(2);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[1]?.input).toMatchObject({
      input: { version: 4, reason: 'Second edit' },
    });
  });
  it('does not offer or send restart when an acknowledged draft has a legacy hold or no capability flag', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('first', 3);
    await session.save(operationValues());
    await session.submit();
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'first',
        entity: 'project_milestones',
        version: 4,
      }),
    );
    d.online();
    await syncEditors();
    d.freshVersion(4);
    d.legacyHold();
    const held = await openOperationDraft('first', 4);
    expect(held.view).toMatchObject({
      status: 'done',
      conflict: true,
      currentVersion: 4,
      canStartCurrent: false,
    });
    await expect(
      held.startCurrent(operationValues('Replacement')),
    ).rejects.toThrow('acknowledged');
    expect(
      d.requests.some(
        (request) =>
          (request.operationDraft as { action?: string } | undefined)
            ?.action === 'start',
      ),
    ).toBe(false);
    expect(held.view.values).toEqual(operationValues());
    const older = device();
    older.operationDraft.mockReturnValue({
      supported: true,
      token: 'older-token',
      version: 3,
      currentVersion: 4,
      values: operationValues(),
      status: 'done',
      conflict: true,
      message: '',
    });
    const missing = await openOperationDraft('first', 4);
    expect(missing.view.canStartCurrent).toBe(false);
    await expect(missing.startCurrent(operationValues())).rejects.toThrow(
      'acknowledged',
    );
    expect(older.operationDraft).toHaveBeenCalledTimes(1);
  });
  it('blocks permission, generation and owner changes while preserving the prior draft', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('first', 3);
    await session.save(operationValues());
    d.loseCapability();
    await expect(session.save(operationValues('Overwrite'))).rejects.toThrow(
      'changed',
    );
    expect((await openOperationDraft('first', 3)).view.values).toEqual(
      operationValues(),
    );
    d.revoke();
    await expect(openOperationDraft('first', 3)).rejects.toThrow('access');
    const next = operationDevice();
    const mounted = await openOperationDraft('first', 3);
    next.changeBeforeWrite();
    await expect(mounted.save(operationValues())).rejects.toThrow(
      'Workspace changed',
    );
    vi.stubGlobal('document', {
      querySelector: () => ({ dataset: { editorOwner: 'another-account' } }),
    });
    await expect(mounted.save(operationValues())).rejects.toThrow(
      'account changed',
    );
    expect(next.post).not.toHaveBeenCalled();
  });
  it('exposes stale-version text for comparison without advancing its token or version', async () => {
    const d = operationDevice();
    const mounted = await openOperationDraft('first', 3);
    await mounted.save(operationValues());
    d.freshVersion(4);
    const current = await openOperationDraft('first', 4);
    expect(current.view).toMatchObject({
      conflict: true,
      version: 3,
      currentVersion: 4,
      values: operationValues(),
    });
    await expect(current.save(operationValues('Overwrite'))).rejects.toThrow(
      'review',
    );
    await expect(current.startCurrent(operationValues())).rejects.toThrow(
      'acknowledged',
    );
    await mounted.history();
    await expect(
      mounted.save(operationValues('Stale mounted')),
    ).rejects.toThrow('changed');
    expect(d.entries.get('first')?.values).toEqual(operationValues());
  });
  it('does not fall back to unrestricted rows on an older bridge or a missing dedicated claim', async () => {
    const d = device();
    await expect(openOperationDraft('first', 3)).rejects.toThrow(
      'Update the Android app',
    );
    d.seed([
      {
        key: 'pending',
        kind: 'operation',
        state: 'pending',
        label: 'Milestone',
        input: {
          action: 'milestone_progress',
          input: { id: 'first', version: 3 },
        },
      },
    ]);
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
    await expect(
      openOperationDraft('first', Number.MAX_SAFE_INTEGER),
    ).rejects.toThrow('Reopen');
  });
});

describe('independent task site-note drafts', () => {
  const note = (text = '  Delivery checked on site.\n') => ({
    form: { note: text },
  });
  it('pins the action on every exchange and keeps an unfinished note separate from the same milestone id', async () => {
    const d = operationDevice();
    const milestone = await openOperationDraft('same-id', 3);
    const session = await openOperationDraft('same-id', 3, 'site_note');
    const stale = await openOperationDraft('same-id', 3, 'site_note');
    await milestone.save(operationValues('Milestone remains separate'));
    await session.save(note(''));
    await expect(session.submit()).rejects.toThrow('Write a site note');
    expect(await phoneRows()).toEqual([]);
    await session.save(note());
    await expect(stale.save(note('Old mounted text'))).rejects.toThrow(
      'changed',
    );
    expect((await openOperationDraft('same-id', 3)).view.values).toEqual(
      operationValues('Milestone remains separate'),
    );
    expect(
      (await openOperationDraft('same-id', 3, 'site_note')).view.values,
    ).toEqual(note());
    await session.history();
    const commands = d.operationDraft.mock.calls.map(([command]) => command);
    expect(
      commands
        .filter((command) => command.operation === 'site_note')
        .map((command) => command.action),
    ).toContain('history');
    expect(
      commands
        .filter(
          (command) =>
            command.action === 'save' &&
            (command.values as { form?: { note?: string } })?.form?.note !==
              undefined,
        )
        .every((command) => command.operation === 'site_note'),
    ).toBe(true);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('keeps note whitespace and one submission id through a lost local reply, then uses the exact task receipt', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    d.loseSubmissionReply();
    await expect(session.submit()).rejects.toThrow('interrupted');
    await session.submit();
    expect(await phoneRows()).toHaveLength(1);
    const commands = d.operationDraft.mock.calls
      .map(([command]) => command)
      .filter((command) => command.action === 'submit');
    expect(commands[0]?.submission).toBe(commands[1]?.submission);
    expect(
      commands.every(
        (command) => command.operation === 'site_note' && !('input' in command),
      ),
    ).toBe(true);
    d.post.mockImplementationOnce(async (_path, request) => {
      expect(d.operationCommand.mock.calls[0]?.[0].action).toBe('claim');
      expect(JSON.parse(String(request.body))).toEqual({
        owner: 'account',
        kind: 'operation',
        input: {
          action: 'site_note',
          input: { id: 'task', version: 3, note: note().form.note },
        },
      });
      return Response.json({
        ok: true,
        id: 'task',
        entity: 'project_tasks',
        version: 4,
      });
    });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toMatchObject({
      state: 'done',
      input: {
        action: 'site_note',
        input: { version: 3, note: note().form.note },
      },
    });
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
  });
  it('holds a note on a milestone receipt and never replays the uncertain task command', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    await session.submit();
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'task',
        entity: 'project_milestones',
        version: 4,
      }),
    );
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.state).toBe('review');
    const held = await openOperationDraft('task', 3, 'site_note');
    expect(held.view.values).toEqual(note());
    await expect(held.submit()).rejects.toThrow('review');
    await expect(held.startCurrent(note('Replacement'))).rejects.toThrow(
      'acknowledged',
    );
  });
  it('holds a same-task dependency command but does not confuse the same UUID in another entity', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    await session.submit();
    const pending = (await phoneRows())[0]!;
    const older: PhoneRow = {
      key: 'older',
      kind: 'record',
      state: 'review',
      label: 'Dependency',
      input: {
        section: 'operations',
        values: { action: 'dependency_add', input: { id: 'task' } },
      },
    };
    d.seed([pending, older]);
    d.online();
    await syncEditors();
    expect(d.operationCommand).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
    d.seed([
      pending,
      {
        ...older,
        input: {
          section: 'operations',
          values: { action: 'milestone_progress', input: { id: 'task' } },
        },
      },
    ]);
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'task',
        entity: 'project_tasks',
        version: 4,
      }),
    );
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.state).toBe('done');
  });
  it('archives an acknowledged note only after a current reopen and keeps the milestone draft untouched', async () => {
    const d = operationDevice();
    const milestone = await openOperationDraft('task', 3);
    await milestone.save(operationValues('Keep milestone text'));
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    await session.submit();
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'task',
        entity: 'project_tasks',
        version: 4,
      }),
    );
    d.online();
    await syncEditors();
    d.freshVersion(4);
    const current = await openOperationDraft('task', 4, 'site_note');
    expect(current.view.canStartCurrent).toBe(true);
    await current.startCurrent(note(''));
    expect((await current.history()).items[0]?.values).toEqual(note());
    await current.save(note('Second note'));
    await current.submit();
    expect((await phoneRows())[1]?.input).toEqual({
      action: 'site_note',
      input: { id: 'task', version: 4, note: 'Second note' },
    });
    expect(d.entries.get('task')?.values).toEqual(
      operationValues('Keep milestone text'),
    );
    const start = d.operationDraft.mock.calls
      .map(([command]) => command)
      .find((command) => command.action === 'start');
    expect(start?.operation).toBe('site_note');
  });
  it('keeps prior note text when plan eligibility changes without a task version change', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    d.loseCapability();
    await expect(session.save(note('Overwrite'))).rejects.toThrow('changed');
    const held = await openOperationDraft('task', 3, 'site_note');
    expect(held.view).toMatchObject({
      version: 3,
      currentVersion: 3,
      conflict: true,
      values: note(),
    });
    await expect(held.submit()).rejects.toThrow('review');
    const count = d.operationDraft.mock.calls.length;
    await expect(
      openOperationDraft('task', 3, 'dependency_add' as OperationDraftAction),
    ).rejects.toThrow('Reopen');
    expect(d.operationDraft).toHaveBeenCalledTimes(count);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('rejects a claimed row that changes the pinned action before any HTTP call', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'site_note');
    await session.save(note());
    await session.submit();
    const original = (await phoneRows())[0]!;
    d.operationCommand.mockReturnValue({
      claim: 'wrong',
      row: {
        ...original,
        state: 'sending',
        input: {
          action: 'milestone_progress',
          input: { id: 'task', version: 3 },
        },
      },
    });
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
  });
});

describe('task progress draft transport', () => {
  const task = (
    status = 'in_progress',
    percentage = '0033.25',
    reason = '',
  ) => ({ form: { status, completion_percentage: percentage, reason } });
  it('pins task_progress and submits every raw field through the dedicated claim without normalizing completion', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'task_progress');
    await session.save(task('blocked', '0100.00', ''));
    await session.submit();
    expect(d.post).not.toHaveBeenCalled();
    d.post.mockImplementationOnce(async (_path, request) => {
      expect(d.operationCommand.mock.calls[0]?.[0].action).toBe('claim');
      expect(JSON.parse(String(request.body))).toEqual({
        owner: 'account',
        kind: 'operation',
        input: {
          action: 'task_progress',
          input: {
            id: 'task',
            version: 3,
            status: 'blocked',
            completion_percentage: '0100.00',
            reason: '',
          },
        },
      });
      return Response.json({
        ok: true,
        id: 'task',
        entity: 'project_tasks',
        version: 4,
      });
    });
    d.online();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toMatchObject({
      state: 'done',
      input: {
        action: 'task_progress',
        input: {
          version: 3,
          status: 'blocked',
          completion_percentage: '0100.00',
          reason: '',
        },
      },
    });
    expect(
      d.operationDraft.mock.calls.every(
        ([command]) => command.operation === 'task_progress',
      ),
    ).toBe(true);
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
  });
  it('retains unfinished task text and rejects cancelled100 or an incomplete blocked reason before queue creation', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'task_progress');
    const stale = await openOperationDraft('task', 3, 'task_progress');
    await session.save(task('', '33.', 'Draft reason'));
    await expect(session.submit()).rejects.toThrow(
      'Complete the current task form',
    );
    expect(
      (await openOperationDraft('task', 3, 'task_progress')).view.values,
    ).toEqual(task('', '33.', 'Draft reason'));
    await expect(stale.save(task())).rejects.toThrow('changed');
    await session.save(task('cancelled', '0100.00', ''));
    await expect(session.submit()).rejects.toThrow('Cancelled');
    await session.save(task('blocked', '99', ' x '));
    await expect(session.submit()).rejects.toThrow('reason');
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('holds an already queued completion when predecessor eligibility changes at the same version', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'task_progress');
    await session.save(task('done', '35', 'Raw completion'));
    await session.submit();
    d.loseCompletion();
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.operationCommand).toHaveBeenCalledTimes(1);
    expect(d.post).not.toHaveBeenCalled();
    expect((await phoneRows())[0]?.state).toBe('review');
    const held = await openOperationDraft('task', 3, 'task_progress');
    expect(held.view).toMatchObject({
      version: 3,
      currentVersion: 3,
      values: task('done', '35', 'Raw completion'),
      status: 'review',
    });
    await expect(held.submit()).rejects.toThrow('review');
  });
  it('mutually holds note and progress drafts on pending evidence and retained receipts after queue cleanup', async () => {
    for (const source of ['site_note', 'task_progress'] as const) {
      const d = operationDevice();
      const sibling = source === 'site_note' ? 'task_progress' : 'site_note';
      const sourceValues =
        source === 'site_note' ? { form: { note: 'Keep note text' } } : task();
      const siblingValues =
        sibling === 'site_note'
          ? { form: { note: 'Other note' } }
          : task('in_progress', '40', 'Other progress');
      const first = await openOperationDraft('task', 3, source);
      const other = await openOperationDraft('task', 3, sibling);
      await first.save(sourceValues);
      await other.save(siblingValues);
      await other.submit();
      const pending = await openOperationDraft('task', 3, source);
      expect(pending.view).toMatchObject({
        conflict: true,
        values: sourceValues,
      });
      await expect(pending.submit()).rejects.toThrow('review');
      d.post.mockResolvedValueOnce(
        Response.json({
          ok: true,
          id: 'task',
          entity: 'project_tasks',
          version: 4,
        }),
      );
      d.online();
      await syncEditors();
      d.pruneDone();
      expect(await phoneRows()).toEqual([]);
      const stale = await openOperationDraft('task', 3, source);
      expect(stale.view).toMatchObject({
        conflict: true,
        version: 3,
        currentVersion: 3,
        values: sourceValues,
      });
      await expect(stale.save(sourceValues)).rejects.toThrow('review');
      d.freshVersion(4);
      const current = await openOperationDraft('task', 4, source);
      expect(current.view).toMatchObject({
        conflict: true,
        version: 3,
        currentVersion: 4,
        values: sourceValues,
        canStartCurrent: false,
      });
      await expect(current.startCurrent(sourceValues)).rejects.toThrow(
        'acknowledged',
      );
      expect(d.post).toHaveBeenCalledTimes(1);
    }
  });
  it('rejects a note claim substituted for task progress even when the entity and target are the same', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'task_progress');
    await session.save(task());
    await session.submit();
    const row = (await phoneRows())[0]!;
    d.operationCommand.mockReturnValue({
      claim: 'wrong-action',
      row: {
        ...row,
        state: 'sending',
        input: {
          action: 'site_note',
          input: { id: 'task', version: 3, note: 'Unexpected' },
        },
      },
    });
    d.online();
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows !== undefined)).toBe(
      false,
    );
  });
  it('requires a current reopen and explicit archived restart for a second task progress edit', async () => {
    const d = operationDevice();
    const session = await openOperationDraft('task', 3, 'task_progress');
    await session.save(task());
    await session.submit();
    d.post.mockResolvedValueOnce(
      Response.json({
        ok: true,
        id: 'task',
        entity: 'project_tasks',
        version: 4,
      }),
    );
    d.online();
    await syncEditors();
    const old = await openOperationDraft('task', 3, 'task_progress');
    expect(old.view.canStartCurrent).toBe(false);
    d.freshVersion(4);
    const fresh = await openOperationDraft('task', 4, 'task_progress');
    expect(fresh.view).toMatchObject({
      status: 'done',
      version: 3,
      currentVersion: 4,
      canStartCurrent: true,
    });
    await fresh.startCurrent(task('in_progress', '40', ''));
    expect((await fresh.history()).items[0]?.values).toEqual(task());
    await fresh.save(task('in_progress', '45', 'Next edit'));
    await fresh.submit();
    expect((await phoneRows())[1]?.input).toEqual({
      action: 'task_progress',
      input: {
        id: 'task',
        version: 4,
        status: 'in_progress',
        completion_percentage: '45',
        reason: 'Next edit',
      },
    });
    expect(
      d.operationDraft.mock.calls
        .filter(
          ([command]) =>
            command.action === 'start' || command.action === 'history',
        )
        .every(([command]) => command.operation === 'task_progress'),
    ).toBe(true);
  });
});

describe('explicit fresh starts for unsent operation drafts', () => {
  it('archives each fixed action as unsent and seeds only the current form without queueing or delivery', async () => {
    for (const operation of [
      'milestone_progress',
      'site_note',
      'task_progress',
    ] as const) {
      const d = operationDevice();
      const original =
        operation === 'site_note'
          ? { form: { note: '  Unsent note\n保留  ' } }
          : operationValues('  Unsent reason\n保留  ', '33.');
      const old = await openOperationDraft('target', 3, operation);
      await old.save(original);
      d.freshVersion(4);
      const current = await openOperationDraft('target', 4, operation);
      expect(current.view).toMatchObject({
        status: 'draft',
        version: 3,
        currentVersion: 4,
        conflict: true,
        canStartFresh: true,
        canStartCurrent: false,
        values: original,
      });
      await current.startFresh(d.currentSeed(operation));
      expect(current.view).toMatchObject({
        status: 'draft',
        version: 4,
        currentVersion: 4,
        conflict: false,
        canStartFresh: false,
        values: d.currentSeed(operation),
      });
      expect((await current.history()).items).toEqual([
        { id: 'history-0', version: 3, status: 'draft', values: original },
      ]);
      expect(await phoneRows()).toEqual([]);
      expect(d.post).not.toHaveBeenCalled();
      expect(d.operationCommand).not.toHaveBeenCalled();
      expect(
        d.requests.find(
          (request) =>
            (request.operationDraft as { action?: string } | undefined)
              ?.action === 'startFresh',
        ),
      ).toMatchObject({
        generation: 'generation-one',
        operationDraft: {
          operation,
          id: 'target',
          version: 4,
          action: 'startFresh',
        },
      });
      expect(d.requests.some((request) => request.rows !== undefined)).toBe(
        false,
      );
    }
  });
  it('requires an explicit new session and never adopts a current-version token through history on the old mount', async () => {
    const d = operationDevice();
    const old = await openOperationDraft('target', 3, 'task_progress');
    await old.save(operationValues('Old mount', '33.'));
    d.freshVersion(4);
    await old.history();
    expect(old.view).toMatchObject({
      version: 3,
      currentVersion: 3,
      canStartFresh: false,
    });
    await expect(
      old.startFresh(d.currentSeed('task_progress')),
    ).rejects.toThrow('Reopen');
    expect(
      d.operationDraft.mock.calls.some(
        ([command]) => command.action === 'startFresh',
      ),
    ).toBe(false);
    const explicitNewMount = await openOperationDraft(
      'target',
      4,
      'task_progress',
    );
    await explicitNewMount.startFresh(d.currentSeed('task_progress'));
    await expect(
      old.save(operationValues('Late old autosave', '35')),
    ).rejects.toThrow('changed');
    expect(explicitNewMount.view.values).toEqual(
      d.currentSeed('task_progress'),
    );
    expect((await explicitNewMount.history()).items[0]?.values).toEqual(
      operationValues('Old mount', '33.'),
    );
  });
  it('archives an unsent sibling after a durable note or progress receipt survives queue pruning', async () => {
    for (const source of ['site_note', 'task_progress'] as const) {
      const d = operationDevice();
      const sibling = source === 'site_note' ? 'task_progress' : 'site_note';
      const original =
        source === 'site_note'
          ? { form: { note: 'Unsent sibling note' } }
          : operationValues('Unsent sibling progress', '33.');
      const sourceSession = await openOperationDraft('task', 3, source);
      await sourceSession.save(original);
      const other = await openOperationDraft('task', 3, sibling);
      await other.save(
        sibling === 'site_note'
          ? { form: { note: 'Submit note' } }
          : operationValues('Submit progress', '40'),
      );
      await other.submit();
      d.post.mockResolvedValueOnce(
        Response.json({
          ok: true,
          id: 'task',
          entity: 'project_tasks',
          version: 4,
        }),
      );
      d.online();
      await syncEditors();
      d.pruneDone();
      const old = await openOperationDraft('task', 3, source);
      expect(old.view.canStartFresh).toBe(false);
      d.freshVersion(4);
      const current = await openOperationDraft('task', 4, source);
      expect(current.view.canStartFresh).toBe(true);
      const siblingBefore = structuredClone(d.entries.get(`${sibling}:task`));
      await current.startFresh(d.currentSeed(source));
      expect((await current.history()).items[0]).toMatchObject({
        status: 'draft',
        values: original,
      });
      expect(d.entries.get(`${sibling}:task`)).toEqual(siblingBefore);
      expect(await phoneRows()).toEqual([]);
      expect(d.post).toHaveBeenCalledTimes(1);
    }
  });
  it('defaults older missing flags to false and never substitutes acknowledged restart or generic rows', async () => {
    for (const response of [
      { status: 'draft', version: 3, currentVersion: 4 },
      { status: 'done', version: 3, currentVersion: 4, canStartFresh: true },
      { status: 'draft', version: 4, currentVersion: 4, canStartFresh: true },
      { status: 'draft', version: 3, currentVersion: 5, canStartFresh: true },
    ]) {
      const d = device();
      d.operationDraft.mockReturnValue({
        supported: true,
        token: 'older-token',
        conflict: true,
        message: '',
        values: operationValues(),
        ...response,
      });
      const session = await openOperationDraft('target', 4, 'task_progress');
      if (!('canStartFresh' in response))
        expect(session.view.canStartFresh).toBe(false);
      await expect(
        session.startFresh(operationValues('', '40')),
      ).rejects.toThrow('Reopen');
      expect(d.operationDraft).toHaveBeenCalledTimes(1);
      expect(d.requests.some((request) => request.rows !== undefined)).toBe(
        false,
      );
      expect(d.post).not.toHaveBeenCalled();
    }
  });
  it('retries an interrupted fresh acknowledgement with the same identity and keeps one immutable archive', async () => {
    const d = operationDevice();
    const source = await openOperationDraft('target', 3);
    await source.save(operationValues('Original', '33.'));
    d.freshVersion(4);
    const current = await openOperationDraft('target', 4);
    d.loseFreshReply();
    await expect(
      current.startFresh(d.currentSeed('milestone_progress')),
    ).rejects.toThrow('acknowledgement interrupted');
    expect(current.view.version).toBe(3);
    await current.startFresh(d.currentSeed('milestone_progress'));
    const requests = d.operationDraft.mock.calls
      .map(([command]) => command)
      .filter((command) => command.action === 'startFresh');
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]?.restart).toMatch(/^[a-f0-9-]{36}$/);
    expect(current.view).toMatchObject({
      version: 4,
      conflict: false,
      status: 'draft',
    });
    expect((await current.history()).items).toHaveLength(1);
    expect(await phoneRows()).toEqual([]);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('rejects changed seed, rights, owner or menu generation without archiving the reviewed copy', async () => {
    for (const change of ['seed', 'rights', 'owner', 'generation'] as const) {
      const d = operationDevice();
      const old = await openOperationDraft('target', 3, 'task_progress');
      await old.save(operationValues('Retain original', '33.'));
      d.freshVersion(4);
      const current = await openOperationDraft('target', 4, 'task_progress');
      const reviewedSeed = d.currentSeed('task_progress');
      if (change === 'seed')
        d.setCurrentSeed('task_progress', operationValues('', '41'));
      if (change === 'rights') d.loseCapability();
      if (change === 'generation') d.changeBeforeWrite();
      if (change === 'owner')
        vi.stubGlobal('document', {
          querySelector: () => ({
            dataset: { editorOwner: 'another-account' },
          }),
        });
      await expect(current.startFresh(reviewedSeed)).rejects.toThrow();
      expect(d.entries.get('task_progress:target')?.values).toEqual(
        operationValues('Retain original', '33.'),
      );
      expect(d.archives.size).toBe(0);
      expect(d.post).not.toHaveBeenCalled();
    }
  });
  it('never offers fresh start for own submission evidence, sibling uncertainty or a legacy hold', async () => {
    for (const hold of [
      'pending',
      'sending',
      'review',
      'done',
      'sibling',
      'legacy',
    ] as const) {
      const d = operationDevice();
      const source = await openOperationDraft('task', 3, 'task_progress');
      await source.save(operationValues());
      if (hold === 'legacy') d.legacyHold();
      else if (hold === 'sibling') {
        const note = await openOperationDraft('task', 3, 'site_note');
        await note.save({ form: { note: 'Pending note' } });
        await note.submit();
      } else {
        await source.submit();
        d.entries.get('task_progress:task')!.status = hold;
      }
      d.freshVersion(4);
      const current = await openOperationDraft('task', 4, 'task_progress');
      expect(current.view.canStartFresh).toBe(false);
      await expect(
        current.startFresh(d.currentSeed('task_progress')),
      ).rejects.toThrow('Reopen');
      expect(
        d.operationDraft.mock.calls.some(
          ([command]) => command.action === 'startFresh',
        ),
      ).toBe(false);
      expect(d.archives.size).toBe(0);
    }
  });
  it('does not let a second reviewed view replace a fresh draft created by the first', async () => {
    const d = operationDevice();
    const old = await openOperationDraft('target', 3, 'site_note');
    await old.save({ form: { note: 'Original note' } });
    d.freshVersion(4);
    const first = await openOperationDraft('target', 4, 'site_note');
    const stale = await openOperationDraft('target', 4, 'site_note');
    await first.startFresh(d.currentSeed('site_note'));
    await first.save({ form: { note: 'Newly typed current note' } });
    await expect(stale.startFresh(d.currentSeed('site_note'))).rejects.toThrow(
      'changed',
    );
    expect((await first.history()).items).toHaveLength(1);
    expect(first.view.values).toEqual({
      form: { note: 'Newly typed current note' },
    });
    expect(await phoneRows()).toEqual([]);
  });
  it('rejects history entries whose acknowledgement status is missing or unknown', async () => {
    for (const status of [undefined, 'review', 'pending']) {
      const d = device();
      const response = {
        supported: true,
        token: 'history-token',
        status: 'draft',
        version: 3,
        currentVersion: 4,
        conflict: true,
        message: '',
        values: operationValues(),
        canStartFresh: false,
      };
      d.operationDraft.mockImplementation((command) =>
        command.action === 'history'
          ? {
              ...response,
              values: null,
              history: {
                items: [
                  {
                    id: 'archive',
                    version: 3,
                    values: operationValues(),
                    ...(status ? { status } : {}),
                  },
                ],
                next: null,
              },
            }
          : response,
      );
      const session = await openOperationDraft('target', 4);
      await expect(session.history()).rejects.toThrow(
        'history could not be confirmed',
      );
      expect(session.view.values).toEqual(operationValues());
      expect(session.view.canStartFresh).toBe(false);
    }
  });
});

const planningTarget: ProjectScheduleTarget = {
  projectId: '11111111-1111-4111-8111-111111111111',
  stageId: '22222222-2222-4222-8222-222222222222',
  kind: 'work',
  index: 0,
  title: 'Foundation work',
  version: 0,
};
const planningValues = (
  note = '  Original note\n保留  ',
  finish = '2027-03-05',
) => ({
  form: { planned_start: '2027-03-03', planned_finish: finish, note },
});
function planningReply(
  target: ProjectScheduleTarget = planningTarget,
  extra: Record<string, unknown> = {},
) {
  return {
    supported: true,
    token: 'planning-token',
    target: { ...target },
    currentTarget: { ...target },
    version: target.version,
    currentVersion: target.version,
    values: null,
    currentValues: null,
    status: 'draft',
    conflict: false,
    message: '',
    canStartCurrent: false,
    canStartFresh: false,
    ...extra,
  };
}
function planningRow(state: PhoneRow['state'] = 'pending'): PhoneRow {
  const { projectId, ...target } = planningTarget;
  return {
    key: '33333333-3333-4333-8333-333333333333',
    kind: 'site',
    state,
    label: 'Work dates · Foundation work',
    projectSchedule: {
      format: 1,
      sourceId: `${target.stageId}:${target.kind}:${target.index}`,
      epoch: '44444444-4444-4444-8444-444444444444',
    },
    input: {
      operation: 'schedule',
      projectId,
      target,
      values: planningValues().form,
    },
  };
}

describe('pinned project schedule drafts', () => {
  it('saves version zero and blank finish through the dedicated bridge without changing the mounted target or sending', async () => {
    const d = device();
    d.projectScheduleDraft.mockImplementation((command) =>
      planningReply(
        planningTarget,
        command.action === 'save'
          ? { token: 'saved-token', values: command.values }
          : {},
      ),
    );
    const props = { ...planningTarget };
    const session = await openProjectScheduleDraft(props);
    props.index = 1;
    props.title = 'A later prop update';
    props.version = 5;
    await session.save(planningValues('unfinished note', ''));
    expect(session.view.version).toBe(0);
    expect(session.view.values).toEqual(planningValues('unfinished note', ''));
    expect(d.projectScheduleDraft.mock.calls.at(-1)?.[0]).toEqual({
      action: 'save',
      target: planningTarget,
      token: 'planning-token',
      values: planningValues('unfinished note', ''),
    });
    expect(d.requests.some((request) => request.rows)).toBe(false);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('serializes two independent item forms and uses only each acknowledged token', async () => {
    const d = device();
    const saved = new Map<number, { epoch: number; values: unknown }>();
    d.projectScheduleDraft.mockImplementation((command) => {
      const target = command.target as ProjectScheduleTarget;
      const entry = saved.get(target.index) ?? { epoch: 0, values: null };
      if (command.action === 'save') {
        expect(command.token).toBe(`item-${target.index}-${entry.epoch}`);
        entry.epoch++;
        entry.values = structuredClone(command.values);
        saved.set(target.index, entry);
      }
      return planningReply(target, {
        token: `item-${target.index}-${entry.epoch}`,
        values: entry.values,
      });
    });
    const first = await openProjectScheduleDraft(planningTarget);
    const second = await openProjectScheduleDraft({
      ...planningTarget,
      index: 1,
      title: 'Independent work',
    });
    await Promise.all([
      first.save(planningValues('First')),
      second.save(planningValues('Other')),
      first.save(planningValues('Latest first', '')),
    ]);
    expect(first.view.values).toEqual(planningValues('Latest first', ''));
    expect(second.view.values).toEqual(planningValues('Other'));
    expect(
      d.projectScheduleDraft.mock.calls
        .filter(([command]) => command.action === 'save')
        .map(([command]) => command.token),
    ).toEqual(['item-0-0', 'item-1-0', 'item-0-1']);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('keeps a failed save unacknowledged and never refreshes a stale mounted form automatically', async () => {
    const d = device();
    let epoch = 0;
    let values: unknown = null;
    d.projectScheduleDraft.mockImplementation((command) => {
      if (command.action === 'save') {
        if (command.token !== `epoch-${epoch}`)
          throw Error('This planning form changed');
        epoch++;
        values = command.values;
      }
      return planningReply(planningTarget, { token: `epoch-${epoch}`, values });
    });
    const first = await openProjectScheduleDraft(planningTarget);
    const stale = await openProjectScheduleDraft(planningTarget);
    await first.save(planningValues('Confirmed first'));
    await expect(stale.save(planningValues('Stale overwrite'))).rejects.toThrow(
      'planning form changed',
    );
    expect(stale.view.values).toBeNull();
    expect(first.view.values).toEqual(planningValues('Confirmed first'));
    expect(
      d.projectScheduleDraft.mock.calls.filter(
        ([command]) => command.action === 'read',
      ),
    ).toHaveLength(2);
  });
  it('requires the current generation for save and keeps its last acknowledged values on denial', async () => {
    const d = device();
    d.projectScheduleDraft.mockReturnValue(planningReply());
    const session = await openProjectScheduleDraft(planningTarget);
    d.changeBeforeWrite();
    await expect(session.save(planningValues())).rejects.toThrow(
      'Workspace changed',
    );
    expect(session.view.values).toBeNull();
    expect(
      d.projectScheduleDraft.mock.calls.filter(
        ([command]) => command.action === 'save',
      ),
    ).toHaveLength(0);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('rejects missing capability replies, foreign composite identities and inconsistent versions', async () => {
    for (const reply of [
      {},
      planningReply({ ...planningTarget, index: 1 }),
      planningReply(planningTarget, { version: 1 }),
      planningReply(planningTarget, {
        currentTarget: { ...planningTarget, version: -1 },
      }),
    ]) {
      const d = device();
      d.projectScheduleDraft.mockReturnValue(reply);
      await expect(openProjectScheduleDraft(planningTarget)).rejects.toThrow(
        'Update the Android app',
      );
      expect(d.post).not.toHaveBeenCalled();
    }
    for (const version of [-1, 2147483648, 0.5])
      await expect(
        openProjectScheduleDraft({ ...planningTarget, version }),
      ).rejects.toThrow('exact project item');
  });
  it('uses a stable submission UUID after an unconfirmed bridge response and does not deliver automatically', async () => {
    const d = device();
    const ids: unknown[] = [];
    d.projectScheduleDraft.mockImplementation((command) => {
      if (command.action === 'submit') {
        ids.push(command.submission);
        if (ids.length === 1) throw Error('Acknowledgement lost');
        return planningReply(planningTarget, {
          status: 'pending',
          values: planningValues(),
          token: 'pending-token',
        });
      }
      return planningReply(planningTarget, { values: planningValues() });
    });
    const session = await openProjectScheduleDraft(planningTarget);
    await expect(session.submit()).rejects.toThrow('Acknowledgement lost');
    expect(session.view.status).toBe('draft');
    await session.submit();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(session.view.status).toBe('pending');
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('history includes the original title and version zero without renewing the mounted write token', async () => {
    const d = device();
    d.projectScheduleDraft.mockImplementation((command) =>
      command.action === 'history'
        ? planningReply(planningTarget, {
            token: 'inspection-only',
            values: null,
            history: {
              items: [
                {
                  id: 'archive',
                  version: 0,
                  status: 'draft',
                  target: planningTarget,
                  values: planningValues('Earlier'),
                },
              ],
              next: null,
            },
          })
        : planningReply(
            planningTarget,
            command.action === 'save' ? { values: command.values } : {},
          ),
    );
    const session = await openProjectScheduleDraft(planningTarget);
    const history = await session.history();
    expect(history.items[0]?.target.title).toBe('Foundation work');
    expect(history.items[0]?.version).toBe(0);
    await session.save(planningValues('After inspection'));
    expect(d.projectScheduleDraft.mock.calls.at(-1)?.[0].token).toBe(
      'planning-token',
    );
  });
  it('requires explicit current/fresh capabilities and keeps distinct stable restart requests', async () => {
    for (const mode of ['start', 'startFresh'] as const) {
      const d = device();
      const current = { ...planningTarget, version: 1 };
      const calls: Record<string, unknown>[] = [];
      d.projectScheduleDraft.mockImplementation((command) => {
        if (command.action === mode) {
          calls.push(command);
          if (calls.length === 1) throw Error('Restart confirmation lost');
          return planningReply(current, {
            values: command.values,
            token: 'new-token',
          });
        }
        return planningReply(current, {
          target: planningTarget,
          version: 0,
          values: planningValues('Earlier', ''),
          conflict: true,
          status: mode === 'start' ? 'done' : 'draft',
          canStartCurrent: mode === 'start',
          canStartFresh: mode === 'startFresh',
        });
      });
      const session = await openProjectScheduleDraft(current);
      const action =
        mode === 'start' ? session.startCurrent : session.startFresh;
      await expect(action(planningValues('Server seed'))).rejects.toThrow(
        'Restart confirmation lost',
      );
      await action(planningValues('Server seed'));
      expect(calls[0]?.restart).toBe(calls[1]?.restart);
      expect(calls[0]?.token).toBe('planning-token');
      expect(session.view.status).toBe('draft');
      expect(session.view.version).toBe(1);
      expect(d.post).not.toHaveBeenCalled();
      expect(d.requests.some((request) => request.rows)).toBe(false);
    }
  });
  it('missing restart flags deny older wire replies and renamed pending copies remain read-only under their original title', async () => {
    for (const status of [
      'draft',
      'pending',
      'sending',
      'review',
      'done',
    ] as const) {
      const d = device();
      const current = { ...planningTarget, title: 'Renamed work', version: 1 };
      const response = planningReply(current, {
        target: planningTarget,
        version: 0,
        status,
        conflict: true,
        values: planningValues('Retained'),
      });
      delete (response as Record<string, unknown>).canStartCurrent;
      delete (response as Record<string, unknown>).canStartFresh;
      d.projectScheduleDraft.mockReturnValue(response);
      const session = await openProjectScheduleDraft(current);
      expect(session.view.target.title).toBe('Foundation work');
      expect(session.view.currentTarget.title).toBe('Renamed work');
      expect(session.view.canStartCurrent).toBe(false);
      expect(session.view.canStartFresh).toBe(false);
      await expect(session.save(planningValues('Overwrite'))).rejects.toThrow();
      await expect(session.startCurrent(planningValues())).rejects.toThrow();
      await expect(session.startFresh(planningValues())).rejects.toThrow();
      expect(d.projectScheduleDraft.mock.calls).toHaveLength(1);
    }
  });
  it('persists a dedicated claim before one exact schedule request and retains input after acknowledged resolution', async () => {
    const d = device();
    const original = planningRow();
    const sending = {
      ...original,
      state: 'sending' as const,
      projectSchedule: {
        ...original.projectSchedule!,
        receiptVersion: 1 as const,
      },
    };
    d.seed([original]);
    d.online();
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'claim') {
        d.seed([sending]);
        return { claim: 'native-claim', row: sending };
      }
      expect(command.claim).toBe('native-claim');
      expect(command.result).toEqual({
        ok: true,
        operation: 'schedule',
        projectId: planningTarget.projectId,
        stageId: planningTarget.stageId,
        kind: 'work',
        index: 0,
        version: 1,
      });
      d.seed([{ ...original, state: 'done' }]);
      return {
        resolved: true,
        acknowledged: true,
        projectId: planningTarget.projectId,
      };
    });
    d.post.mockImplementation(async (_path, request) => {
      expect(d.projectScheduleCommand.mock.calls[0]?.[0].action).toBe('claim');
      expect(JSON.parse(String(request.body))).toEqual({
        owner: 'account',
        kind: 'project-schedule',
        input: original.input,
        submissionId: original.key,
      });
      return Response.json({
        ok: true,
        operation: 'schedule',
        projectId: planningTarget.projectId,
        stageId: planningTarget.stageId,
        kind: 'work',
        index: 0,
        version: 1,
      });
    });
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.input).toEqual(original.input);
    expect(
      d.projectScheduleCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['claim', 'resolve']);
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('retains an ambiguous response and checks its receipt without retrying the mutation', async () => {
    const d = device();
    const original = planningRow();
    d.seed([original]);
    d.online();
    let row: PhoneRow = {
      ...original,
      state: 'sending',
      projectSchedule: { ...original.projectSchedule!, receiptVersion: 1 },
    };
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'claim') {
        d.seed([row]);
        return { claim: 'native-claim', row };
      }
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'a'.repeat(64) };
      expect(command.result).toEqual({ ok: true });
      if (command.action === 'reconcile')
        return { reconciled: true, acknowledged: false };
      row = { ...row, state: 'review' };
      d.seed([row]);
      return { resolved: true, acknowledged: false };
    });
    d.post.mockResolvedValue(Response.json({ ok: true }));
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(2);
    expect(
      d.post.mock.calls.map(
        ([, request]) => JSON.parse(String(request.body)).kind,
      ),
    ).toEqual(['project-schedule', 'project-schedule-receipt']);
    expect((await phoneRows())[0]?.input).toEqual(original.input);
    await expect(removeReviewed(original.key)).rejects.toThrow('remain saved');
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('does not send a claim returned for another composite target and has no generic fallback', async () => {
    const d = device();
    const original = planningRow();
    d.seed([original]);
    d.online();
    const wrong = structuredClone(original);
    wrong.state = 'sending';
    (wrong.input.target as Record<string, unknown>).index = 1;
    d.projectScheduleCommand.mockReturnValue({
      claim: 'native-claim',
      row: wrong,
    });
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
});

function receiptPlanningRow(
  state: PhoneRow['state'] = 'review',
  index = 0,
): PhoneRow {
  const row = planningRow(state);
  row.key = `33333333-3333-4333-8333-${index.toString().padStart(12, '0')}`;
  (row.input.target as Record<string, unknown>).index = index;
  row.projectSchedule = {
    ...row.projectSchedule!,
    sourceId: `${planningTarget.stageId}:work:${index}`,
    receiptVersion: 1,
  };
  return row;
}
function planningReceipt(row: PhoneRow = planningRow()) {
  const target = row.input.target as Record<string, unknown>;
  return {
    ok: true,
    operation: 'schedule',
    projectId: row.input.projectId,
    stageId: target.stageId,
    kind: target.kind,
    index: target.index,
    version: Number(target.version) + 1,
  };
}

describe('read-only project schedule receipt reconciliation', () => {
  it('recovers an original lost response using the stable submission and distinct lookup kind', async () => {
    const d = device();
    let row = planningRow();
    const original = structuredClone(row.input);
    d.seed([row]);
    d.online();
    let authoritativeReceipt: ReturnType<typeof planningReceipt> | undefined;
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'claim') {
        row = {
          ...row,
          state: 'sending',
          projectSchedule: { ...row.projectSchedule!, receiptVersion: 1 },
        };
        d.seed([row]);
        return { row, claim: 'original-claim' };
      }
      if (command.action === 'resolve') {
        expect(command.result).toEqual({});
        row = { ...row, state: 'review' };
        d.seed([row]);
        return { resolved: true, acknowledged: false };
      }
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'b'.repeat(64) };
      expect(command.action).toBe('reconcile');
      expect(command.receiptProof).toBe('b'.repeat(64));
      expect(command.result).toEqual(authoritativeReceipt);
      row = { ...row, state: 'done' };
      d.seed([row]);
      return {
        reconciled: true,
        acknowledged: true,
        projectId: planningTarget.projectId,
      };
    });
    d.post.mockImplementation(async (_path, request) => {
      const envelope = JSON.parse(String(request.body));
      expect(envelope.input).toEqual(original);
      expect(envelope.submissionId).toBe(row.key);
      expect(envelope.owner).toBe('account');
      expect(envelope).not.toHaveProperty('receiptOnly');
      if (envelope.kind === 'project-schedule') {
        authoritativeReceipt = planningReceipt(row);
        throw Error('Original response lost');
      }
      expect(envelope.kind).toBe('project-schedule-receipt');
      return Response.json(authoritativeReceipt);
    });
    await syncEditors();
    expect((await phoneRows())[0]?.state).toBe('review');
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(2);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[0]?.input).toEqual(original);
    expect(
      d.projectScheduleCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['claim', 'resolve', 'prepareReceipt', 'reconcile']);
    expect(
      d.requests.some(
        (request) => request.rows || request.projectScheduleDraft,
      ),
    ).toBe(false);
  });
  it('inspects a sending copy left by process death without creating another claim', async () => {
    const d = device();
    const row = receiptPlanningRow('sending');
    d.seed([row]);
    d.online();
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'c'.repeat(64) };
      expect(command.action).toBe('reconcile');
      d.seed([{ ...row, state: 'done' }]);
      return { reconciled: true, acknowledged: true };
    });
    d.post.mockResolvedValue(Response.json(planningReceipt(row)));
    await syncEditors();
    expect(
      d.projectScheduleCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['prepareReceipt', 'reconcile']);
    expect(JSON.parse(String(d.post.mock.calls[0]?.[1].body)).kind).toBe(
      'project-schedule-receipt',
    );
    expect((await phoneRows())[0]?.input).toEqual(row.input);
  });
  it('passes missing and mismatched receipts to native without rearming or replacing the uncertain copy', async () => {
    for (const result of [
      { ok: false, message: 'No receipt' },
      {},
      { ...planningReceipt(), version: 2 },
      { ...planningReceipt(), projectId: 'another-project' },
    ]) {
      const d = device();
      const row = receiptPlanningRow();
      d.seed([row]);
      d.online();
      d.projectScheduleCommand.mockImplementation((command) => {
        if (command.action === 'prepareReceipt')
          return { row, receiptProof: 'd'.repeat(64) };
        expect(command.action).toBe('reconcile');
        expect(command.result).toEqual(result);
        return { reconciled: true, acknowledged: false };
      });
      d.post.mockResolvedValue(Response.json(result));
      await syncEditors();
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(1);
      expect((await phoneRows())[0]).toEqual(row);
      expect(d.requests.some((request) => request.rows)).toBe(false);
    }
  });
  it('keeps pre-wrapper or unsupported uncertain rows held without probing or falling back to site delivery', async () => {
    const d = device();
    const old = planningRow('review');
    const legacy = planningRow('sending');
    delete legacy.projectSchedule;
    d.seed([old, legacy]);
    d.online();
    expect(canCheckProjectScheduleReceipt(old)).toBe(false);
    expect(canCheckProjectScheduleReceipt(legacy)).toBe(false);
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.projectScheduleCommand).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('does not send a newly claimed protected save if older native code cannot confirm receipt support', async () => {
    const d = device();
    const row = planningRow();
    d.seed([row]);
    d.online();
    d.projectScheduleCommand.mockReturnValue({
      row: { ...row, state: 'sending' },
      claim: 'old-native-claim',
    });
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('refuses a lookup ticket whose source, epoch, retained input or proof differs from the reviewed row', async () => {
    const original = receiptPlanningRow();
    const wrongEpoch = structuredClone(original);
    wrongEpoch.projectSchedule!.epoch = planningTarget.projectId;
    const wrongRaw = structuredClone(original);
    (wrongRaw.input.values as Record<string, unknown>).note =
      'Changed original';
    const wrongTarget = structuredClone(original);
    (wrongTarget.input.target as Record<string, unknown>).version = 1;
    for (const ticket of [
      { row: wrongEpoch, receiptProof: 'e'.repeat(64) },
      { row: wrongRaw, receiptProof: 'e'.repeat(64) },
      { row: wrongTarget, receiptProof: 'e'.repeat(64) },
      { row: original, receiptProof: 'not-a-proof' },
      {
        row: { ...original, key: planningTarget.projectId },
        receiptProof: 'e'.repeat(64),
      },
    ]) {
      const d = device();
      d.seed([original]);
      d.online();
      d.projectScheduleCommand.mockReturnValue(ticket);
      await syncEditors();
      expect(d.post).not.toHaveBeenCalled();
      expect((await phoneRows())[0]).toEqual(original);
      expect(
        d.projectScheduleCommand.mock.calls.map(([command]) => command.action),
      ).toEqual(['prepareReceipt']);
    }
  });
  it('keeps a confirmed server response held when the original native proof no longer matches', async () => {
    const d = device();
    const row = receiptPlanningRow();
    d.seed([row]);
    d.online();
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'f'.repeat(64) };
      expect(command.action).toBe('reconcile');
      throw Error('Source or current project read grant changed');
    });
    d.post.mockResolvedValue(Response.json(planningReceipt(row)));
    await syncEditors();
    expect((await phoneRows())[0]).toEqual(row);
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('requires Sync consent before preparation and again before the read-only HTTP request', async () => {
    const d = device();
    const row = receiptPlanningRow();
    d.seed([row]);
    await syncEditors();
    expect(d.projectScheduleCommand).not.toHaveBeenCalled();
    d.online();
    d.projectScheduleCommand.mockImplementation(() => {
      d.offline();
      return { row, receiptProof: 'a'.repeat(64) };
    });
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect((await phoneRows())[0]).toEqual(row);
  });
  it('requires the current generation before receipt preparation and never reconciles after Sync is turned off', async () => {
    const stale = device();
    const row = receiptPlanningRow();
    stale.seed([row]);
    stale.online();
    stale.changeBeforeWrite();
    await syncEditors();
    expect(stale.post).not.toHaveBeenCalled();
    expect(stale.projectScheduleCommand).not.toHaveBeenCalled();
    const d = device();
    d.seed([row]);
    d.online();
    d.projectScheduleCommand.mockReturnValue({
      row,
      receiptProof: 'a'.repeat(64),
    });
    d.post.mockImplementation(async () => {
      d.offline();
      return Response.json(planningReceipt(row));
    });
    await syncEditors();
    expect(
      d.projectScheduleCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['prepareReceipt']);
    expect((await phoneRows())[0]).toEqual(row);
  });
  it('bounds and rotates a receipt pass and does not poll the same miss in a tight loop', async () => {
    const d = device();
    const rows = Array.from({ length: 7 }, (_, index) =>
      receiptPlanningRow('review', index),
    );
    d.seed(rows);
    d.online();
    const time = vi.spyOn(Date, 'now').mockReturnValue(100000);
    try {
      d.projectScheduleCommand.mockImplementation((command) =>
        command.action === 'prepareReceipt'
          ? {
              row: rows.find((row) => row.key === command.key),
              receiptProof: 'a'.repeat(64),
            }
          : { reconciled: true, acknowledged: false },
      );
      d.post.mockResolvedValue(
        Response.json({ ok: false, message: 'Missing receipt' }),
      );
      await syncEditors();
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(4);
      time.mockReturnValue(160001);
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(8);
      const envelopes = d.post.mock.calls.map(([, request]) =>
        JSON.parse(String(request.body)),
      );
      expect(new Set(envelopes.map((entry) => entry.submissionId)).size).toBe(
        7,
      );
      expect(
        envelopes.every(
          (entry) =>
            entry.kind === 'project-schedule-receipt' &&
            !('receiptOnly' in entry),
        ),
      ).toBe(true);
      expect(await phoneRows()).toEqual(rows);
      expect(d.requests.some((request) => request.rows)).toBe(false);
    } finally {
      time.mockRestore();
    }
  });
  it('rejects old-server unsupported kinds without a legacy mutation fallback', async () => {
    const d = device();
    const row = receiptPlanningRow();
    d.seed([row]);
    d.online();
    d.projectScheduleCommand.mockImplementation((command) =>
      command.action === 'prepareReceipt'
        ? { row, receiptProof: 'a'.repeat(64) }
        : { reconciled: true, acknowledged: false },
    );
    d.post.mockResolvedValue(
      Response.json({ message: 'Unsupported kind' }, { status: 422 }),
    );
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toEqual(row);
    expect(JSON.parse(String(d.post.mock.calls[0]?.[1].body)).kind).toBe(
      'project-schedule-receipt',
    );
  });
  it('unblocks another already-pending item only after native receipt acknowledgement without restarting the original form', async () => {
    const d = device();
    const original = receiptPlanningRow();
    const other = receiptPlanningRow('pending', 1);
    delete other.projectSchedule!.receiptVersion;
    let rows = [original, other];
    d.seed(rows);
    d.online();
    d.projectScheduleCommand.mockImplementation((command) => {
      if (command.action === 'prepareReceipt')
        return { row: original, receiptProof: 'a'.repeat(64) };
      if (command.action === 'reconcile') {
        expect(command.key).toBe(original.key);
        rows = rows.map((row) =>
          row.key === original.key ? { ...row, state: 'done' as const } : row,
        );
        d.seed(rows);
        return { reconciled: true, acknowledged: true };
      }
      expect(command.key).toBe(other.key);
      if (command.action === 'claim') {
        const sending = {
          ...other,
          state: 'sending' as const,
          projectSchedule: {
            ...other.projectSchedule!,
            receiptVersion: 1 as const,
          },
        };
        rows = rows.map((row) => (row.key === other.key ? sending : row));
        d.seed(rows);
        return { row: sending, claim: 'second-item-claim' };
      }
      expect(command.action).toBe('resolve');
      rows = rows.map((row) =>
        row.key === other.key ? { ...row, state: 'done' as const } : row,
      );
      d.seed(rows);
      return { resolved: true, acknowledged: true };
    });
    d.post.mockImplementation(async (_path, request) => {
      const envelope = JSON.parse(String(request.body));
      return Response.json(
        planningReceipt(
          envelope.submissionId === original.key ? original : other,
        ),
      );
    });
    await syncEditors();
    expect(
      d.post.mock.calls.map(
        ([, request]) => JSON.parse(String(request.body)).kind,
      ),
    ).toEqual(['project-schedule-receipt', 'project-schedule']);
    expect((await phoneRows()).map((row) => row.state)).toEqual([
      'done',
      'done',
    ]);
    expect((await phoneRows())[0]?.input).toEqual(original.input);
    expect(
      d.requests.some(
        (request) => request.projectScheduleDraft || request.rows,
      ),
    ).toBe(false);
  });
});

const gateProject = '11111111-1111-4111-8111-111111111111';
const gateEntry = '55555555-5555-4555-8555-555555555555';
const gateValues = (
  description = '  Original entry\n保留  ',
  notes = '\tNote / </ > ',
  kind = 'labour',
) => ({ form: { kind, description, notes } });
function gateReply(
  projectId = gateProject,
  extra: Record<string, unknown> = {},
) {
  return {
    supported: true,
    projectId,
    draftId: extra.values ? projectId : null,
    token: 'gate-token',
    values: null,
    status: 'draft',
    conflict: false,
    message: '',
    canStartAnother: false,
    canSaveDraft: (extra.status ?? 'draft') === 'draft',
    canSubmit: (extra.status ?? 'draft') === 'draft',
    canWriteNext: (extra.status ?? 'draft') !== 'draft',
    ...extra,
  };
}
function gateRow(
  state: PhoneRow['state'] = 'pending',
  receiptVersion?: 1,
): PhoneRow {
  return {
    key: '66666666-6666-4666-8666-666666666666',
    kind: 'site',
    state,
    label: 'Gate entry · labour',
    projectGate: {
      format: 1,
      sourceId: `gate_add:${gateProject}`,
      epoch: '77777777-7777-4777-8777-777777777777',
      ...(receiptVersion === undefined ? {} : { receiptVersion }),
    },
    input: {
      operation: 'gate_add',
      projectId: gateProject,
      target: {},
      values: gateValues().form,
    },
  };
}
const gateReceipt = (row: PhoneRow = gateRow()) => ({
  ok: true,
  operation: 'gate_add',
  projectId: row.input.projectId,
  entryId: gateEntry,
  submissionId: row.key,
});

describe('independent retained project gate entries', () => {
  it('opens lazily and saves unfinished or long canonical Unicode raw fields without creating or sending a command', async () => {
    const d = device();
    d.projectGateDraft.mockImplementation((command) =>
      gateReply(
        gateProject,
        command.action === 'save'
          ? { token: 'saved', values: command.values }
          : {},
      ),
    );
    const session = await openProjectGateDraft(gateProject);
    expect(session.view.values).toBeNull();
    expect(d.requests.filter((request) => request.rows)).toHaveLength(0);
    const incomplete = gateValues('  ', 'Unfinished notes', '');
    await session.save(incomplete);
    expect(session.view.values).toEqual(incomplete);
    const unicode = gateValues('😀'.repeat(1500), '😀'.repeat(3000));
    await session.save(unicode);
    expect(session.view.values).toEqual(unicode);
    expect(d.projectGateDraft.mock.calls.at(-1)?.[0]).toEqual({
      action: 'save',
      projectId: gateProject,
      token: 'saved',
      values: unicode,
    });
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('serializes independent project forms and pins each save to its last acknowledged token', async () => {
    const d = device();
    const forms = new Map<string, { epoch: number; values: unknown }>();
    d.projectGateDraft.mockImplementation((command) => {
      const project = String(command.projectId);
      const entry = forms.get(project) ?? { epoch: 0, values: null };
      if (command.action === 'save') {
        expect(command.token).toBe(`${project}-${entry.epoch}`);
        entry.epoch++;
        entry.values = structuredClone(command.values);
        forms.set(project, entry);
      }
      return gateReply(project, {
        token: `${project}-${entry.epoch}`,
        values: entry.values,
      });
    });
    const first = await openProjectGateDraft(gateProject);
    const other = await openProjectGateDraft(gateEntry);
    const raw = gateValues('First');
    const saving = first.save(raw);
    raw.form.description = 'Caller changed after save';
    await Promise.all([
      saving,
      other.save(gateValues('Other')),
      first.save(gateValues('Latest first')),
    ]);
    expect(first.view.values).toEqual(gateValues('Latest first'));
    expect(other.view.values).toEqual(gateValues('Other'));
    expect(
      d.projectGateDraft.mock.calls
        .filter(([command]) => command.action === 'save')
        .map(([command]) => command.token),
    ).toEqual([`${gateProject}-0`, `${gateEntry}-0`, `${gateProject}-1`]);
    expect(
      (
        d.projectGateDraft.mock.calls.find(
          ([command]) => command.action === 'save',
        )?.[0].values as ReturnType<typeof gateValues>
      ).form.description,
    ).toBe('First');
  });
  it('retains the mounted last acknowledgement after stale-token, generation or account denial', async () => {
    const d = device();
    let epoch = 0;
    let values: unknown = null;
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'save') {
        if (command.token !== `token-${epoch}`) throw Error('Stale entry');
        epoch++;
        values = command.values;
      }
      return gateReply(gateProject, { token: `token-${epoch}`, values });
    });
    const first = await openProjectGateDraft(gateProject);
    const stale = await openProjectGateDraft(gateProject);
    await first.save(gateValues('Confirmed'));
    await expect(stale.save(gateValues('Overwrite'))).rejects.toThrow(
      'Stale entry',
    );
    expect(stale.view.values).toBeNull();
    d.changeBeforeWrite();
    await expect(first.save(gateValues('Wrong generation'))).rejects.toThrow(
      'Workspace changed',
    );
    expect(first.view.values).toEqual(gateValues('Confirmed'));
    vi.stubGlobal('document', {
      querySelector: () => ({ dataset: { editorOwner: 'different-account' } }),
    });
    await expect(first.save(gateValues('Wrong owner'))).rejects.toThrow(
      'account changed',
    );
    expect(first.view.values).toEqual(gateValues('Confirmed'));
    expect(d.post).not.toHaveBeenCalled();
  });
  it('fails closed for older native replies, foreign projects and malformed raw shapes', async () => {
    for (const reply of [
      {},
      gateReply(gateEntry),
      gateReply(gateProject, { status: 'unknown' }),
      gateReply(gateProject, { values: { form: { kind: 'labour' } } }),
    ]) {
      const d = device();
      d.projectGateDraft.mockReturnValue(reply);
      await expect(openProjectGateDraft(gateProject)).rejects.toThrow(
        'Update the Android app',
      );
      expect(d.post).not.toHaveBeenCalled();
    }
    const d = device();
    d.projectGateDraft.mockReturnValue(gateReply());
    const session = await openProjectGateDraft(gateProject);
    for (const value of [
      gateValues('x'.repeat(16001)),
      gateValues('abc', 'x'.repeat(16001)),
      gateValues('abc', '', 'unknown'),
      gateValues('a\ud800b'),
      gateValues('abc', 'a\udc00b'),
    ])
      await expect(session.save(value)).rejects.toThrow('saved-form limits');
    expect(d.projectGateDraft.mock.calls).toHaveLength(1);
    await expect(openProjectGateDraft('another-project')).rejects.toThrow(
      'exact project',
    );
  });
  it('reuses one submission UUID after an unconfirmed bridge reply and never sends during local submit', async () => {
    const d = device();
    const attempts: Record<string, unknown>[] = [];
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'submit') {
        attempts.push(command);
        if (attempts.length === 1)
          throw Error('Submission acknowledgement lost');
        return gateReply(gateProject, {
          status: 'pending',
          token: 'queued',
          values: gateValues(),
        });
      }
      return gateReply(gateProject, { values: gateValues() });
    });
    const session = await openProjectGateDraft(gateProject);
    await expect(session.submit()).rejects.toThrow('acknowledgement lost');
    expect(session.view.status).toBe('draft');
    await session.submit();
    expect(attempts[0]?.submission).toBe(attempts[1]?.submission);
    expect(attempts[0]?.token).toBe(attempts[1]?.token);
    expect(session.view.status).toBe('pending');
    expect(session.view.values).toEqual(gateValues());
    expect(d.post).not.toHaveBeenCalled();
    await expect(session.submit()).rejects.toThrow();
    await expect(session.save(gateValues('Replace pending'))).rejects.toThrow();
  });
  it('keeps acknowledged raw until an explicit stable startAnother receives the fixed empty native seed', async () => {
    const d = device();
    const restarts: Record<string, unknown>[] = [];
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'startAnother') {
        restarts.push(command);
        if (restarts.length === 1) throw Error('Restart acknowledgement lost');
        return gateReply(gateProject, {
          token: 'next-entry',
          draftId: gateEntry,
          values: gateValues('', ''),
        });
      }
      return gateReply(gateProject, {
        status: 'done',
        values: gateValues(),
        canStartAnother: true,
      });
    });
    const session = await openProjectGateDraft(gateProject);
    expect(session.view.canStartAnother).toBe(true);
    await expect(session.startAnother()).rejects.toThrow(
      'acknowledgement lost',
    );
    expect(session.view.values).toEqual(gateValues());
    await session.startAnother();
    expect(restarts[0]?.restart).toBe(restarts[1]?.restart);
    expect(restarts[0]).not.toHaveProperty('values');
    expect(session.view.status).toBe('draft');
    expect(session.view.values).toEqual(gateValues('', ''));
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('requires acknowledged restart capability and rejects uncertain, missing-flag or wrong-seed resets', async () => {
    for (const extra of [
      { status: 'pending', canStartAnother: true },
      { status: 'sending', canStartAnother: true },
      { status: 'review', canStartAnother: true },
      { status: 'done', canStartAnother: undefined },
      { status: 'done', canStartAnother: true, conflict: true },
    ]) {
      const d = device();
      d.projectGateDraft.mockReturnValue(
        gateReply(gateProject, { values: gateValues(), ...extra }),
      );
      const session = await openProjectGateDraft(gateProject);
      expect(session.view.canStartAnother).toBe(false);
      await expect(session.startAnother()).rejects.toThrow(
        'acknowledged entry',
      );
      expect(d.projectGateDraft.mock.calls).toHaveLength(1);
    }
    const d = device();
    d.projectGateDraft.mockImplementation((command) =>
      command.action === 'startAnother'
        ? gateReply(gateProject, {
            token: 'new',
            draftId: gateEntry,
            values: gateValues('Unexpected replacement', ''),
          })
        : gateReply(gateProject, {
            status: 'done',
            values: gateValues(),
            canStartAnother: true,
          }),
    );
    const session = await openProjectGateDraft(gateProject);
    await expect(session.startAnother()).rejects.toThrow('not confirmed');
    expect(session.view.values).toEqual(gateValues());
  });
  it('reads retained entry provenance without renewing the mounted write token', async () => {
    const d = device();
    const archived = {
      id: 'a'.repeat(64),
      status: 'done',
      values: gateValues('Earlier'),
      entryId: gateEntry,
      submissionId: gateRow().key,
    };
    d.projectGateDraft.mockImplementation((command) =>
      command.action === 'history'
        ? gateReply(gateProject, {
            token: 'inspection-only',
            history: { items: [archived], next: null },
          })
        : gateReply(
            gateProject,
            command.action === 'save'
              ? { token: 'saved', values: command.values }
              : {},
          ),
    );
    const session = await openProjectGateDraft(gateProject);
    const history = await session.history();
    expect(history.items).toEqual([archived]);
    await session.save(gateValues('After review'));
    expect(d.projectGateDraft.mock.calls.at(-1)?.[0].token).toBe('gate-token');
    d.projectGateDraft.mockReturnValue(
      gateReply(gateProject, {
        history: {
          items: [{ ...archived, submissionId: 'unknown' }],
          next: null,
        },
      }),
    );
    await expect(session.history()).rejects.toThrow('could not be confirmed');
    expect(session.view.values).toEqual(gateValues('After review'));
  });
  it('claims before the one fixed mutation and preserves raw after exact acknowledgement', async () => {
    const d = device();
    const original = gateRow();
    const sending = gateRow('sending', 1);
    d.seed([original]);
    d.online();
    d.projectGateCommand.mockImplementation((command) => {
      if (command.action === 'claim') {
        d.seed([sending]);
        return { row: sending, claim: 'native-gate-claim' };
      }
      expect(command.action).toBe('resolve');
      expect(command.claim).toBe('native-gate-claim');
      expect(command.result).toEqual(gateReceipt());
      d.seed([{ ...sending, state: 'done' }]);
      return { resolved: true, acknowledged: true, projectId: gateProject };
    });
    d.post.mockImplementation(async (_path, request) => {
      expect(d.projectGateCommand.mock.calls[0]?.[0].action).toBe('claim');
      expect(JSON.parse(String(request.body))).toEqual({
        owner: 'account',
        kind: 'project-gate',
        input: original.input,
        submissionId: original.key,
      });
      return Response.json(gateReceipt());
    });
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]?.input).toEqual(original.input);
    expect(
      d.projectGateCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['claim', 'resolve']);
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('reconciles a lost first response by read-only receipt without repeating or resetting the append', async () => {
    const d = device();
    let row = gateRow();
    const raw = structuredClone(row.input);
    let receipt: ReturnType<typeof gateReceipt> | undefined;
    d.seed([row]);
    d.online();
    d.projectGateCommand.mockImplementation((command) => {
      if (command.action === 'claim') {
        row = gateRow('sending', 1);
        d.seed([row]);
        return { row, claim: 'first-claim' };
      }
      if (command.action === 'resolve') {
        expect(command.result).toEqual({});
        row = { ...row, state: 'review' };
        d.seed([row]);
        return { resolved: true, acknowledged: false };
      }
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'a'.repeat(64) };
      expect(command.action).toBe('reconcile');
      expect(command.receiptProof).toBe('a'.repeat(64));
      expect(command.result).toEqual(receipt);
      row = { ...row, state: 'done' };
      d.seed([row]);
      return { reconciled: true, acknowledged: true, projectId: gateProject };
    });
    d.post.mockImplementation(async (_path, request) => {
      const envelope = JSON.parse(String(request.body));
      expect(envelope.input).toEqual(raw);
      expect(envelope.submissionId).toBe(row.key);
      expect(envelope).not.toHaveProperty('receiptOnly');
      if (envelope.kind === 'project-gate') {
        receipt = gateReceipt(row);
        throw Error('Response lost after insert');
      }
      expect(envelope.kind).toBe('project-gate-receipt');
      return Response.json(receipt);
    });
    await syncEditors();
    expect((await phoneRows())[0]?.state).toBe('review');
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(2);
    expect((await phoneRows())[0]?.state).toBe('done');
    expect((await phoneRows())[0]?.input).toEqual(raw);
    expect(
      d.projectGateCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['claim', 'resolve', 'prepareReceipt', 'reconcile']);
    expect(
      d.requests.some((request) => request.rows || request.projectGateDraft),
    ).toBe(false);
  });
  it('keeps missing, mismatched and old-server receipts held without generic fallback or repeated polling', async () => {
    for (const response of [
      { ok: false, message: 'Missing receipt' },
      { ...gateReceipt(), submissionId: gateEntry },
      { ...gateReceipt(), projectId: gateEntry },
      { ...gateReceipt(), version: 1 },
    ]) {
      const d = device();
      const row = gateRow('review', 1);
      d.seed([row]);
      d.online();
      d.projectGateCommand.mockImplementation((command) =>
        command.action === 'prepareReceipt'
          ? { row, receiptProof: 'b'.repeat(64) }
          : { reconciled: true, acknowledged: false },
      );
      d.post.mockResolvedValue(Response.json(response));
      await syncEditors();
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(1);
      expect((await phoneRows())[0]).toEqual(row);
      expect(JSON.parse(String(d.post.mock.calls[0]?.[1].body)).kind).toBe(
        'project-gate-receipt',
      );
      expect(
        d.requests.some((request) => request.rows || request.projectGateDraft),
      ).toBe(false);
    }
    const d = device();
    const row = gateRow('review', 1);
    d.seed([row]);
    d.online();
    d.projectGateCommand.mockImplementation((command) =>
      command.action === 'prepareReceipt'
        ? { row, receiptProof: 'b'.repeat(64) }
        : { reconciled: true, acknowledged: false },
    );
    d.post.mockResolvedValue(
      Response.json({ message: 'Unsupported kind' }, { status: 422 }),
    );
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toEqual(row);
  });
  it('denies changed input, epoch or unsupported native receipt provenance before HTTP', async () => {
    const original = gateRow('review', 1);
    const wrongRaw = structuredClone(original);
    (wrongRaw.input.values as Record<string, unknown>).description =
      'Different original';
    const wrongEpoch = structuredClone(original);
    wrongEpoch.projectGate!.epoch = gateEntry;
    const old = gateRow('sending');
    for (const row of [wrongRaw, wrongEpoch, old]) {
      const d = device();
      d.seed([original]);
      d.online();
      d.projectGateCommand.mockReturnValue({
        row,
        receiptProof: 'c'.repeat(64),
      });
      await syncEditors();
      expect(d.post).not.toHaveBeenCalled();
      expect((await phoneRows())[0]).toEqual(original);
    }
    const d = device();
    const pending = gateRow();
    d.seed([pending]);
    d.online();
    d.projectGateCommand.mockReturnValue({ row: old, claim: 'old-native' });
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('does not probe pre-wrapper uncertain entries and keeps legacy and protected originals out of generic discard or submit', async () => {
    const d = device();
    const old = gateRow('review');
    const legacy = { ...gateRow('sending'), key: gateEntry };
    delete legacy.projectGate;
    d.seed([old, legacy]);
    d.online();
    expect(canCheckProjectGateReceipt(old)).toBe(false);
    expect(canCheckProjectGateReceipt(legacy)).toBe(false);
    await syncEditors();
    expect(d.post).not.toHaveBeenCalled();
    expect(d.projectGateCommand).not.toHaveBeenCalled();
    await expect(removeReviewed(old.key)).rejects.toThrow('remains saved');
    await expect(submitDraft(old.key)).rejects.toThrow('gate entry');
    await expect(removeReviewed(legacy.key)).rejects.toThrow('remains saved');
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
  it('requires Sync and current generation around preparation and does not reconcile a changed native proof', async () => {
    const d = device();
    const row = gateRow('review', 1);
    d.seed([row]);
    await syncEditors();
    expect(d.projectGateCommand).not.toHaveBeenCalled();
    d.online();
    d.changeBeforeWrite();
    await syncEditors();
    expect(d.projectGateCommand).not.toHaveBeenCalled();
    expect(d.post).not.toHaveBeenCalled();
    const changed = device();
    changed.seed([row]);
    changed.online();
    changed.projectGateCommand.mockImplementation((command) => {
      if (command.action === 'prepareReceipt')
        return { row, receiptProof: 'd'.repeat(64) };
      throw Error('Source or read grant changed');
    });
    changed.post.mockResolvedValue(Response.json(gateReceipt(row)));
    await syncEditors();
    expect((await phoneRows())[0]).toEqual(row);
    const toggled = device();
    toggled.seed([row]);
    toggled.online();
    toggled.projectGateCommand.mockImplementation(() => {
      toggled.offline();
      return { row, receiptProof: 'd'.repeat(64) };
    });
    await syncEditors();
    expect(toggled.post).not.toHaveBeenCalled();
    expect((await phoneRows())[0]).toEqual(row);
  });
  it('shares one bounded receipt pass with planning saves and leaves every miss unchanged', async () => {
    const d = device();
    const rows: PhoneRow[] = Array.from({ length: 6 }, (_, i) =>
      i % 2 === 0
        ? {
            ...gateRow('review', 1),
            key: `88888888-8888-4888-8888-${i.toString().padStart(12, '0')}`,
          }
        : receiptPlanningRow('review', i),
    );
    d.seed(rows);
    d.online();
    const now = vi.spyOn(Date, 'now').mockReturnValue(100000);
    const command = (value: Record<string, unknown>) =>
      value.action === 'prepareReceipt'
        ? {
            row: rows.find((row) => row.key === value.key),
            receiptProof: 'e'.repeat(64),
          }
        : { reconciled: true, acknowledged: false };
    d.projectGateCommand.mockImplementation(command);
    d.projectScheduleCommand.mockImplementation(command);
    d.post.mockResolvedValue(
      Response.json({ ok: false, message: 'Missing receipt' }),
    );
    try {
      await syncEditors();
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(4);
      now.mockReturnValue(160001);
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(8);
      const sent = d.post.mock.calls.map(([, request]) =>
        JSON.parse(String(request.body)),
      );
      expect(new Set(sent.map((item) => item.submissionId)).size).toBe(6);
      expect(new Set(sent.map((item) => item.kind))).toEqual(
        new Set(['project-schedule-receipt', 'project-gate-receipt']),
      );
      expect(await phoneRows()).toEqual(rows);
    } finally {
      now.mockRestore();
    }
  });
});

describe('repeated offline gate entry sessions', () => {
  it('distinguishes explicit initial admission from old missing capability and pins the first allocated draft ID', async () => {
    const d = device();
    d.projectGateDraft.mockImplementation((command) =>
      gateReply(
        gateProject,
        command.action === 'save'
          ? { token: 'saved', draftId: gateEntry, values: command.values }
          : {},
      ),
    );
    const session = await openProjectGateDraft(gateProject);
    expect(session.view.draftId).toBeNull();
    expect(session.view.canSaveDraft).toBe(true);
    expect(session.view.canSubmit).toBe(true);
    await expect(session.submit()).rejects.toThrow('current admission');
    await session.save(gateValues('First entry'));
    expect(session.view.draftId).toBe(gateEntry);
    expect(session.view.canSubmit).toBe(true);
    d.projectGateDraft.mockReturnValue(
      gateReply(gateProject, {
        token: 'wrong-source',
        draftId: gateProject,
        values: gateValues('Overwrite'),
      }),
    );
    await expect(session.save(gateValues('Overwrite'))).rejects.toThrow(
      'not confirmed',
    );
    expect(session.view.draftId).toBe(gateEntry);
    expect(session.view.values).toEqual(gateValues('First entry'));
    const old = device();
    old.projectGateDraft.mockReturnValue(
      gateReply(gateProject, {
        draftId: undefined,
        canSaveDraft: undefined,
        canSubmit: undefined,
        canWriteNext: undefined,
      }),
    );
    const unsupported = await openProjectGateDraft(gateProject);
    expect(unsupported.view.canSaveDraft).toBe(false);
    expect(unsupported.view.canSubmit).toBe(false);
    await expect(
      unsupported.save(gateValues('No compatibility overwrite')),
    ).rejects.toThrow('current admission');
    expect(old.projectGateDraft.mock.calls).toHaveLength(1);
  });
  it('keeps raw capture independent of a delivery hold but does not silently renew Submit on later save or history replies', async () => {
    const d = device();
    let readable = false;
    let current = gateValues('Draft B');
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'save')
        current = command.values as ReturnType<typeof gateValues>;
      return gateReply(gateProject, {
        values: command.action === 'history' ? null : current,
        token: command.action === 'save' ? 'new-raw-token' : 'read-token',
        draftId: gateEntry,
        canSaveDraft: true,
        canSubmit: command.action === 'read' ? readable : true,
        ...(command.action === 'history'
          ? { history: { items: [], next: null } }
          : {}),
      });
    });
    const held = await openProjectGateDraft(gateProject);
    expect(held.view.canSaveDraft).toBe(true);
    expect(held.view.canSubmit).toBe(false);
    await held.save(gateValues('B captured during uncertainty'));
    await held.history();
    expect(held.view.values).toEqual(
      gateValues('B captured during uncertainty'),
    );
    expect(held.view.canSubmit).toBe(false);
    await expect(held.submit()).rejects.toThrow('current admission');
    expect(
      d.projectGateDraft.mock.calls.some(
        ([command]) => command.action === 'submit',
      ),
    ).toBe(false);
    readable = true;
    const reviewed = await openProjectGateDraft(gateProject);
    expect(reviewed.view.canSubmit).toBe(true);
    expect(reviewed.view.draftId).toBe(gateEntry);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('retries one explicit next request after lost acknowledgement without changing token or UUID during history inspection', async () => {
    const d = device();
    const calls: Record<string, unknown>[] = [];
    const old = gateValues('Queued original A');
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'writeNext') {
        calls.push(command);
        if (calls.length === 1) throw Error('Next acknowledgement lost');
        return gateReply(gateProject, {
          token: 'next-token',
          draftId: gateEntry,
          values: gateValues('', ''),
          canSubmit: false,
        });
      }
      if (command.action === 'history')
        return gateReply(gateProject, {
          token: 'inspection-only',
          draftId: gateEntry,
          history: {
            items: [
              {
                id: gateRow().key,
                status: 'pending',
                values: old,
                submissionId: gateRow().key,
              },
            ],
            next: null,
          },
        });
      return gateReply(gateProject, {
        status: 'pending',
        values: old,
        canWriteNext: true,
      });
    });
    const session = await openProjectGateDraft(gateProject);
    await expect(session.writeNext()).rejects.toThrow('acknowledgement lost');
    expect(session.view.values).toEqual(old);
    expect(session.view.status).toBe('pending');
    await session.history();
    await session.writeNext();
    expect(calls).toHaveLength(2);
    expect(calls[0]?.next).toBe(calls[1]?.next);
    expect(calls[0]?.token).toBe('gate-token');
    expect(calls[1]?.token).toBe('gate-token');
    expect(calls[0]).not.toHaveProperty('values');
    expect(session.view.values).toEqual(gateValues('', ''));
    expect(session.view.draftId).toBe(gateEntry);
    expect(session.view.canSaveDraft).toBe(true);
    expect(session.view.canSubmit).toBe(false);
    expect(d.requests.some((request) => request.rows)).toBe(false);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('does not clear original fields or silently adopt B when a lost next request is retried after another binding edited B', async () => {
    const d = device();
    let attempt = 0;
    const calls: Record<string, unknown>[] = [];
    const original = gateValues('Original A');
    d.projectGateDraft.mockImplementation((command) => {
      if (command.action === 'writeNext') {
        calls.push(command);
        if (++attempt === 1) throw Error('Next acknowledgement lost');
        return gateReply(gateProject, {
          token: 'B-edited',
          draftId: gateEntry,
          values: gateValues('B edited elsewhere'),
        });
      }
      return gateReply(gateProject, {
        status: 'review',
        values: original,
        canWriteNext: true,
      });
    });
    const session = await openProjectGateDraft(gateProject);
    await expect(session.writeNext()).rejects.toThrow('lost');
    await expect(session.writeNext()).rejects.toThrow('not confirmed');
    expect(calls[0]?.next).toBe(calls[1]?.next);
    expect(calls[0]?.token).toBe(calls[1]?.token);
    expect(session.view.values).toEqual(original);
    expect(session.view.draftId).toBe(gateProject);
    expect(session.view.status).toBe('review');
  });
  it('requires explicit native next admission and a genuinely different blank source before acknowledging a switch', async () => {
    for (const status of ['pending', 'sending', 'review', 'done'] as const) {
      const d = device();
      d.projectGateDraft.mockReturnValue(
        gateReply(gateProject, {
          status,
          values: gateValues(),
          canWriteNext: undefined,
        }),
      );
      const session = await openProjectGateDraft(gateProject);
      expect(session.view.canWriteNext).toBe(false);
      await expect(session.writeNext()).rejects.toThrow('durably queued');
      expect(d.projectGateDraft.mock.calls).toHaveLength(1);
    }
    for (const wrong of [
      { draftId: gateProject },
      { draftId: gateEntry, token: 'gate-token' },
      { draftId: gateEntry, canSaveDraft: false },
      { draftId: gateEntry, values: gateValues('', 'not blank') },
    ]) {
      const d = device();
      d.projectGateDraft.mockImplementation((command) =>
        command.action === 'writeNext'
          ? gateReply(gateProject, {
              token: 'next-token',
              values: gateValues('', ''),
              ...wrong,
            })
          : gateReply(gateProject, {
              status: 'pending',
              values: gateValues(),
              canWriteNext: true,
            }),
      );
      const session = await openProjectGateDraft(gateProject);
      await expect(session.writeNext()).rejects.toThrow('not confirmed');
      expect(session.view.values).toEqual(gateValues());
    }
    const d = device();
    d.projectGateDraft.mockReturnValue(
      gateReply(gateProject, { values: gateValues(), canWriteNext: true }),
    );
    const draft = await openProjectGateDraft(gateProject);
    await expect(draft.writeNext()).rejects.toThrow('durably queued');
    expect(d.projectGateDraft.mock.calls).toHaveLength(1);
  });
  it('requires current generation and original account before the next transition reaches native storage', async () => {
    const d = device();
    d.projectGateDraft.mockReturnValue(
      gateReply(gateProject, {
        status: 'pending',
        values: gateValues(),
        canWriteNext: true,
      }),
    );
    const session = await openProjectGateDraft(gateProject);
    d.changeBeforeWrite();
    await expect(session.writeNext()).rejects.toThrow('Workspace changed');
    expect(d.projectGateDraft.mock.calls).toHaveLength(1);
    expect(session.view.values).toEqual(gateValues());
    vi.stubGlobal('document', {
      querySelector: () => ({ dataset: { editorOwner: 'another-owner' } }),
    });
    await expect(session.writeNext()).rejects.toThrow('account changed');
    expect(d.projectGateDraft.mock.calls).toHaveLength(1);
  });
  it('accepts status-aware original history but never invents a server entry ID for uncertain or pending copies', async () => {
    const d = device();
    const entries = ['pending', 'sending', 'review', 'done'].map(
      (status, i) => ({
        id: `99999999-9999-4999-8999-${i.toString().padStart(12, '0')}`,
        status,
        values: gateValues(`Entry ${i}`),
        submissionId: `99999999-9999-4999-8999-${i.toString().padStart(12, '0')}`,
        ...(status === 'done' ? { entryId: gateEntry } : {}),
      }),
    );
    d.projectGateDraft.mockImplementation((command) =>
      gateReply(gateProject, {
        values: command.action === 'history' ? null : gateValues(),
        draftId: gateProject,
        ...(command.action === 'history'
          ? {
              token: 'not-a-write-renewal',
              history: { items: entries, next: null },
            }
          : {}),
      }),
    );
    const session = await openProjectGateDraft(gateProject);
    expect((await session.history()).items).toEqual(entries);
    d.projectGateDraft.mockReturnValue(
      gateReply(gateProject, {
        history: { items: [{ ...entries[0], entryId: gateEntry }], next: null },
      }),
    );
    await expect(session.history()).rejects.toThrow('could not be confirmed');
    expect(session.view.values).toEqual(gateValues());
    expect(session.view.draftId).toBe(gateProject);
  });
  it('defers a waiting pending entry once per foreground pass without spinning or blocking another project', async () => {
    const d = device();
    const waiting = gateRow();
    const other = gateRow();
    other.key = gateEntry;
    other.input.projectId = gateEntry;
    other.projectGate!.sourceId = `gate_add:${gateEntry}`;
    let rows = [waiting, other];
    d.seed(rows);
    d.online();
    d.projectGateCommand.mockImplementation((command) => {
      if (command.key === waiting.key) {
        expect(command.action).toBe('claim');
        return { held: true };
      }
      if (command.action === 'claim') {
        const sending = {
          ...other,
          state: 'sending' as const,
          projectGate: { ...other.projectGate!, receiptVersion: 1 as const },
        };
        rows = [waiting, sending];
        d.seed(rows);
        return { row: sending, claim: 'other-project-claim' };
      }
      expect(command.action).toBe('resolve');
      rows = [waiting, { ...other, state: 'done' }];
      d.seed(rows);
      return { resolved: true, acknowledged: true };
    });
    d.post.mockResolvedValue(Response.json(gateReceipt(other)));
    await syncEditors();
    expect(
      d.projectGateCommand.mock.calls.filter(
        ([command]) => command.key === waiting.key,
      ),
    ).toHaveLength(1);
    expect(
      d.projectGateCommand.mock.calls.map(([command]) => command.action),
    ).toEqual(['claim', 'claim', 'resolve']);
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toEqual(waiting);
    expect((await phoneRows())[1]?.state).toBe('done');
    expect(d.requests.some((request) => request.rows)).toBe(false);
  });
});

describe('Won lead project link acknowledgments', () => {
  const leadId = '11111111-1111-4111-8111-111111111111';
  const projectId = '22222222-2222-4222-8222-222222222222';
  const queue = (version: number) =>
    saveWork({
      key: crypto.randomUUID(),
      kind: 'project',
      label: 'Synthetic project',
      state: 'pending',
      input: { leadId, version },
    });
  it('keeps the returned project ID and the source lead after confirmation', async () => {
    const d = device();
    await queue(7);
    d.post.mockResolvedValueOnce(Response.json({ ok: true, projectId }));
    d.online();
    await syncEditors();
    await syncEditors();
    expect(d.post).toHaveBeenCalledTimes(1);
    expect((await phoneRows())[0]).toMatchObject({
      state: 'done',
      remote: projectId,
      input: { leadId, version: 7 },
    });
  });
  it.each([
    { ok: true },
    { ok: true, projectId: 'invalid' },
    { ok: 'true', projectId },
    { ok: false, projectId },
  ])(
    'holds unconfirmed links and dependent changes for review %o',
    async (response) => {
      const d = device();
      await queue(7);
      await queue(8);
      d.post.mockResolvedValueOnce(Response.json(response));
      d.online();
      await syncEditors();
      await syncEditors();
      expect(d.post).toHaveBeenCalledTimes(1);
      const rows = await phoneRows();
      expect(rows[0]).toMatchObject({
        state: 'review',
        input: { leadId, version: 7 },
      });
      expect(rows[1]?.state).toBe('pending');
    },
  );
});

describe('bundled site drafts', () => {
  const projectId = crypto.randomUUID();
  const plan = { operation: 'plan', projectId } as const;
  const round = {
    operation: 'curing',
    projectId,
    planId: crypto.randomUUID(),
    roundAt: '2026-12-24T07:00:00+05:30',
  } as const;
  const material = {
    operation: 'materials',
    projectId,
    stageId: crypto.randomUUID(),
    index: 0,
    workTitle: 'Footing',
  } as const;

  it('retains raw edits across reopen and queues one original without sending', async () => {
    const d = device();
    d.bundled(false);
    const editor = await openSitePreparation(plan);
    const raw = {
      title: '  Concrete  ',
      spec_reference: '',
      stage_id: crypto.randomUUID(),
      starts_on: '2026-12-24',
    };
    await Promise.all([
      editor.write({ title: 'first' }, false),
      editor.write(raw, false),
    ]);
    const reopened = await openSitePreparation(plan);
    expect(reopened.initial).toEqual(raw);
    expect(reopened.key).toBe(editor.key);
    expect((await phoneRows())[0]?.state).toBe('draft');
    await expect(submitDraft(editor.key)).rejects.toThrow();
    const values = {
      ...raw,
      spec_reference: 'Clause 9',
      ends_on: '2027-04-23',
      round_times: '07:00,12:00,17:00',
      grace_minutes: '60',
    };
    await reopened.write(values, true);
    await expect(reopened.write(values, true)).rejects.toThrow();
    await expect(openSitePreparation(plan)).rejects.toThrow('already saved');
    expect(
      (await phoneRows()).map((row) => [row.key, row.state, row.input]),
    ).toEqual([
      [
        editor.key,
        'pending',
        { operation: 'plan', projectId, target: {}, values },
      ],
    ]);
    expect(d.post).not.toHaveBeenCalled();
  });
  it('isolates work indices and rejects stale edits or a renamed work item', async () => {
    const d = device();
    d.bundled(false);
    const a = await openSitePreparation(material);
    const b = await openSitePreparation(material);
    const lines = JSON.stringify([
      { quantity: '1.', item: '  sand ', source: 'manual' },
    ]);
    await a.write({ lines }, false);
    await expect(b.write({ lines: '[]' }, false)).rejects.toThrow('changed');
    await expect(
      openSitePreparation({ ...material, workTitle: 'Roof' }),
    ).rejects.toThrow('changed');
    expect(
      (await openSitePreparation({ ...material, index: 1 })).initial,
    ).toBeUndefined();
    const restored = await openSitePreparation(material);
    expect(restored.initial).toEqual({ lines });
    const items = JSON.stringify([
      { item: 'sand', quantity: '1', unit: 'kg', required_date: '2026-12-26' },
    ]);
    await restored.write({ items }, true);
    expect((await phoneRows())[0]?.input).toEqual({
      operation: 'materials',
      projectId,
      target: { stageId: material.stageId, index: 0 },
      values: { items },
    });
  });
  it('reopens verified photo bytes independently of remarks and retains them on queue', async () => {
    const d = device(0, true);
    d.bundled(false);
    const editor = await openSitePreparation(round);
    await editor.write(
      { remarks: '' },
      false,
      new File(['photo'], 'curing.jpg', { type: 'image/jpeg' }),
    );
    await editor.write({ remarks: '  wet ' }, false);
    const restored = await openSitePreparation(round);
    expect(restored.photoName).toBe('curing.jpg');
    expect(restored.initial?.remarks).toBe('  wet ');
    expect(
      (
        await openSitePreparation({
          ...round,
          roundAt: '2026-12-24T12:00:00+05:30',
        })
      ).initial,
    ).toBeUndefined();
    await restored.write({ remarks: '  wet ' }, true);
    const row = (await phoneRows())[0]!;
    expect(row.key).toBe(editor.key);
    expect(await (await readAttachment(row)).text()).toBe('photo');
    expect(row.input.values).toEqual({
      plan_id: round.planId,
      round_at: round.roundAt,
      remarks: '  wet ',
    });
  });
  it('preserves the existing copy when the storage generation changes', async () => {
    const d = device();
    d.bundled(false);
    const editor = await openSitePreparation(plan);
    await editor.write({ title: 'first' }, false);
    d.changeBeforeWrite();
    await expect(editor.write({ title: 'second' }, false)).rejects.toThrow();
    expect((await phoneRows())[0]?.input.values).toEqual({ title: 'first' });
  });
});
