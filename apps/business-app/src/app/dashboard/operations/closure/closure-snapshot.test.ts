import { describe, expect, it } from 'vitest';
import { closureSnapshot } from './closure-snapshot';

describe('completion review snapshot', () => {
  it('preserves incomplete and unavailable gates', () => {
    expect(
      closureSnapshot({
        readiness: { ready: false, final_passed: null },
        pending_inspections: 2,
        private_value: 'not projected',
      }),
    ).toEqual({
      readiness: { ready: false, final_passed: null },
      pending_inspections: 2,
    });
  });

  it('rejects unknown readiness and false success strings', () => {
    expect(closureSnapshot({ readiness: {} })).toBeNull();
    expect(closureSnapshot({ readiness: { ready: 'true' } })).toBeNull();
  });
});
