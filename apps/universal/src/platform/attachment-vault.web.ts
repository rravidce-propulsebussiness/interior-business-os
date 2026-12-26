import {
  attachmentAdditionalData,
  safeAttachmentName,
  validateAttachment,
  validateAttachmentBytes,
} from './device-policy.ts';
import type { DeviceScope } from './device-policy.ts';
import type { LocalAttachment } from './device-types.ts';

type SealedAttachment = {
  id: string;
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};

export function createBrowserAttachmentVault(owner: DeviceScope) {
  let database: Promise<IDBDatabase> | null = null;
  const active = new Set<IDBTransaction>();
  const open = () =>
    (database ??= (async () => {
      owner.check();
      if (!globalThis.crypto?.subtle || typeof indexedDB === 'undefined')
        throw new Error(
          'Encrypted attachments require a secure browser with IndexedDB and WebCrypto',
        );
      const hash = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(
          JSON.stringify([
            owner.mode,
            owner.scope.userId,
            owner.scope.organizationId,
          ]),
        ),
      );
      const suffix = [...new Uint8Array(hash)]
        .map((value) => value.toString(16).padStart(2, '0'))
        .join('');
      owner.check();
      return new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(
          `business-os-v3-attachments-${suffix}`,
          1,
        );
        let cancelled = false;
        request.onupgradeneeded = () =>
          request.result.createObjectStore('files', { keyPath: 'id' });
        request.onerror = () =>
          reject(
            new Error('Persistent browser attachment storage is unavailable'),
          );
        request.onblocked = () => {
          cancelled = true;
          reject(
            new Error('Attachment database upgrade is blocked by another tab'),
          );
        };
        request.onsuccess = () => {
          const db = request.result;
          if (cancelled) {
            db.close();
            return;
          }
          try {
            owner.check();
          } catch (error) {
            db.close();
            reject(error);
            return;
          }
          db.onversionchange = () => db.close();
          resolve(db);
        };
      });
    })());

  async function transact<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore, setResult: (value: T) => void) => void,
  ): Promise<T> {
    const db = await open();
    owner.check(mode === 'readwrite' ? 'workspace:draft' : 'workspace:read');
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('files', mode);
      active.add(tx);
      let result: T;
      tx.oncomplete = () => {
        active.delete(tx);
        resolve(result);
      };
      tx.onabort = () => {
        active.delete(tx);
        reject(new Error('Attachment transaction aborted'));
      };
      tx.onerror = () => {
        active.delete(tx);
        reject(new Error('Attachment transaction failed'));
      };
      try {
        work(tx.objectStore('files'), (value) => {
          result = value;
        });
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  async function save(
    bytes: Uint8Array,
    name: string,
    mimeType: string,
  ): Promise<LocalAttachment> {
    owner.check('workspace:draft');
    validateAttachmentBytes(bytes, mimeType);
    const attachment: LocalAttachment = Object.freeze({
      version: 1,
      id: crypto.randomUUID(),
      scope: owner.scope,
      mode: owner.mode,
      name: safeAttachmentName(name),
      mimeType,
      byteLength: bytes.byteLength,
    });
    // The browser stores a non-extractable CryptoKey using structured clone, never a raw key string.
    // Same-origin scripts can still invoke the key: CSP, XSS prevention, and device policy remain required.
    const key = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: attachmentAdditionalData(
          attachment,
        ) as Uint8Array<ArrayBuffer>,
      },
      key,
      new Uint8Array(bytes),
    );
    owner.check('workspace:draft');
    await transact<void>('readwrite', (store) => {
      store.add({
        id: attachment.id,
        key,
        iv,
        ciphertext,
      } satisfies SealedAttachment);
    });
    owner.check('workspace:draft');
    return attachment;
  }

  async function read(attachment: LocalAttachment): Promise<Uint8Array> {
    validateAttachment(attachment, owner);
    const value = await transact<SealedAttachment | undefined>(
      'readonly',
      (store, setResult) => {
        const request = store.get(attachment.id);
        request.onsuccess = () =>
          setResult(request.result as SealedAttachment | undefined);
      },
    );
    if (
      !value ||
      value.key.type !== 'secret' ||
      value.key.extractable ||
      value.key.algorithm.name !== 'AES-GCM'
    ) {
      throw new Error(
        'Encrypted attachment or its key is unavailable; recovery is required',
      );
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: value.iv,
            additionalData: attachmentAdditionalData(
              attachment,
            ) as Uint8Array<ArrayBuffer>,
          },
          value.key,
          value.ciphertext,
        ),
      );
    } catch {
      throw new Error('Attachment failed integrity verification');
    }
    validateAttachment(attachment, owner);
    validateAttachmentBytes(bytes, attachment.mimeType);
    if (bytes.byteLength !== attachment.byteLength)
      throw new Error('Attachment length mismatch');
    return bytes;
  }

  async function remove(attachment: LocalAttachment): Promise<void> {
    validateAttachment(attachment, owner);
    owner.check('workspace:draft');
    await transact<void>('readwrite', (store) => {
      store.delete(attachment.id);
    });
    owner.check('workspace:draft');
  }
  async function close(): Promise<void> {
    for (const tx of active) {
      try {
        tx.abort();
      } catch {
        /* Already settled. */
      }
    }
    if (database) {
      // DeviceServices retires the owner before closing this vault. A queued
      // IndexedDB open must not delay workspace retirement; close a late result.
      void database
        .then((db) => db.close())
        .catch(() => {
          /* Opening failed or scope retired. */
        });
    }
  }
  return { save, read, remove, close };
}
