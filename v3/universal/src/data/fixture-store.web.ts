import type { Entry } from './outbox';
import { newEntry, sameOriginal } from './outbox';
import type { FixtureStore } from './fixture';
import { fixtureCommand } from './fixture';

// Synthetic records only. Real tenant data must not enter this unencrypted store.
function open(): Promise<FixtureStore> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('business-os-v3-development-fixture', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('outbox', { keyPath: 'id' });
    };
    request.onerror = () => reject(new Error('Cannot open fixture database'));
    request.onblocked = () => reject(new Error('Fixture database upgrade blocked'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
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
      resolve({ read: () => readOrEnqueue(false), enqueue: () => readOrEnqueue(true) });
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
