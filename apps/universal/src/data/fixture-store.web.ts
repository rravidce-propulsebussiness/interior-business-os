import type { LocalDraft } from './draft-store';
import { validateDraftWrite } from './draft-store';
import type { Entry } from './outbox';
import { newEntry, sameOriginal } from './outbox';
import type { FixtureStore } from './fixture';
import { fixtureCommand } from './fixture';
import { decodeLeadDirectory } from './lead-directory';
import type { LeadSummary } from './lead-directory';
import { fixtureLeadRows, leadFixtureScope } from './lead-fixture';

// Synthetic records only. Real tenant data must not enter this unencrypted store.
function open(): Promise<FixtureStore> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('business-os-v3-development-fixture', 3);
    let abandoned = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('outbox')) {
        request.result.createObjectStore('outbox', { keyPath: 'id' });
      }
      if (!request.result.objectStoreNames.contains('lead-directory')) {
        request.result.createObjectStore('lead-directory');
      }
      if (!request.result.objectStoreNames.contains('drafts')) {
        request.result.createObjectStore('drafts');
      }
    };
    request.onerror = () => reject(new Error('Cannot open fixture database'));
    request.onblocked = () => {
      abandoned = true;
      reject(new Error('Fixture database upgrade blocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (abandoned) { db.close(); return; }
      db.onversionchange = () => { db.close(); opened = undefined; };
      function readOrEnqueue(write: true): Promise<Entry>;
      function readOrEnqueue(write: false): Promise<Entry | null>;
      function readOrEnqueue(write: boolean): Promise<Entry | null> {
        return new Promise((done, fail) => {
          const tx = db.transaction('outbox', write ? 'readwrite' : 'readonly');
          const store = tx.objectStore('outbox');
          const read = store.get(fixtureCommand.id);
          let result: Entry | null = null;
          tx.oncomplete = () => done(result);
          tx.onabort = () => fail(new Error('Fixture transaction aborted'));
          tx.onerror = () => fail(new Error('Fixture transaction failed'));
          read.onsuccess = () => {
            const existing = read.result as Entry | undefined;
            if (existing && !sameOriginal(existing, fixtureCommand)) {
              tx.abort();
              return;
            }
            if (existing) result = existing;
            else if (write) {
              result = newEntry(fixtureCommand);
              store.add(result);
            }
          };
        });
      }
      function listLeads(): Promise<LeadSummary[]> {
        return new Promise((done, fail) => {
          const tx = db.transaction('lead-directory', 'readwrite');
          const store = tx.objectStore('lead-directory');
          const request = store.get('synthetic-v1');
          let rows: LeadSummary[] = [];
          tx.oncomplete = () => done(rows);
          tx.onabort = () => fail(new Error('Lead directory transaction aborted'));
          tx.onerror = () => fail(new Error('Lead directory transaction failed'));
          request.onsuccess = () => {
            try {
              if (request.result === undefined) {
                rows = fixtureLeadRows();
                store.add({
                  mobileScope: leadFixtureScope.userId + ':' + leadFixtureScope.organizationId,
                  version: 'a'.repeat(64),
                  options: { module: 'leads', props: { directoryComplete: true, count: rows.length, rows } },
                }, 'synthetic-v1');
              } else {
                rows = decodeLeadDirectory(request.result, leadFixtureScope).rows;
              }
            } catch {
              tx.abort();
            }
          };
        });
      }
      function readDraft(write?: { expected: number | null; body: string }): Promise<LocalDraft | null> {
        return new Promise((done, fail) => {
          if (write) validateDraftWrite(write.expected, write.body);
          const tx = db.transaction('drafts', write ? 'readwrite' : 'readonly');
          const store = tx.objectStore('drafts');
          const key = leadFixtureScope.userId + ':' + leadFixtureScope.organizationId + ':new-lead';
          const request = store.get(key);
          let result: LocalDraft | null = null;
          tx.oncomplete = () => done(result);
          tx.onabort = () => fail(new Error('Draft changed or storage transaction aborted'));
          tx.onerror = () => fail(new Error('Draft storage failed'));
          request.onsuccess = () => {
            try {
              const existing = request.result as LocalDraft | undefined;
              if (existing !== undefined) {
                validateDraftWrite(existing.revision, existing.body);
                result = existing;
              }
              if (!write) return;
              if ((existing?.revision ?? null) !== write.expected) { tx.abort(); return; }
              result = { revision: (write.expected ?? 0) + 1, body: write.body };
              store.put(result, key);
            } catch { tx.abort(); }
          };
        });
      }
      resolve({
        read: () => readOrEnqueue(false),
        enqueue: () => readOrEnqueue(true),
        listLeads,
        readLeadDraft: () => readDraft(),
        saveLeadDraft: async (expected, body) => {
          const result = await readDraft({ expected, body });
          if (!result) throw Error('Draft was not saved');
          return result;
        },
      });
    };
  });
}

let opened: Promise<FixtureStore> | undefined;
export function openFixtureStore(): Promise<FixtureStore> {
  return (opened ??= open().catch((error: unknown) => {
    opened = undefined;
    throw error;
  }));
}
