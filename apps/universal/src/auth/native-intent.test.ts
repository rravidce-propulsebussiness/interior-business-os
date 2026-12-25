import { describe, expect, it } from 'vitest';
import { nativeIntentPath } from './native-intent';

describe('native intent screen filtering', () => {
  it('removes native Google callbacks and every token/query/hash from Router destinations', () => {
    expect(
      nativeIntentPath(
        'com.googleusercontent.apps.123-test:/oauthredirect?code=private#state',
      ),
    ).toBe('/login');
    expect(
      nativeIntentPath(
        'businessosv3dev://modules/projects/record-1?organizationId=other#token',
      ),
    ).toBe('/modules/projects/record-1');
    expect(nativeIntentPath('/login?access_token=private')).toBe('/login');
  });
  it('allows supported screens and only the explicitly trusted HTTPS origin', () => {
    expect(nativeIntentPath('/rcc')).toBe('/rcc');
    expect(
      nativeIntentPath(
        'https://staging.example.test/boq',
        'https://staging.example.test',
      ),
    ).toBe('/boq');
    expect(
      nativeIntentPath(
        'https://other.example.test/boq',
        'https://staging.example.test',
      ),
    ).toBe('/');
    expect(
      nativeIntentPath(
        'https://user@staging.example.test/boq',
        'https://staging.example.test',
      ),
    ).toBe('/');
  });
  it('rejects malformed, control, encoded delimiters and unsupported destinations', () => {
    for (const path of [
      '//other.test/settings',
      '/modules/projects/%3fsecret',
      '/modules/projects/../settings',
      '/unknown',
      'javascript:alert(1)',
      '/%ZZ',
      '/modules/projects/\n',
    ])
      expect(nativeIntentPath(path)).toBe('/');
  });
});
