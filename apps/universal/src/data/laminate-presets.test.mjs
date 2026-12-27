import assert from 'node:assert/strict';
import test from 'node:test';
import { addLaminatePreset, laminatePresets } from './laminate-presets.ts';

test('laminate presets normalize labels without changing their display case', () => {
  const existing = ['Ivory', ' ivory ', null, 'Oak\ngrain', 'Walnut'];
  assert.deepEqual(laminatePresets(existing), ['Ivory', 'Walnut']);
  assert.deepEqual(addLaminatePreset(existing, ' Oak   Grain '), [
    'Ivory',
    'Walnut',
    'Oak Grain',
  ]);
  assert.throws(() => addLaminatePreset(existing, ' WALNUT '), /already saved/);
});

test('laminate settings handle older records and cap new entries', () => {
  assert.deepEqual(laminatePresets(undefined), []);
  assert.deepEqual(addLaminatePreset(undefined, 'Matte White'), [
    'Matte White',
  ]);
  for (const bad of [' ', 'X'.repeat(161), 'A\u0000B'])
    assert.throws(() => addLaminatePreset([], bad), /laminate name/);
  assert.throws(
    () =>
      addLaminatePreset(
        Array.from({ length: 30 }, (_, i) => `L${i}`),
        'X',
      ),
    /up to 30/,
  );
});
