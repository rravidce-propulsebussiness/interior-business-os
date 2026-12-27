import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceData } from './project-v2-data';
import { ProjectAgreementUpload } from './project-agreement-upload';

vi.mock('./project-v2-forms', () => ({
  SignedAgreementUploadForm: ({
    projectId,
    contractId,
    media,
  }: {
    projectId: string;
    contractId: string;
    media: { id: string; name: string }[];
  }) =>
    createElement(
      'form',
      { 'data-project': projectId, 'data-contract': contractId },
      media.map((item) =>
        createElement('option', { key: item.id, value: item.id }, item.name),
      ),
    ),
}));

const workspace = () =>
  ({
    project: { id: 'project' },
    agreement: { contractId: 'contract', clearanceType: null },
    permissions: { contractManage: true },
    site: {
      canManage: true,
      media: [
        {
          id: 'signed-pdf',
          category: 'agreement',
          mime: 'application/pdf',
          filename: 'Agreement.pdf',
        },
        {
          id: 'drawing',
          category: 'design',
          mime: 'application/pdf',
          filename: 'Drawing.pdf',
        },
        {
          id: 'image',
          category: 'agreement',
          mime: 'image/png',
          filename: 'Image.png',
        },
      ],
    },
  }) as unknown as WorkspaceData;
const render = (data: WorkspaceData) =>
  renderToStaticMarkup(createElement(ProjectAgreementUpload, { data }));

describe('Existing signed agreement workflow remains reachable', () => {
  it('offers exactly one form for the current project/contract and reusable private PDF evidence', () => {
    const html = render(workspace());
    expect(html).toContain('Upload or record signed agreement');
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html).toContain('data-project="project"');
    expect(html).toContain('data-contract="contract"');
    expect(html).toContain('value="signed-pdf"');
    expect(html).not.toContain('value="drawing"');
    expect(html).not.toContain('value="image"');
  });

  it('requires an existing agreement and both project-manager and contract-manager access', () => {
    const data = workspace();
    expect(render({ ...data, agreement: null })).toBe('');
    expect(render({ ...data, site: { ...data.site!, canManage: false } })).toBe(
      '',
    );
    expect(
      render({
        ...data,
        permissions: { ...data.permissions, contractManage: false },
      }),
    ).toBe('');
  });

  it('does not ask for a second upload after signing is recorded', () => {
    const data = workspace();
    data.agreement!.clearanceType = 'signed_copy_recorded';
    data.agreement!.currentScope = true;
    expect(render(data)).toBe('');
  });

  it('allows fresh evidence when the recorded signature does not cover the current scope', () => {
    const data = workspace();
    data.agreement!.clearanceType = 'signed_copy_recorded';
    data.agreement!.currentScope = false;
    expect(render(data)).toContain(
      'The previous signing does not cover the current agreement scope.',
    );
    expect(render(data)).toContain('data-contract="contract"');
  });

  it('keeps supporting signed evidence optional for an owner-recorded offline approval', () => {
    const data = workspace();
    data.agreement!.clearanceType = 'owner_exception';
    expect(render(data)).toContain('Upload or record signed agreement');
    expect(data.agreement!.clearanceType).toBe('owner_exception');
  });
});
