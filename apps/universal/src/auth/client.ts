import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'expo-crypto';
import { AndroidNotificationRegistration } from './android-notification-registration';
import { CallingReadTransport } from './calling-read-transport';
import { admissionLifecycle } from './admission-lifecycle';
import { AuthController } from './auth-controller';
import { readAuthConfiguration } from './config';
import { AuthClientError } from './errors';
import { googleCredentials } from './google-credentials';
import { ProjectGateTransport } from './project-gate-transport';
import {
  ProjectGateAdmissionTransport,
  type ProjectGateReadAdmission,
} from './project-gate-admission-transport';
import { ProjectSiteReportAdmissionTransport } from './project-site-report-admission-transport';
import {
  ProjectSiteReportV2Transport,
  type ProjectSiteReportRequestAuthorityResolver,
} from './project-site-report-v2-transport';
import { ProjectGateProjectsTransport } from './project-gate-projects-transport';
import {
  ProjectGateV2Transport,
  type ProjectGateRequestAuthorityResolver,
} from './project-gate-v2-transport';
import { LeadSnapshotTransport } from './lead-snapshot-transport';
import {
  LeadReadV2Transport,
  type LeadReadV2Admission,
} from './lead-read-v2-transport';
import { LeadCreateAdmissionTransport } from './lead-create-admission-transport';
import {
  LeadCreateTransport,
  type LeadCreateRequestAuthorityResolver,
} from './lead-create-transport';
import {
  LeadEditTransport,
  type LeadEditRequestAuthorityResolver,
} from './lead-edit-transport';
import { LeadEditAdmissionTransport } from './lead-edit-admission-transport';
import type { LeadReadAdmission } from './lead-snapshot-transport';
import { ScopedApiTransport } from './scoped-api';
import { sessionStorage } from './session-storage';

const configuration = readAuthConfiguration();

export const authController = new AuthController({
  configuration,
  storage: sessionStorage,
  google: googleCredentials,
  sdk: () => {
    if (!configuration.enabled) throw new AuthClientError('UNAVAILABLE');
    const client = createClient(
      configuration.config.supabaseUrl,
      configuration.config.publishableKey,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      },
    );
    return {
      signInWithPassword: (credentials) =>
        client.auth.signInWithPassword(credentials),
      signInWithIdToken: (credentials) =>
        client.auth.signInWithIdToken(credentials),
      refreshSession: (credentials) => client.auth.refreshSession(credentials),
      signOut: (options) => client.auth.signOut(options),
    };
  },
});

export const universalApi = new ScopedApiTransport(
  configuration,
  authController,
);

/** Build only for an explicitly admitted workspace owner. The returned
 * transport cannot survive an account/company epoch change and is not wired
 * into the synthetic workspace, sign-in UI, or an automatic replay loop. */
export function createProjectGateTransport() {
  return new ProjectGateTransport(
    configuration,
    authController,
    admissionLifecycle,
  );
}

/** Explicit fresh admission for the same shared workspace; never persisted as a grant. */
export function createLeadSnapshotTransport() {
  return new LeadSnapshotTransport(configuration, authController, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Fresh staging V2 bootstrap and bounded refresh use the same owner and
 * workspace engine; the synthetic startup workspace remains separate. */
export function createLeadReadV2Transport() {
  return new LeadReadV2Transport(configuration, authController, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Explicit registration only. Creating this adapter never asks for permission or registers a token. */
export function createAndroidNotificationRegistration() {
  return new AndroidNotificationRegistration(
    configuration,
    authController,
    admissionLifecycle,
  );
}

/** Fixed metadata reads for an explicitly reviewed staging line. No polling or call controls. */
export function createCallingReadTransport(connectionId: string) {
  return new CallingReadTransport(
    configuration,
    authController,
    connectionId,
    admissionLifecycle,
  );
}

/** A fixed commit/receipt adapter only. A fresh edit capability and durable
 * outbox admission are separate requirements; this factory never submits. */
export function createLeadEditTransport(
  authorize?: LeadEditRequestAuthorityResolver,
) {
  return new LeadEditTransport(
    configuration,
    authController,
    admissionLifecycle,
    undefined,
    authorize,
  );
}

/** Fresh record-specific edit/recovery observation bound to an existing read owner. */
export function createLeadEditAdmissionTransport(parent: LeadReadAdmission) {
  return new LeadEditAdmissionTransport(configuration, authController, parent, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Explicit capture/directory observations within the existing read lifetime. */
export function createLeadCreateAdmissionTransport(
  parent: LeadReadV2Admission,
) {
  return new LeadCreateAdmissionTransport(
    configuration,
    authController,
    parent,
    {
      requestId: randomUUID,
      lifecycle: admissionLifecycle,
    },
  );
}

/** Fixed new-lead delivery and receipt paths on the same shared worker. */
export function createLeadCreateTransport(
  authorize: LeadCreateRequestAuthorityResolver,
) {
  return new LeadCreateTransport(
    configuration,
    authController,
    admissionLifecycle,
    authorize,
  );
}

/** Explicit exact-project header/child admission; no request runs at construction. */
export function createProjectGateAdmissionTransport() {
  return new ProjectGateAdmissionTransport(configuration, authController, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Transient assigned-project choices; selecting one still requires admission. */
export function createProjectGateProjectsTransport() {
  return new ProjectGateProjectsTransport(configuration, authController, {
    requestId: randomUUID,
    lifecycle: admissionLifecycle,
  });
}

/** Admitted versioned gateway on the existing immutable command worker. */
export function createProjectGateV2Transport(
  authorize: ProjectGateRequestAuthorityResolver,
) {
  return new ProjectGateV2Transport(
    configuration,
    authController,
    admissionLifecycle,
    authorize,
  );
}

/** A report child uses this exact installed read parent; gate-submit access
 * never participates in report draft or delivery admission. */
export function createProjectSiteReportAdmissionTransport(
  parent: ProjectGateReadAdmission,
) {
  return new ProjectSiteReportAdmissionTransport(
    configuration,
    authController,
    parent,
    { requestId: randomUUID, lifecycle: admissionLifecycle },
  );
}

export function createProjectSiteReportV2Transport(
  authorize: ProjectSiteReportRequestAuthorityResolver,
) {
  return new ProjectSiteReportV2Transport(
    configuration,
    authController,
    admissionLifecycle,
    authorize,
  );
}
