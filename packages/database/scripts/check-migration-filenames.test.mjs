import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import {
  assertMigrationFilenames,
  migrationFilenameIssues,
} from './check-migration-filenames.mjs';

const current = readdirSync(new URL('../supabase/migrations', import.meta.url));

test('existing migration filenames pass the historical baseline', () => {
  assert.deepEqual(migrationFilenameIssues(current), []);
});

test('new migrations cannot share a version', () => {
  assert.throws(
    () =>
      assertMigrationFilenames([
        '20261220000100_first.sql',
        '20261220000100_second.sql',
      ]),
    /Duplicate migration version 20261220000100/,
  );
});

test('an existing historical collision does not allow a third file', () => {
  assert.throws(
    () => assertMigrationFilenames([...current, '20261010000600_new.sql']),
    /Duplicate migration version 20261010000600/,
  );
});

test('new migrations require a full timestamp', () => {
  assert.throws(
    () => assertMigrationFilenames(['20261220_short.sql']),
    /Invalid migration filename/,
  );
});

test('a new unique version passes', () => {
  assert.doesNotThrow(() =>
    assertMigrationFilenames([...current, '20261220000100_unique.sql']),
  );
});

test('a resolved historical collision is permitted', () => {
  assert.doesNotThrow(() =>
    assertMigrationFilenames(
      current.filter(
        (name) => name !== '20261010000600_gst_billing_register.sql',
      ),
    ),
  );
});
