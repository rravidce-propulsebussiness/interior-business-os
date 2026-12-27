import { describe, expect, it, vi } from 'vitest';
import type {
  AndroidRegistrationAction,
  AndroidRegistrationResult,
} from './android-notification-registration';
import {
  AndroidRegistrationWorkflow,
  type AndroidRegistrationPort,
} from './android-registration-workflow';
import { SessionEpoch } from './session-epoch';
import type { PushPermissionResult } from '../platform/device-types';

const userId = '11111111-1111-4111-8111-111111111111';
const organizationId = '22222222-2222-4222-8222-222222222222';
const requestId = '33333333-3333-4333-8333-333333333333';
const granted = {
  status: 'granted',
  deviceToken: {
    platform: 'android',
    provider: 'fcm',
    token: 'synthetic_android_device_token',
    registeredWithBackend: false,
  },
} as const;

function fixture() {
  const scope = new SessionEpoch();
  scope.set(userId, organizationId);
  const available = vi.fn(() => true);
  const request = vi.fn(() => requestId);
  const token = vi.fn<AndroidRegistrationPort['token']>(async () => granted);
  const execute = vi.fn(
    async (
      action: AndroidRegistrationAction,
    ): Promise<AndroidRegistrationResult> => ({
      kind: 'confirmed',
      scope: { userId, organizationId },
      requestId,
      action,
      subscribed: action !== 'unsubscribe',
    }),
  );
  const workflow = new AndroidRegistrationWorkflow(
    scope,
    { available, requestId: request, token },
    { execute },
  );
  return { scope, available, request, token, execute, workflow };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('explicit Android notification workflow', () => {
  it.each(['subscribe', 'status', 'unsubscribe'] as const)(
    'runs %s only after local token observation and asks permission only for registration',
    async (action) => {
      const f = fixture();
      expect(f.token).not.toHaveBeenCalled();
      expect(f.execute).not.toHaveBeenCalled();
      const result = await f.workflow.run(action, () => true);
      expect(f.token).toHaveBeenCalledWith(
        action === 'subscribe',
        expect.any(Function),
      );
      expect(f.execute).toHaveBeenCalledWith(
        action,
        granted.deviceToken,
        requestId,
      );
      expect(result).toMatchObject({ kind: 'confirmed', action });
      expect(JSON.stringify(result)).not.toContain(granted.deviceToken.token);
    },
  );

  it('never contacts the backend for denied or unavailable device permission', async () => {
    const f = fixture();
    f.token.mockResolvedValueOnce({ status: 'denied', reason: 'denied' });
    expect(await f.workflow.run('subscribe', () => true)).toEqual({
      kind: 'denied',
    });
    f.available.mockReturnValue(false);
    expect(await f.workflow.run('status', () => true)).toEqual({
      kind: 'unavailable',
    });
    expect(f.token).toHaveBeenCalledTimes(1);
    expect(f.request).not.toHaveBeenCalled();
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('suppresses an old permission result after account retirement and return', async () => {
    const f = fixture();
    const pending = deferred<PushPermissionResult>();
    f.token.mockReturnValueOnce(pending.promise);
    const result = f.workflow.run('subscribe', () => true);
    f.scope.clear();
    f.scope.set(userId, organizationId);
    pending.resolve(granted);
    expect(await result).toEqual({ kind: 'unknown' });
    expect(await f.workflow.run('status', () => true)).toEqual({
      kind: 'unknown',
    });
    expect(f.execute).not.toHaveBeenCalled();
  });

  it('does not overlap permission requests or backend operations', async () => {
    const f = fixture();
    const pending = deferred<PushPermissionResult>();
    f.token.mockReturnValueOnce(pending.promise);
    const first = f.workflow.run('subscribe', () => true);
    expect(await f.workflow.run('unsubscribe', () => true)).toEqual({
      kind: 'unknown',
    });
    pending.resolve(granted);
    expect(await first).toMatchObject({ kind: 'confirmed' });
    expect(f.token).toHaveBeenCalledTimes(1);
    expect(f.execute).toHaveBeenCalledTimes(1);
  });

  it('suppresses a detached view before dispatch and after a network reply', async () => {
    const f = fixture();
    let active = true;
    const pending = deferred<PushPermissionResult>();
    f.token.mockReturnValueOnce(pending.promise);
    const first = f.workflow.run('subscribe', () => active);
    active = false;
    pending.resolve(granted);
    expect(await first).toEqual({ kind: 'unknown' });
    expect(f.execute).not.toHaveBeenCalled();
    active = true;
    f.execute.mockImplementationOnce(async () => {
      active = false;
      return { kind: 'unknown' };
    });
    expect(await f.workflow.run('status', () => active)).toEqual({
      kind: 'unknown',
    });
    expect(f.execute).toHaveBeenCalledTimes(1);
  });

  it('rejects unsupported tokens without dispatch and releases failed attempts', async () => {
    const f = fixture();
    f.token.mockResolvedValueOnce({
      ...granted,
      deviceToken: {
        ...granted.deviceToken,
        provider: 'apns',
        platform: 'ios',
      },
    });
    expect(await f.workflow.run('subscribe', () => true)).toEqual({
      kind: 'unavailable',
    });
    f.token.mockRejectedValueOnce(new Error('Native token unavailable'));
    expect(await f.workflow.run('subscribe', () => true)).toEqual({
      kind: 'unknown',
    });
    expect(f.execute).not.toHaveBeenCalled();
    expect(await f.workflow.run('status', () => true)).toMatchObject({
      kind: 'confirmed',
    });
  });
});
