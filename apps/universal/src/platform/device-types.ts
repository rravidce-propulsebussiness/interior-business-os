import type { Scope } from '../data/outbox.ts';
import type {
  WorkspaceAccess,
  WorkspaceOptions,
} from '../data/workspace-types.ts';

export type LocalAttachment = Readonly<{
  version: 1;
  id: string;
  scope: Scope;
  mode: WorkspaceAccess['kind'];
  name: string;
  mimeType: string;
  byteLength: number;
}>;
export type DocumentSection = Readonly<{
  heading: string;
  columns: readonly string[];
  rows: readonly (readonly (string | number)[])[];
}>;
export type DocumentSpec = Readonly<{
  title: string;
  subtitle?: string;
  sections: readonly DocumentSection[];
  footer?: string;
  // A structured label sheet: each table row becomes one label, using the columns as field names.
  labels?: Readonly<{ widthMm: number; heightMm: number }>;
}>;
export type NativePushToken = Readonly<{
  provider: 'fcm' | 'apns';
  platform: 'android' | 'ios';
  token: string;
  // This is a device token only. An authenticated backend must bind it to the current account.
  registeredWithBackend: false;
}>;
export type PushPermissionResult =
  | Readonly<{ status: 'granted'; deviceToken: NativePushToken }>
  | Readonly<{ status: 'denied' | 'unavailable'; reason: string }>;
export type LocalAuthenticationResult = Readonly<{
  success: boolean;
  reason?: string;
  // Local device unlock does not establish or renew server authorization.
  serverAuthorization: false;
}>;
export type DeviceCapabilities = Readonly<{
  persistentAttachments: boolean;
  camera: boolean;
  pdfFile: boolean;
  printDialog: boolean;
  nativePush: boolean;
  localAuthentication: boolean;
}>;
export interface DeviceServices {
  readonly scope: Scope;
  readonly capabilities: DeviceCapabilities;
  pickDocuments(): Promise<LocalAttachment[]>;
  capturePhoto(): Promise<LocalAttachment | null>;
  generatePdf(document: DocumentSpec): Promise<LocalAttachment>;
  createTextAttachment(
    name: string,
    content: string,
    mimeType: 'text/plain' | 'text/csv',
  ): Promise<LocalAttachment>;
  printDocument(
    document: DocumentSpec,
    beforePrint?: () => Promise<void>,
  ): Promise<void>;
  previewText(
    attachment: LocalAttachment,
  ): Promise<{ text: string; truncated: boolean }>;
  verifyAttachment(attachment: LocalAttachment): Promise<void>;
  printAttachment(attachment: LocalAttachment): Promise<void>;
  shareAttachment(attachment: LocalAttachment): Promise<void>;
  deleteAttachment(attachment: LocalAttachment): Promise<void>;
  openPhoneDialer(phoneNumber: string): Promise<void>;
  requestDevicePushToken(): Promise<PushPermissionResult>;
  authenticateLocally(prompt?: string): Promise<LocalAuthenticationResult>;
  // Retires the scope immediately. Persisted encrypted attachments are kept for the next login.
  close(): Promise<void>;
}
export type DeviceServiceOptions = WorkspaceOptions;
