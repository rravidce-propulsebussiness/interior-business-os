import { describe, expect, it } from 'vitest';
import { parseAuthConfiguration } from './config';

const valid = {
  EXPO_PUBLIC_APP_ENV: 'staging',
  EXPO_PUBLIC_API_ORIGIN: 'https://staging.example.test',
  EXPO_PUBLIC_SUPABASE_URL: 'https://testprojectref.supabase.co',
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    'sb_publishable_aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  EXPO_PUBLIC_STAGING_SUPABASE_PROJECT_REF: 'testprojectref',
};

describe('staging-only auth configuration', () => {
  it('is disabled without explicitly supplied configuration', () => {
    expect(parseAuthConfiguration({})).toEqual({
      enabled: false,
      reason: 'missing',
    });
    expect(parseAuthConfiguration(valid).enabled).toBe(true);
  });
  it('blocks production origins, environment, and mismatched projects', () => {
    for (const changed of [
      { EXPO_PUBLIC_APP_ENV: 'production' },
      { EXPO_PUBLIC_API_ORIGIN: 'https://app.example.com' },
      { EXPO_PUBLIC_API_ORIGIN: 'http://staging.example.test' },
      { EXPO_PUBLIC_SUPABASE_URL: 'https://differentproject.supabase.co' },
      {
        EXPO_PUBLIC_SUPABASE_URL:
          'https://testprojectref.supabase.co.attacker.test',
      },
    ])
      expect(parseAuthConfiguration({ ...valid, ...changed }).enabled).toBe(
        false,
      );
  });
  it('rejects credentials in URLs, query/fragment/path, invalid Google IDs and service keys', () => {
    const serviceKey = [
      'header',
      btoa(JSON.stringify({ role: 'service_role' })),
      'signature',
    ].join('.');
    for (const changed of [
      { EXPO_PUBLIC_API_ORIGIN: 'https://user:password@staging.example.test' },
      { EXPO_PUBLIC_API_ORIGIN: 'https://staging.example.test/path' },
      {
        EXPO_PUBLIC_API_ORIGIN:
          'https://staging.example.test/?redirect=elsewhere',
      },
      { EXPO_PUBLIC_API_ORIGIN: 'https://staging.example.test/#token' },
      {
        EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'invalid.apps.googleusercontent.com',
      },
      { EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' },
      { EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: serviceKey },
    ])
      expect(parseAuthConfiguration({ ...valid, ...changed }).enabled).toBe(
        false,
      );
  });
  it('allows explicit loopback development, without turning staging into a plain HTTP exception', () => {
    const local = {
      ...valid,
      EXPO_PUBLIC_APP_ENV: 'development',
      EXPO_PUBLIC_API_ORIGIN: 'http://localhost:3000',
      EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
    };
    expect(parseAuthConfiguration(local).enabled).toBe(true);
    expect(
      parseAuthConfiguration({ ...local, EXPO_PUBLIC_APP_ENV: 'staging' })
        .enabled,
    ).toBe(false);
  });
});
