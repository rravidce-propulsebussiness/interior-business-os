import { AppState, Platform } from 'react-native';
import type { AdmissionLifecycle } from './admission-lifecycle-types';
import { createNativeAdmissionLifecycle } from './native-admission-lifecycle';

export const admissionLifecycle: AdmissionLifecycle =
  createNativeAdmissionLifecycle(AppState, Platform.OS === 'android');
