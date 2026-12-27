import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useWorkspace } from '../data/WorkspaceProvider';
import { authController, universalApi } from '../auth/client';
import { googleAvailable } from '../auth/google-credentials';
import { AuthClientError, safeAuthError } from '../auth/errors';
import type { OrganizationChoice } from '../auth/scoped-api';
import { StagingReadControls } from '../ui/StagingReadControls';
import { StagingAndroidRegistration } from '../ui/StagingAndroidRegistration';
import { StagingCallingRead } from '../ui/StagingCallingRead';
import { StagingWhatsAppInbox } from '../ui/StagingWhatsAppInbox';
import { ProjectGatePicker } from '../ui/ProjectGatePicker';
import {
  Badge,
  Button,
  Card,
  Field,
  Notice,
  Screen,
  ui,
} from '../ui/components';

const subscribeScope = (listener: () => void) =>
  authController.scope.subscribe(listener);
const scopeSnapshot = () => authController.scope.capture().epoch;

function OrganizationDirectory({
  epoch,
  selected,
  busy,
  onSelect,
}: {
  epoch: number;
  selected: string | null;
  busy: boolean;
  onSelect(organization: OrganizationChoice): void;
}) {
  const [page, setPage] = useState<{
    organizations: OrganizationChoice[];
    nextCursor: string | null;
    loading: boolean;
    message: string;
  }>({ organizations: [], nextCursor: null, loading: true, message: '' });
  const mounted = useRef(false);
  const request = useRef(0);
  const load = useCallback(
    async (cursor?: string) => {
      const attempt = ++request.current;
      const scope = authController.scope.capture();
      if (scope.epoch !== epoch) return;
      try {
        const result = await universalApi.session(cursor ? { cursor } : {});
        if (
          !mounted.current ||
          attempt !== request.current ||
          !authController.scope.isCurrent(scope)
        )
          return;
        setPage((previous) => ({
          organizations: cursor
            ? [
                ...previous.organizations,
                ...result.organizations.filter(
                  (row) =>
                    !previous.organizations.some((old) => old.id === row.id),
                ),
              ]
            : result.organizations,
          nextCursor: result.pagination.nextCursor,
          loading: false,
          message: '',
        }));
      } catch (error) {
        if (
          mounted.current &&
          attempt === request.current &&
          authController.scope.isCurrent(scope)
        )
          setPage((previous) => ({
            ...previous,
            loading: false,
            message: safeAuthError(error).message,
          }));
      }
    },
    [epoch],
  );
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      request.current += 1;
    };
  }, [load]);
  function refresh(cursor?: string) {
    setPage((previous) => ({ ...previous, loading: true, message: '' }));
    void load(cursor);
  }
  return (
    <>
      {page.organizations.map((organization) => (
        <Button
          key={organization.id}
          title={organization.name}
          secondary={selected !== organization.id}
          busy={busy || page.loading}
          onPress={() => onSelect(organization)}
        />
      ))}
      {!page.organizations.length && !page.loading && (
        <Text style={ui.muted}>
          No authorized test organizations are loaded.
        </Text>
      )}
      {page.nextCursor && (
        <Button
          title="More organizations"
          secondary
          busy={busy || page.loading}
          onPress={() => refresh(page.nextCursor!)}
        />
      )}
      <Button
        title="Refresh organizations"
        secondary
        busy={busy || page.loading}
        onPress={() => refresh()}
      />
      {!!page.message && <Notice>{page.message}</Notice>}
    </>
  );
}

