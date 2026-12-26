import { randomUUID } from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import type { AndroidRegistrationPort } from '../auth/android-registration-workflow';
import type { PushPermissionResult } from './device-types';

const available = () => Platform.OS === 'android' && Device.isDevice;

export const androidRegistrationDevice: AndroidRegistrationPort = {
  available,
  requestId: randomUUID,
  async token(prompt, current): Promise<PushPermissionResult> {
    const check = () => {
      if (!current()) throw new Error('Registration owner retired');
    };
    const unavailable = {
      status: 'unavailable',
      reason: 'Native Android push credentials are unavailable',
    } as const;
    check();
    if (!available() || AppState.currentState !== 'active') return unavailable;
    if (prompt) {
      await Notifications.setNotificationChannelAsync('business-updates', {
        name: 'Business updates',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
      check();
      let permission = await Notifications.getPermissionsAsync();
      check();
      if (!permission.granted && permission.canAskAgain) {
        permission = await Notifications.requestPermissionsAsync();
        check();
      }
      if (!permission.granted)
        return { status: 'denied', reason: 'Notification permission denied' };
    }
    // Status and removal do not ask for permission again. They address only
    // the current device token, not any older rotated token.
    if (AppState.currentState !== 'active') return unavailable;
    const token = await Notifications.getDevicePushTokenAsync();
    check();
    if (
      AppState.currentState !== 'active' ||
      token.type !== 'android' ||
      typeof token.data !== 'string' ||
      !token.data
    )
      return unavailable;
    return {
      status: 'granted',
      deviceToken: {
        platform: 'android',
        provider: 'fcm',
        token: token.data,
        registeredWithBackend: false,
      },
    };
  },
};
