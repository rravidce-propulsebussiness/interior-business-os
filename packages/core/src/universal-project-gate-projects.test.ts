import { describe, expect, it } from 'vitest';
import {
  decodeUniversalProjectGateProjects,
  type UniversalProjectGateProjectsRequest,
} from './universal-project-gate-admission';
import { projectGateIds as ids } from './universal-project-gate-admission.test-support';

const expected: UniversalProjectGateProjectsRequest = {
  version: 1,
  requestId: ids.request,
  scope: { userId: ids.user, organizationId: ids.organization },
};
const fixture = () => ({
  ...expected,
  projects: [{ id: ids.project, name: '  Exact site name  ', code: 'G-01' }],
  limit: 50,
  complete: false,
});
describe('transient reviewed project choices', () => {
  it('preserves exact labels and makes no completeness or authority claim', () => {
    const value = decodeUniversalProjectGateProjects(fixture(), expected);
    expect(value).toEqual(fixture());
    expect(value).not.toHaveProperty('authority');
    expect(value).not.toHaveProperty('cursor');
  });
  it('accepts an empty non-authoritative result', () => {
    expect(
      decodeUniversalProjectGateProjects(
        { ...fixture(), projects: [] },
        expected,
      ).projects,
    ).toEqual([]);
  });
  it('accepts exactly fifty sorted choices', () => {
    const projects = Array.from({ length: 50 }, (_, i) => ({
      id: `55555555-5555-4555-8555-${i.toString(16).padStart(12, '0')}`,
      name: 'Site ' + i,
      code: null,
    }));
    expect(
      decodeUniversalProjectGateProjects({ ...fixture(), projects }, expected)
        .projects,
    ).toHaveLength(50);
  });
  it.each([
    ['wrong request', { requestId: ids.other }],
    ['wrong actor', { scope: { ...expected.scope, userId: ids.other } }],
    [
      'wrong tenant',
      { scope: { ...expected.scope, organizationId: ids.other } },
    ],
    ['wrong version', { version: 2 }],
    ['unbounded limit', { limit: 51 }],
    ['complete directory claim', { complete: true }],
    ['invented authority', { authority: {} }],
    ['invented cursor', { cursor: { generation: ids.other, revision: '1' } }],
    [
      'duplicate target',
      { projects: [fixture().projects[0], fixture().projects[0]] },
    ],
    [
      'unsorted targets',
      {
        projects: [
          { id: ids.other, name: 'B', code: null },
          fixture().projects[0],
        ],
      },
    ],
    [
      'extra row field',
      { projects: [{ ...fixture().projects[0], notes: 'private' }] },
    ],
    [
      'invalid ID',
      { projects: [{ ...fixture().projects[0], id: 'not-a-uuid' }] },
    ],
    [
      'oversized row',
      { projects: [{ ...fixture().projects[0], name: '😀'.repeat(5000) }] },
    ],
    [
      'fifty-one rows',
      { projects: Array.from({ length: 51 }, () => fixture().projects[0]) },
    ],
    [
      'oversized response',
      {
        projects: Array.from({ length: 50 }, (_, i) => ({
          id: `55555555-5555-4555-8555-${i.toString(16).padStart(12, '0')}`,
          name: 'x'.repeat(6000),
          code: null,
        })),
      },
    ],
  ])('rejects %s', (_name, patch) => {
    expect(() =>
      decodeUniversalProjectGateProjects({ ...fixture(), ...patch }, expected),
    ).toThrow();
  });
});
