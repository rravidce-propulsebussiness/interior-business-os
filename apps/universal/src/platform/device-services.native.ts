import { textPreview } from './text-preview.ts';
import * as Device from 'expo-device';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { openPhoneDialer } from './phone-dialer.native.ts';
import { createNativeAttachmentVault } from './attachment-vault.native.ts';
import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  attachmentMimeType,
  createDeviceScope,
  documentHtml,
  safeAttachmentName,
  validateAttachment,
} from './device-policy.ts';
import type {
  DeviceServices,
  DeviceServiceOptions,
  DocumentSpec,
  LocalAttachment,
  PushPermissionResult,
} from './device-types.ts';

export function createDeviceServices(
  options: DeviceServiceOptions,
): DeviceServices {
  const owner = createDeviceScope(options);
  const vault = createNativeAttachmentVault(owner);
  const paperSize = (document: DocumentSpec) => ({
    width: ((document.labels?.widthMm ?? 210) * 72) / 25.4,
    height: ((document.labels?.heightMm ?? 297) * 72) / 25.4,
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
  });
  const importBatch = async (
    assets: readonly { uri: string; name: string; mimeType?: string }[],
  ) => {
    const saved: LocalAttachment[] = [];
    try {
      for (const asset of assets)
        saved.push(
          await vault.savePickedUri(
            asset.uri,
            asset.name,
            attachmentMimeType(asset.mimeType, asset.name),
          ),
        );
      return saved;
    } catch (error) {
      // The caller receives a complete batch or an error; avoid silently losing half a selection.
      await Promise.allSettled(
        saved.map((attachment) => vault.remove(attachment)),
      );
      throw error;
    } finally {
      for (const asset of assets) vault.discardPickedUri(asset.uri);
    }
  };
  const printDocument = async (
    document: DocumentSpec,
    beforePrint?: () => Promise<void>,
  ) => {
    owner.check();
    const html = documentHtml(document);
    await beforePrint?.();
    owner.check();
    await Print.printAsync({ html, ...paperSize(document) });
    // The OS owns the dialog. Resolving this promise does not prove that paper was printed.
  };
  return {
    scope: owner.scope,
    capabilities: Object.freeze({
      persistentAttachments: true,
      camera: true,
      pdfFile: true,
      printDialog: true,
      nativePush: true,
      localAuthentication: true,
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
      return vault.saveBytes(new TextEncoder().encode(content), name, mimeType);
    },
    async pickDocuments() {
      owner.check('workspace:draft');
      const result = await DocumentPicker.getDocumentAsync({
        type: [...ALLOWED_ATTACHMENT_TYPES],
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (result.canceled) {
        owner.check('workspace:draft');
        return [];
      }
      if (result.assets.length > 10) {
        for (const asset of result.assets) vault.discardPickedUri(asset.uri);
        throw new Error('Choose at most 10 attachments at once');
      }
      return importBatch(result.assets);
    },
    async capturePhoto() {
      owner.check('workspace:draft');
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      owner.check('workspace:draft');
      if (!permission.granted)
        throw new Error(
          'Camera permission was not granted; documents can still be selected',
        );
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsEditing: false,
        exif: false,
        base64: false,
      });
      if (result.canceled || !result.assets[0]) {
        owner.check('workspace:draft');
        return null;
      }
      const asset = result.assets[0];
      return vault.savePickedUri(
        asset.uri,
        asset.fileName ?? 'camera-photo.jpg',
        asset.mimeType ?? 'image/jpeg',
      );
    },
    async generatePdf(document) {
      owner.check('workspace:draft');
      const html = documentHtml(document);
      const result = await Print.printToFileAsync({
        html,
        base64: false,
        ...paperSize(document),
      });
      return vault.savePickedUri(
        result.uri,
        `${safeAttachmentName(document.title)}.pdf`,
        'application/pdf',
      );
    },
    printDocument,
    async printAttachment(attachment) {
      validateAttachment(attachment, owner);
      if (attachment.mimeType !== 'application/pdf')
        throw new Error('Only PDF attachments can be sent to the print dialog');
      await vault.withExportForOs(attachment, async (uri) => {
        owner.check();
        await Print.printAsync({ uri });
      });
      owner.check();
    },
    async shareAttachment(attachment) {
      validateAttachment(attachment, owner);
      if (!(await Sharing.isAvailableAsync()))
        throw new Error('File sharing is unavailable on this device');
      await vault.withExportForOs(attachment, async (uri) => {
        owner.check();
        await Sharing.shareAsync(uri, {
          mimeType: attachment.mimeType,
          dialogTitle: attachment.name,
          ...(attachment.mimeType === 'application/pdf'
            ? { UTI: 'com.adobe.pdf' }
            : {}),
        });
      });
      owner.check();
    },
    previewText: (file) => textPreview(file, vault.readBytes, owner.check),
    async verifyAttachment(file) {
      await vault.readBytes(file);
      owner.check();
    },
    deleteAttachment: vault.remove,
    async openPhoneDialer(phoneNumber) {
      owner.check();
      await openPhoneDialer(phoneNumber);
    },
    async requestDevicePushToken(): Promise<PushPermissionResult> {
      owner.check();
      if (
        !Device.isDevice ||
        (Platform.OS !== 'android' && Platform.OS !== 'ios')
      ) {
        return {
          status: 'unavailable',
          reason:
            'Native push registration requires a configured Android or iOS device build',
        };
      }
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('business-updates', {
          name: 'Business updates',
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      }
      owner.check();
      let permission = await Notifications.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain)
        permission = await Notifications.requestPermissionsAsync();
      owner.check();
      const allowed =
        permission.granted ||
        permission.ios?.status ===
          Notifications.IosAuthorizationStatus.PROVISIONAL;
      if (!allowed)
        return {
          status: 'denied',
          reason: 'Notification permission was not granted',
        };
      try {
        const token = await Notifications.getDevicePushTokenAsync();
        owner.check();
        if (
          (token.type !== 'android' && token.type !== 'ios') ||
          typeof token.data !== 'string' ||
          !token.data.length
        ) {
          return {
            status: 'unavailable',
            reason: 'The device did not return a supported native push token',
          };
        }
        return {
          status: 'granted',
          deviceToken: {
            platform: token.type,
            provider: token.type === 'android' ? 'fcm' : 'apns',
            token: token.data,
            registeredWithBackend: false,
          },
        };
      } catch {
        owner.check();
        return {
          status: 'unavailable',
          reason:
            'Native push credentials or device registration are unavailable; delivery has not been configured',
        };
      }
    },
    async authenticateLocally(prompt = 'Unlock this workspace') {
      owner.check();
      if (
        !(await LocalAuthentication.hasHardwareAsync()) ||
        !(await LocalAuthentication.isEnrolledAsync())
      ) {
        return {
          success: false,
          reason: 'No enrolled device authentication is available',
          serverAuthorization: false,
        };
      }
      owner.check();
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: prompt.slice(0, 160),
        biometricsSecurityLevel: 'strong',
      });
      owner.check();
      return {
        success: result.success,
        ...(!result.success ? { reason: result.error } : {}),
        serverAuthorization: false,
      };
    },
    async close() {
      owner.close();
      await vault.close();
    },
  };
}