function CredentialsForm({
  available,
  google,
  busy,
  onSignIn,
}: {
  available: boolean;
  google: boolean;
  busy: boolean;
  onSignIn(google: boolean, email: string, password: string): void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  function submit(withGoogle: boolean) {
    const submittedPassword = password;
    setPassword('');
    onSignIn(withGoogle, email, submittedPassword);
  }
  return (
    <Card title="Sign in">
      <Field
        label="Email address"
        value={email}
        onChange={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
      />
      <Field label="Password" value={password} onChange={setPassword} secure />
      <View style={ui.row}>
        <Button
          title="Sign in with email"
          busy={busy}
          disabled={!available}
          onPress={() => submit(false)}
        />
        {google && (
          <Button
            title="Continue with Google"
            secondary
            busy={busy}
            onPress={() => submit(true)}
          />
        )}
      </View>
    </Card>
  );
}

export default function SignIn() {
  const {
    openStagingWorkspace,
    openStagingProject,
    returnToTestWorkspace,
    kind,
    switching,
    store,
    online,
    admission,
  } = useWorkspace();
  const auth = useSyncExternalStore(
    authController.subscribe,
    authController.getSnapshot,
    authController.getSnapshot,
  );
  const epoch = useSyncExternalStore(
    subscribeScope,
    scopeSnapshot,
    scopeSnapshot,
  );
  const [feedback, setFeedback] = useState<{
    epoch: number;
    message: string;
  } | null>(null);
  const [pending, setPending] = useState<{
    epoch: number;
    attempt: number;
  } | null>(null);
  const mounted = useRef(false);
  const action = useRef(0);
  useEffect(() => {
    mounted.current = true;
    void authController.restore();
    return () => {
      mounted.current = false;
      action.current += 1;
    };
  }, []);
  async function signIn(google: boolean, email: string, password: string) {
    const attempt = ++action.current;
    let scope = authController.scope.capture();
    setFeedback(null);
    try {
      const completion = google
        ? authController.signInGoogle()
        : authController.signInPassword(email, password);
      scope = authController.scope.capture();
      setPending({ epoch: scope.epoch, attempt });
      await completion;
    } catch (error) {
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        setFeedback({
          epoch: scope.epoch,
          message: safeAuthError(error).message,
        });
    } finally {
      if (mounted.current && attempt === action.current) setPending(null);
    }
  }
  async function select(organization: OrganizationChoice) {
    const attempt = ++action.current;
    let scope = authController.scope.capture();
    setFeedback(null);
    try {
      authController.selectOrganization(organization.id);
      scope = authController.scope.capture();
      setPending({ epoch: scope.epoch, attempt });
      const result = await universalApi.session({
        organizationId: organization.id,
      });
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope) &&
        result.activeContext
      )
        setFeedback({
          epoch: scope.epoch,
          message: `Access verified for ${organization.name}. Open staging leads or choose an assigned site project.`,
        });
    } catch (error) {
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        setFeedback({
          epoch: scope.epoch,
          message: safeAuthError(error).message,
        });
    } finally {
      if (mounted.current && attempt === action.current) setPending(null);
    }
  }
  async function signOut() {
    const attempt = ++action.current;
    setFeedback(null);
    const completion = authController.signOut();
    const scope = authController.scope.capture();
    setPending({ epoch: scope.epoch, attempt });
    try {
      await completion;
    } catch (error) {
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        setFeedback({
          epoch: scope.epoch,
          message: safeAuthError(error).message,
        });
    } finally {
      if (mounted.current && attempt === action.current) setPending(null);
    }
  }
  async function openWorkspace(testWorkspace = false) {
    const attempt = ++action.current;
    const scope = authController.scope.capture();
    setPending({ epoch: scope.epoch, attempt });
    setFeedback(null);
    try {
      if (testWorkspace) await returnToTestWorkspace();
      else await openStagingWorkspace();
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        router.replace(testWorkspace ? '/' : '/modules/leads');
    } catch (error) {
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        setFeedback({
          epoch: scope.epoch,
          message: safeAuthError(error).message,
        });
    } finally {
      if (mounted.current && attempt === action.current) setPending(null);
    }
  }
  async function openProject(projectId: string) {
    const attempt = ++action.current;
    const scope = authController.scope.capture();
    setPending({ epoch: scope.epoch, attempt });
    setFeedback(null);
    try {
      await openStagingProject(projectId);
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        router.replace({
          pathname: '/modules/[module]/[id]',
          params: { module: 'projects', id: projectId },
        });
    } catch (error) {
      if (
        mounted.current &&
        attempt === action.current &&
        authController.scope.isCurrent(scope)
      )
        setFeedback({
          epoch: scope.epoch,
          message: safeAuthError(error, 'NETWORK_UNAVAILABLE').message,
        });
    } finally {
      if (mounted.current && attempt === action.current) setPending(null);
    }
  }
  const configuration = authController.configuration;
  const available = configuration.enabled;
  const authenticated = auth.status === 'authenticated';
  const busy = pending?.epoch === epoch || switching;
  const message =
    feedback?.epoch === epoch
      ? feedback.message
      : auth.error
        ? new AuthClientError(auth.error).message
        : '';
  return (
    <Screen
      title="Account & sign-in"
      subtitle="Verify a staging account with the same identity provider used by Business OS."
    >
      {!available && (
        <Notice>
          Sign-in is not configured in this isolated development build. A
          dedicated staging environment and test organization are required
          before connecting an account.
        </Notice>
      )}
      {authenticated ? (
        <Card title="Signed-in staging account">
          <Text style={ui.body}>{auth.user?.email ?? 'Account verified'}</Text>
          <Badge tone="success">Identity restored securely</Badge>
          <OrganizationDirectory
            key={epoch}
            epoch={epoch}
            selected={auth.organizationId}
            busy={busy}
            onSelect={(organization) => void select(organization)}
          />
          {(kind !== 'staging' || !store || admission?.projectId) && (
            <Button
              title="Open staging leads"
              busy={busy}
              disabled={!auth.organizationId || !online}
              onPress={() => void openWorkspace()}
            />
          )}
          <StagingReadControls />
          {auth.organizationId && (
            <ProjectGatePicker
              key={epoch}
              busy={busy}
              online={online}
              selected={admission?.projectId}
              onSelect={(projectId) => {
                void openProject(projectId);
              }}
            />
          )}
          {auth.organizationId && (
            <StagingAndroidRegistration
              key={epoch}
              online={online}
              disabled={busy}
            />
          )}
          {auth.organizationId &&
            !(kind === 'staging' && store?.mode === 'verified') && (
              <StagingCallingRead key={epoch} online={online} disabled={busy} />
            )}
          {auth.organizationId &&
            (kind === 'staging' && store?.mode === 'verified' ? (
              <Button
                title="Open WhatsApp"
                secondary
                disabled={busy}
                onPress={() => router.push('/modules/whatsapp')}
              />
            ) : (
              <StagingWhatsAppInbox
                key={epoch}
                online={online}
                disabled={busy}
              />
            ))}
          <Button title="Sign out" secondary onPress={() => void signOut()} />
        </Card>
      ) : (
        <CredentialsForm
          available={available}
          google={available && googleAvailable(configuration.config)}
          busy={
            busy || auth.status === 'restoring' || auth.status === 'signing-in'
          }
          onSignIn={(google, email, password) =>
            void signIn(google, email, password)
          }
        />
      )}
      {!!message && <Notice>{message}</Notice>}
      {kind === 'staging' && (
        <Button
          title="Return to test workspace"
          secondary
          busy={busy}
          onPress={() => void openWorkspace(true)}
        />
      )}
      <Notice>
        Staging leads and assigned site projects open after access is verified.
        Returning from the background requires a fresh check. The synthetic A/B
        workspaces keep their own saved drafts.
      </Notice>
    </Screen>
  );
}
