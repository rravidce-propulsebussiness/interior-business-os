import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CUTLIST_OPTIONS } from './interior-cutlist';
import type { InteriorSavedProject } from './interior-project';

vi.mock('./cutlist/data', () => ({ interiorWorkspaceData: vi.fn() }));
import { interiorWorkspaceData } from './cutlist/data';
import InteriorCutlistPage from './cutlist/page';

const project: InteriorSavedProject = {
  id: 'saved-project',
  title: 'Kitchen production',
  version: 2,
  updated_at: '2026-12-03T08:00:00Z',
  document: {
    projectName: 'Kitchen production',
    selectedProjectId: '',
    customerName: 'Ravi',
    leadName: '',
    projectCode: '',
    contactPhone: '',
    siteAddress: '',
    panels: [],
    buildOptions: DEFAULT_CUTLIST_OPTIONS,
    boardKey: '2440x1220',
    allowRotation: true,
  },
};
const data = (canCreate: boolean) => ({
  projects: [project],
  choices: [],
  defaults: DEFAULT_CUTLIST_OPTIONS,
  org: 'org',
  userId: 'user',
  canCreate,
  canEdit: canCreate,
});

describe('cutlist homepage entry', () => {
  it('renders the Drive-style interior BOQ actions and prepared cutlists', async () => {
    vi.mocked(interiorWorkspaceData).mockResolvedValue(data(true));
    const html = renderToStaticMarkup(
      await InteriorCutlistPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('Interior BOQ &amp; Factory Cutlist');
    expect(html).toContain('Create New Project');
    expect(html).toContain('Saved Projects');
    expect(html).toContain('Recycle Bin');
    expect(html).toContain('Prepared Cutlists');
    expect(html).toContain(
      '/dashboard/execution/cutlist/saved-project/cutlist',
    );
  });
  it('keeps saved projects visible without offering creation to viewers', async () => {
    vi.mocked(interiorWorkspaceData).mockResolvedValue(data(false));
    const html = renderToStaticMarkup(
      await InteriorCutlistPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('Kitchen production');
    expect(html).not.toContain('/dashboard/execution/cutlist/new');
  });
  it('propagates access and load failures instead of opening an unscoped editor', async () => {
    vi.mocked(interiorWorkspaceData).mockRejectedValue(
      new Error('Workspace unavailable'),
    );
    await expect(
      InteriorCutlistPage({ searchParams: Promise.resolve({}) }),
    ).rejects.toThrow('Workspace unavailable');
  });
});
