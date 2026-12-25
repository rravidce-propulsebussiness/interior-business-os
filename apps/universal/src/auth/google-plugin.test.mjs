import { describe, expect, it } from 'vitest';
import {
  configureGoogleInfoPlist,
  configureGooglePodfile,
} from '../../plugins/with-business-google.mjs';

describe('native Google static pod integration', () => {
  const source =
    "platform :ios, '16.4'\ntarget 'BusinessOSV3Development' do\n  use_expo_modules!\n  use_react_native!(:path => config[:reactNativePath])\nend\n";
  it('adds only the two required per-pod module maps inside the Expo app target and remains idempotent', () => {
    const result = configureGooglePodfile(source);
    expect(result).toContain(
      "  pod 'GoogleUtilities', :modular_headers => true\n  pod 'RecaptchaInterop', :modular_headers => true\n  use_expo_modules!",
    );
    expect(result).toContain(
      'use_react_native!(:path => config[:reactNativePath])',
    );
    expect(result).not.toContain('use_modular_headers!');
    expect(result).not.toContain('use_frameworks!');
    expect(configureGooglePodfile(result)).toBe(result);
  });
  it('reuses an existing compatible dependency declaration and rejects conflicting or ambiguous targets', () => {
    const compatible = source.replace(
      '  use_expo_modules!',
      "  pod 'GoogleUtilities', :modular_headers => true\n  use_expo_modules!",
    );
    expect(
      configureGooglePodfile(compatible).match(/pod 'GoogleUtilities'/g),
    ).toHaveLength(1);
    expect(() =>
      configureGooglePodfile(source.replace('use_expo_modules!', '')),
    ).toThrow();
    expect(() =>
      configureGooglePodfile(
        source + "target 'Other' do\n  use_expo_modules!\nend\n",
      ),
    ).toThrow();
    expect(() =>
      configureGooglePodfile(
        source.replace(
          '  use_expo_modules!',
          "  pod 'GoogleUtilities', :modular_headers => false\n  use_expo_modules!",
        ),
      ),
    ).toThrow();
  });
});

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
