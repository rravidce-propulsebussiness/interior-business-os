import { describe, expect, it } from 'vitest';
import { configureGoogleInfoPlist } from '../../plugins/with-business-google.mjs';

describe('native Google callback configuration', () => {
  const values = {
    EXPO_PUBLIC_APP_ENV: 'staging',
    EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: '123-ios.apps.googleusercontent.com',
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: '123-web.apps.googleusercontent.com',
  };
  it('preserves existing callback schemes and installs the exact reversed iOS client ID once', () => {
    const first = configureGoogleInfoPlist(
      {
        CFBundleURLTypes: [
          { CFBundleURLSchemes: ['businessos-v3-development'] },
        ],
      },
      values,
    );
    const second = configureGoogleInfoPlist(first, values);
    expect(second).toEqual(first);
    expect(second.CFBundleURLTypes).toEqual([
      { CFBundleURLSchemes: ['businessos-v3-development'] },
      { CFBundleURLSchemes: ['com.googleusercontent.apps.123-ios'] },
    ]);
    expect(second.GIDServerClientID).toBe(
      values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    );
  });
  it('keeps missing configuration unavailable and refuses production OAuth wiring', () => {
    expect(configureGoogleInfoPlist({}, {})).toEqual({});
    expect(() =>
      configureGoogleInfoPlist(
        {},
        { ...values, EXPO_PUBLIC_APP_ENV: 'production' },
      ),
    ).toThrow();
    expect(() =>
      configureGoogleInfoPlist(
        {},
        { ...values, EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'bad' },
      ),
    ).toThrow();
  });
});
