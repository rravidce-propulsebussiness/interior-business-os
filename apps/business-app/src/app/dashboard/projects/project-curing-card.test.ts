import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./[id]/site/curing-actions', () => ({
  createCuringPlan: vi.fn(),
  recordCuringRound: vi.fn(),
}));
vi.mock('../phone-site', () => ({ phoneSite: () => null }));

import { CuringPlanForm } from './project-curing-card';

describe('CuringPlanForm', () => {
  it('bounds recurring ends_on to the 120-day database CHECK constraint', () => {
    for (const today of ['2026-12-24', '2024-02-28', '2026-01-01']) {
      const html = renderToStaticMarkup(
        React.createElement(CuringPlanForm, {
          projectId: '00000000-0000-4000-8000-000000000001',
          stages: [
            { id: '00000000-0000-4000-8000-000000000002', label: 'Slab' },
          ],
          today,
        }),
      );
      const start = html.match(/name="starts_on"[^>]*value="([^"]+)"/)?.[1];
      const end = html.match(/name="ends_on"[^>]*value="([^"]+)"/)?.[1];
      expect(start).toBe(today);
      expect(end).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const days =
        (Date.parse(end + 'T00:00:00.000Z') -
          Date.parse(start + 'T00:00:00.000Z')) /
        86_400_000;
      expect(days).toBe(120);
    }
  });
});
