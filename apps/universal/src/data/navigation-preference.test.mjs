import assert from 'node:assert/strict';
import test from 'node:test';
import {
  navigationPreference,
  restoreNavigationPreference,
} from './navigation-preference.ts';

const batch = 'batch-00000000-0000-4000-8000-000000000001';

test('restore the precise saved manufacturing batch on the same workspace', () => {
  for (const path of ['/cutlist', '/manufacturing']) {
    assert.equal(navigationPreference(path), path);
    assert.equal(navigationPreference(path, 'working-cutlist'), path);
    const named = path + '?batch=' + batch;
    assert.equal(navigationPreference(path, batch), named);
    assert.equal(restoreNavigationPreference(named), named);
  }
  assert.equal(
    restoreNavigationPreference('/modules/projects/project-1'),
    '/modules/projects/project-1',
  );
});

test('never retain unreviewed route parameters or restore account links', () => {
  assert.equal(navigationPreference('/login', 'private'), '/login');
  assert.equal(navigationPreference('/cutlist', [batch]), null);
  for (const path of [
    '/',
    '/login',
    '/login?code=private',
    '/cutlist?batch=' + batch + '&token=private',
    '/cutlist?batch=' + batch + '?other=value',
    '/cutlist?batch=unknown',
    '/modules/projects/../settings',
    '//example.test/cutlist',
    '/unknown',
    '/api/universal/leads',
  ]) {
    assert.equal(restoreNavigationPreference(path), null);
  }
});
