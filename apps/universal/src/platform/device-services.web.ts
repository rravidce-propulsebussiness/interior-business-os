import { textPreview } from './text-preview.ts';
import { openPhoneDialer } from './phone-dialer.web.ts';
import { createBrowserAttachmentVault } from './attachment-vault.web.ts';
import {
  ALLOWED_ATTACHMENT_TYPES,
  attachmentMimeType,
  createDeviceScope,
  documentHtml,
  MAX_ATTACHMENT_BYTES,
  validateAttachment,
} from './device-policy.ts';
import type {
  DeviceServiceOptions,
  DeviceServices,
  LocalAttachment,
} from './device-types.ts';

export function createDeviceServices(
  options: DeviceServiceOptions,
): DeviceServices {
  const owner = createDeviceScope(options);
  const vault = createBrowserAttachmentVault(owner);
  const urls = new Map<string, ReturnType<typeof setTimeout>>();
  const cancelPickers = new Set<() => void>();
  const retainUrl = (bytes: Uint8Array, mimeType: string) => {
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: mimeType }),
    );
    urls.set(
      url,
      setTimeout(() => {
        URL.revokeObjectURL(url);
        urls.delete(url);
      }, 15 * 60_000),
    );
    return url;
  };
  const chooseFiles = () =>
    new Promise<File[]>((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = ALLOWED_ATTACHMENT_TYPES.join(',');
      input.style.display = 'none';
      const finish = (files: File[]) => {
        input.remove();
        cancelPickers.delete(cancel);
        resolve(files);
      };
      const cancel = () => {
        input.remove();
        cancelPickers.delete(cancel);
        reject(new Error('Attachment picker closed with its workspace'));
      };
      cancelPickers.add(cancel);
      input.addEventListener(
        'change',
        () => finish(Array.from(input.files ?? [])),
        { once: true },
      );
      input.addEventListener('cancel', () => finish([]), { once: true });
      document.body.append(input);
      // Call from a user gesture. Browsers intentionally refuse programmatic picker activation otherwise.
      input.click();
    });
  return {
    scope: owner.scope,
    capabilities: Object.freeze({
      persistentAttachments: true,
      camera: false,
      pdfFile: false,
      printDialog: true,
      nativePush: false,
      localAuthentication: false,
    }),
    async createTextAttachment(name, content, mimeType) {
      owner.check('workspace:draft');
      if (
        typeof content !== 'string' ||
        content.length > MAX_ATTACHMENT_BYTES ||
        (mimeType !== 'text/plain' && mimeType !== 'text/csv')
      )
        throw new Error(
          'Only plain text and CSV documents can be created here',
        );
      return vault.save(new TextEncoder().encode(content), name, mimeType);
    },
    async pickDocuments() {
      owner.check('workspace:draft');
      const files = await chooseFiles();
      owner.check('workspace:draft');
      if (files.length > 10)
        throw new Error('Choose at most 10 attachments at once');
      const saved: LocalAttachment[] = [];
      try {
        for (const file of files) {
          if (!file.size || file.size > MAX_ATTACHMENT_BYTES)
            throw new Error('Attachments must be between 1 byte and 10 MB');
          const type = attachmentMimeType(file.type, file.name);
          saved.push(
            await vault.save(
              new Uint8Array(await file.arrayBuffer()),
              file.name,
              type,
            ),
          );
        }
        return saved;
      } catch (error) {
        await Promise.allSettled(
          saved.map((attachment) => vault.remove(attachment)),
        );
        throw error;
      }
    },
    async capturePhoto() {
      owner.check();
      throw new Error(
        'Use the file picker for browser photos; live camera capture is available in the native app',
      );
    },
    async generatePdf() {
      owner.check();
      throw new Error(
        'Use Print and choose Save as PDF in this browser; direct PDF-file generation is available in the native app',
      );
    },
    async printDocument(specification, beforePrint) {
      owner.check();
      const html = documentHtml(specification);
      const popup = window.open('', '_blank');
      if (!popup)
        throw new Error('Allow the print window to open, then try again');
      popup.opener = null;
      try {
        // Reserve a window in the original gesture, then wait for persistence and scope checks.
        await beforePrint?.();
        owner.check();
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
        popup.focus();
        popup.print();
      } catch (error) {
        popup.close();
        throw error;
      }
    },
    async printAttachment(attachment) {
      validateAttachment(attachment, owner);
      if (attachment.mimeType !== 'application/pdf')
        throw new Error('Only PDF attachments can be opened for printing');
      // Open synchronously within the gesture; fill it after decrypting the scoped attachment.
      const popup = window.open('', '_blank');
      if (!popup)
        throw new Error('Allow the PDF print window to open, then try again');
      popup.opener = null;
      try {
        const bytes = await vault.read(attachment);
        owner.check();
        popup.location.replace(retainUrl(bytes, attachment.mimeType));
        // Built-in PDF viewers expose their own Print action; opening it is not a proof of printing.
      } catch (error) {
        popup.close();
        throw error;
      }
    },
    async shareAttachment(attachment) {
      validateAttachment(attachment, owner);
      const bytes = await vault.read(attachment);
      owner.check();
      const file = new File([new Uint8Array(bytes)], attachment.name, {
        type: attachment.mimeType,
      });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: attachment.name });
      } else {
        const anchor = document.createElement('a');
        anchor.href = retainUrl(bytes, attachment.mimeType);
        anchor.download = attachment.name;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      }
    },
    previewText: (file) => textPreview(file, vault.read, owner.check),
    async verifyAttachment(file) {
      await vault.read(file);
      owner.check();
    },
    deleteAttachment: vault.remove,
    async openPhoneDialer(phoneNumber) {
      owner.check();
      await openPhoneDialer(phoneNumber);
    },
    async requestDevicePushToken() {
      owner.check();
      return {
        status: 'unavailable',
        reason:
          'FCM/APNs device registration is available in the configured native app; browser push has not been configured',
      };
    },
    async authenticateLocally() {
      owner.check();
      return {
        success: false,
        reason: 'Native device authentication is unavailable in this browser',
        serverAuthorization: false,
      };
    },
    async close() {
      owner.close();
      for (const cancel of cancelPickers) cancel();
      cancelPickers.clear();
      for (const [url, timer] of urls) {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
      }
      urls.clear();
      await vault.close();
    },
  };
}
