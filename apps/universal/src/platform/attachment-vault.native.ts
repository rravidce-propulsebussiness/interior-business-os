import {
  AESEncryptionKey,
  AESSealedData,
  aesDecryptAsync,
  aesEncryptAsync,
  digestStringAsync,
  CryptoDigestAlgorithm,
  randomUUID,
} from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { createTemporaryExportResource } from './temporary-export-policy.ts';
import { withTemporaryNativeExport } from './temporary-export-maintenance.native.ts';
import {
  attachmentAdditionalData,
  attachmentExtension,
  isSandboxCacheUri,
  MAX_ATTACHMENT_BYTES,
  safeAttachmentName,
  validateAttachment,
  validateAttachmentBytes,
} from './device-policy.ts';
import type { DeviceScope } from './device-policy.ts';
import type { LocalAttachment } from './device-types.ts';

export function createNativeAttachmentVault(owner: DeviceScope) {
  let exportsClosed = false;
  let location: Promise<{
    directory: Directory;
    cache: Directory;
    hash: string;
  }> | null = null;
  const getLocation = () =>
    (location ??= (async () => {
      owner.check();
      if (!(await SecureStore.isAvailableAsync()))
        throw new Error('Secure attachment key storage is unavailable');
      const hash = await digestStringAsync(
        CryptoDigestAlgorithm.SHA256,
        JSON.stringify([
          owner.mode,
          owner.scope.userId,
          owner.scope.organizationId,
        ]),
      );
      owner.check();
      const directory = new Directory(
        Paths.document,
        'business-os-v3-attachments',
        hash,
      );
      const cache = new Directory(Paths.cache, 'business-os-v3-exports', hash);
      directory.create({ intermediates: true, idempotent: true });
      cache.create({ intermediates: true, idempotent: true });
      // Startup maintenance handles other owners without interrupting live OS handoffs.
      return { directory, cache, hash };
    })());
  const keyName = (hash: string, id: string) => `v3.attachment.${hash}.${id}`;
  const removeFile = (file: File) => {
    try {
      if (file.exists) file.delete();
    } catch {
      /* Cache cleanup can retry on next open. */
    }
  };

  async function saveBytes(
    bytes: Uint8Array,
    name: string,
    mimeType: string,
  ): Promise<LocalAttachment> {
    owner.check('workspace:draft');
    validateAttachmentBytes(bytes, mimeType);
    const attachment: LocalAttachment = Object.freeze({
      version: 1,
      id: randomUUID(),
      scope: owner.scope,
      mode: owner.mode,
      name: safeAttachmentName(name),
      mimeType,
      byteLength: bytes.byteLength,
    });
    const { directory, hash } = await getLocation();
    const file = new File(directory, `${attachment.id}.sealed`);
    const secretName = keyName(hash, attachment.id);
    try {
      const key = await AESEncryptionKey.generate();
      const sealed = await aesEncryptAsync(bytes, key, {
        nonce: { length: 12 },
        tagLength: 16,
        additionalData: attachmentAdditionalData(attachment),
      });
      owner.check('workspace:draft');
      await SecureStore.setItemAsync(secretName, await key.encoded('hex'), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      owner.check('workspace:draft');
      file.create({ overwrite: false });
      await file.write(await sealed.combined());
      owner.check('workspace:draft');
      return attachment;
    } catch (error) {
      removeFile(file);
      await SecureStore.deleteItemAsync(secretName).catch(() => undefined);
      throw error;
    }
  }

  async function savePickedUri(
    uri: string,
    name: string,
    mimeType: string,
  ): Promise<LocalAttachment> {
    // This method is private to native pickers/PDF generation; no public API accepts an arbitrary URI.
    if (!/^(file|content):\/\//.test(uri) || uri.includes('\0'))
      throw new Error('Picker did not return a local attachment');
    const source = new File(uri);
    try {
      owner.check('workspace:draft');
      if (!source.exists || source.size > MAX_ATTACHMENT_BYTES)
        throw new Error('The selected attachment is missing or exceeds 10 MB');
      const bytes = await source.bytes();
      owner.check('workspace:draft');
      return await saveBytes(bytes, name, mimeType);
    } finally {
      if (isSandboxCacheUri(uri, Paths.cache.uri)) removeFile(source);
    }
  }

  async function readBytes(attachment: LocalAttachment): Promise<Uint8Array> {
    validateAttachment(attachment, owner);
    const { directory, hash } = await getLocation();
    const file = new File(directory, `${attachment.id}.sealed`);
    if (!file.exists || file.size !== attachment.byteLength + 28)
      throw new Error('Encrypted attachment is missing or damaged');
    const secret = await SecureStore.getItemAsync(keyName(hash, attachment.id));
    if (!secret)
      throw new Error(
        'Attachment encryption key is unavailable; the file has not been reset',
      );
    const key = await AESEncryptionKey.import(secret, 'hex');
    const sealed = AESSealedData.fromCombined(await file.bytes(), {
      ivLength: 12,
      tagLength: 16,
    });
    const bytes = await aesDecryptAsync(sealed, key, {
      output: 'bytes',
      additionalData: attachmentAdditionalData(attachment),
    });
    validateAttachment(attachment, owner);
    validateAttachmentBytes(bytes, attachment.mimeType);
    if (bytes.byteLength !== attachment.byteLength)
      throw new Error('Attachment length mismatch');
    return bytes;
  }

  async function withExportForOs(
    attachment: LocalAttachment,
    callback: (uri: string) => Promise<void>,
  ): Promise<void> {
    const check = () => {
      owner.check();
      if (exportsClosed) throw new Error('Attachment export scope is closed');
    };
    check();
    validateAttachment(attachment, owner);
    const { cache, hash } = await getLocation();
    check();
    const file = new File(
      cache,
      randomUUID() + '.' + attachmentExtension(attachment.mimeType),
    );
    const marker = new File(cache, file.name + '.retention');
    const resource = createTemporaryExportResource(
      {
        key: hash + '/' + file.name,
        check,
        artifact: {
          create: () => file.create({ overwrite: false }),
          write: (bytes) => file.write(bytes),
          createMarker: () => marker.create({ overwrite: false }),
          writeMarker: (record) => marker.writeSync(record),
          remove() {
            if (file.exists) file.delete();
          },
          removeMarker() {
            if (marker.exists) marker.delete();
          },
        },
      },
      await readBytes(attachment),
    );
    await withTemporaryNativeExport(resource, () => callback(file.uri));
  }

  async function remove(attachment: LocalAttachment): Promise<void> {
    validateAttachment(attachment, owner);
    owner.check('workspace:draft');
    const { directory, hash } = await getLocation();
    owner.check('workspace:draft');
    const file = new File(directory, `${attachment.id}.sealed`);
    if (file.exists) file.delete();
    await SecureStore.deleteItemAsync(keyName(hash, attachment.id));
  }

  async function close(): Promise<void> {
    exportsClosed = true;
    // Retire new exports immediately. Existing OS handoffs keep their private
    // process lease and minimum grace period, even after this owner closes.
  }
  function discardPickedUri(uri: string): void {
    if (isSandboxCacheUri(uri, Paths.cache.uri)) removeFile(new File(uri));
  }
  return {
    saveBytes,
    readBytes,
    savePickedUri,
    discardPickedUri,
    withExportForOs,
    remove,
    close,
  };
}
