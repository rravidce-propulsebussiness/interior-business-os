import type {
  AndroidNotificationRegistration,
  AndroidRegistrationAction,
  AndroidRegistrationResult,
} from './android-notification-registration';
import { validIdentity, type SessionEpoch, type SessionScope } from './session-epoch';
import type { PushPermissionResult } from '../platform/device-types';

export type AndroidRegistrationPort = Readonly<{
  available(): boolean;
  requestId(): string;
  token(
    prompt: boolean,
    current: () => boolean,
  ): Promise<PushPermissionResult>;
}>;

export type RegistrationObservation =
  | AndroidRegistrationResult
  | Readonly<{ kind: 'denied' | 'unavailable' }>;

/** One explicit action at a time, for one authentication epoch. Permission is
 * local device evidence, not server authority. Never keep or replay a token. */
export class AndroidRegistrationWorkflow {
  private readonly owner: SessionScope;
  private running = false;

  constructor(
    private readonly scope: SessionEpoch,
    private readonly port: AndroidRegistrationPort,
    private readonly transport: Pick<
      AndroidNotificationRegistration,
      'execute'
    >,
  ) {
    this.owner = scope.capture();
  }

  async run(
    action: AndroidRegistrationAction,
    visible: () => boolean,
  ): Promise<RegistrationObservation> {
    const current = () => visible() && this.scope.isCurrent(this.owner);
    if (
      this.running ||
      !['subscribe', 'status', 'unsubscribe'].includes(action) ||
      !current() ||
      !validIdentity(this.owner.userId) ||
      !validIdentity(this.owner.organizationId)
    )
      return { kind: 'unknown' };
    this.running = true;
    try {
      if (!this.port.available()) return { kind: 'unavailable' };
      const result = await this.port.token(action === 'subscribe', current);
      if (!current()) return { kind: 'unknown' };
      if (result.status !== 'granted') return { kind: result.status };
      if (
        result.deviceToken.platform !== 'android' ||
        result.deviceToken.provider !== 'fcm'
      )
        return { kind: 'unavailable' };
      const requestId = this.port.requestId();
      if (!current() || !validIdentity(requestId)) return { kind: 'unknown' };
      const observation = await this.transport.execute(
        action,
        result.deviceToken,
        requestId,
      );
      return current() ? observation : { kind: 'unknown' };
    } catch {
      return { kind: 'unknown' };
    } finally {
      this.running = false;
    }
  }
}
