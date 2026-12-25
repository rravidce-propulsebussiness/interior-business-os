import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { createBrowserAdmissionLifecycle } from './browser-admission-lifecycle';

export const admissionLifecycle: AdmissionLifecycle =
  typeof document === 'undefined' || typeof window === 'undefined'
    ? { isForeground: () => false, subscribe: () => () => {} }
    : createBrowserAdmissionLifecycle(document, window);
