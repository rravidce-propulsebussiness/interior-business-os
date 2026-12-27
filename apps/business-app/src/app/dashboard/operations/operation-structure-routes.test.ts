import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  operationStructureLink,
  operationStructureCurrentLink,
  operationStructureReviewUrl,
  requestOperationStructureReview,
  sameOperationStructureAuthority,
} from './operation-structure-review';
import {
  structureId,
  structureIdentity,
  structureOrg,
  structurePlan,
  structureSource,
  structureWorkspace,
} from './operation-structure-ui.test-fixtures';
import { OPERATION_STRUCTURE_ACTIONS } from './operation-structure-types';
import { operationStructureEmptyChoices } from './operation-structure-model';
afterEach(() => vi.unstubAllGlobals());
describe('exact structure route and selected authority review', () => {
  it.each(OPERATION_STRUCTURE_ACTIONS)(
    'pins all identity axes for %s command and record route',
    (operation) => {
      const identity = structureIdentity(operation),
        url = 'https://business.test' + operationStructureLink(identity);
      expect(operationStructureReviewUrl(url, identity)).toBe(true);
      expect(
        operationStructureReviewUrl(
          'https://business.test/dashboard/operations/' +
            structureSource(operation).entity +
            '/' +
            identity.recordId,
          identity,
        ),
      ).toBe(true);
      for (const suffix of [
        '&id=' + identity.recordId,
        '&draft=' + structureId(500),
        '&extra=1',
        '#x',
      ])
        expect(operationStructureReviewUrl(url + suffix, identity)).toBe(false);
      for (const property of ['recordId', 'projectId', 'planId'] as const)
        expect(
          operationStructureReviewUrl(url, {
            ...identity,
            [property]: structureId(500),
          }),
        ).toBe(false);
    },
  );
  it('binds a creation review to its independent draft and navigates current source without recycling that identity', () => {
    const a = structureIdentity(
        'save_project_tasks',
        'creation',
        structureId(500),
      ),
      b = { ...a, recordId: structureId(501) },
      url = 'https://business.test' + operationStructureLink(a);
    expect(operationStructureReviewUrl(url, a)).toBe(true);
    expect(operationStructureReviewUrl(url, b)).toBe(false);
    expect(
      operationStructureReviewUrl(
        'https://business.test/dashboard/operations/project_tasks/' +
          a.recordId,
        a,
      ),
    ).toBe(false);
    expect(operationStructureCurrentLink(a)).not.toContain('draft=');
    expect(operationStructureCurrentLink(a)).toContain(
      '&plan=' + structurePlan,
    );
    expect(() =>
      operationStructureLink({ ...a, operation: 'dependency_add' }),
    ).toThrow();
  });
  it('strips only validated routing metadata and preserves independent neighboring grants and category availability', () => {
    const identity = structureIdentity(),
      a = structureWorkspace(),
      b = structuredClone(a);
    const moduleEntry = (props: typeof a) => ({
      props: {
        ...props,
        action: identity.operation,
        identity,
        planId: identity.planId,
      },
    });
    expect(
      sameOperationStructureAuthority(moduleEntry(a), moduleEntry(b), identity),
    ).toBe(true);
    b.sources[0]!.target.context = structureId(500) + ':' + 'b'.repeat(32);
    b.sources[0]!.actions = [];
    expect(
      sameOperationStructureAuthority(moduleEntry(a), moduleEntry(b), identity),
    ).toBe(true);
    b.creations[0]!.actions = [];
    b.access.submit = false;
    expect(
      sameOperationStructureAuthority(moduleEntry(a), moduleEntry(b), identity),
    ).toBe(false);
    const category = structuredClone(a);
    category.choices.members = null;
    expect(
      sameOperationStructureAuthority(
        moduleEntry(a),
        moduleEntry(category),
        identity,
      ),
    ).toBe(false);
    expect(
      sameOperationStructureAuthority(
        moduleEntry(a),
        {
          props: {
            ...a,
            identity: { ...identity, planId: structureId(999) },
            action: identity.operation,
            planId: identity.planId,
          },
        },
        identity,
      ),
    ).toBe(false);
    expect(
      sameOperationStructureAuthority(
        moduleEntry(a),
        { props: { ...a, organizationId: structureId(999) } },
        identity,
      ),
    ).toBe(false);
  });
  it('holds authoring after execution access is revoked while the narrow original grant remains valid', () => {
    const a = structureWorkspace(),
      b = {
        ...a,
        access: { ...a.access, executionView: false, submit: false },
        creations: [],
        sources: [],
        choices: operationStructureEmptyChoices(),
      };
    expect(
      sameOperationStructureAuthority(
        { props: a },
        { props: b },
        structureIdentity(),
      ),
    ).toBe(false);
  });
  it('sends only an explicit flat exact selected review and rejects replies after navigation changes', async () => {
    const identity = structureIdentity(),
      location = {
        href: 'https://business.test' + operationStructureLink(identity),
      },
      events: CustomEvent[] = [];
    vi.stubGlobal('window', {
      location,
      setTimeout,
      clearTimeout,
      dispatchEvent: (event: CustomEvent) => {
        events.push(event);
        event.detail.complete(true);
        return false;
      },
    });
    expect(
      await requestOperationStructureReview(
        identity,
        structureOrg,
        structureSource(identity.operation).target,
      ),
    ).toBe(true);
    expect(events[0]!.detail).toMatchObject({
      ...identity,
      organizationId: structureOrg,
      url: location.href,
    });
    expect(events[0]!.detail.identity).toBeUndefined();
    vi.stubGlobal('window', {
      location,
      setTimeout,
      clearTimeout,
      dispatchEvent: (event: CustomEvent) => {
        location.href += '&foreign=1';
        event.detail.complete(true);
        return false;
      },
    });
    expect(
      await requestOperationStructureReview(
        identity,
        structureOrg,
        structureSource(identity.operation).target,
      ),
    ).toBe(false);
  });
});
