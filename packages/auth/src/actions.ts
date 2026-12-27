'use server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  createOwnerProvisioningDatabase,
  createServerDatabase,
  isSupabaseConfigured,
} from '@business-os/database/server';
import {
  loginSchema,
  signupSchema,
  safeFailure,
  DomainError,
} from '@business-os/shared';
import { serverServices, workspaceScope } from './server';
import { resolveLoginDestination } from './login-destination';

export async function signIn(_state: { message: string }, form: FormData) {
  try {
    if (!isSupabaseConfigured())
      return {
        message: 'Authentication is not configured. Contact the administrator.',
      };
    const input = loginSchema.parse(Object.fromEntries(form));
    const client = await createServerDatabase();
    const { data: signedIn, error } =
      await client.auth.signInWithPassword(input);
    if (error || !signedIn.user)
      return {
        message: 'Sign-in failed. Check your credentials or contact support.',
      };
    // Same account and credentials can enter the owner dashboard or a
    // separately shared homeowner project; never choose by email text alone.
    const destination = await resolveLoginDestination(
      client,
      signedIn.user.id,
      {
        preferClient: form.get('loginAudience') === 'client',
      },
    );
    return {
      message: '',
      authenticated: true,
      clientPortal: destination === '/client',
    };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}
export async function signUp(_state: { message: string }, form: FormData) {
  try {
    if (!isSupabaseConfigured())
      return {
        message: 'Authentication is not configured. Contact the administrator.',
      };
    const input = signupSchema.parse(Object.fromEntries(form));
    const client = await createServerDatabase();
    const { error } = await client.auth.signUp({
      email: input.email,
      password: input.password,
      options: { data: { full_name: input.fullName } },
    });
    if (error)
      return {
        message:
          'Registration could not be completed. Please try again or contact support.',
      };
    return {
      message:
        'Check your email to confirm your account, then sign in. If this account already exists, use sign in.',
    };
  } catch (error) {
    return { message: safeFailure(error).message };
  }
}
export async function signOut() {
  await endSession();
  redirect('/login');
}
export async function endSession() {
  const client = await createServerDatabase();
  const { data } = await client.auth.getUser();
  const { error } = await client.auth.signOut({ scope: 'global' });
  if (error) throw new DomainError('INTERNAL_ERROR');
  // Global logout revokes every login for this authenticated user. Retire
  // only that user's push subscriptions, never the company's other devices.
  if (data.user) {
    try {
      const database = createOwnerProvisioningDatabase();
      const results = await Promise.allSettled([
        database
          .from('android_push_devices')
          .delete()
          .eq('user_id', data.user.id),
        database
          .from('whatsapp_call_push_subscriptions')
          .delete()
          .eq('user_id', data.user.id),
      ]);
      if (
        results.some(
          (result) => result.status === 'rejected' || result.value.error,
        )
      )
        console.warn('auth.signout.push_cleanup_failed');
    } catch {
      // Do not trap a user in a session when push cleanup is unavailable.
      console.warn('auth.signout.push_cleanup_failed');
    }
  }
  (await cookies()).delete('business-os-organization');
  (await cookies()).delete('business-os-workspace-route');
}
export async function switchOrganization(form: FormData) {
  const { authorization, repository } = await serverServices();
  // A verified customer domain is permanently scoped to its own company.
  // Do not allow cross-company navigation under a customer's hostname.
  const scope = await workspaceScope();
  if (scope?.kind === 'hostname') throw new DomainError('FORBIDDEN');
  const id = await authorization.validateOrganizationSwitch(
    String(form.get('organizationId') ?? ''),
  );
  (await cookies()).set('business-os-organization', id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  if (process.env.BUSINESS_OS_TENANT_ROUTES_ENABLED === 'true') {
    const organization = await repository.organization(id);
    // The human-readable slug is metadata, never an authorization decision.
    if (organization.slug) {
      (await cookies()).set('business-os-workspace-route', organization.slug, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
      redirect('/' + organization.slug + '/dashboard');
    }
  }
  redirect('/dashboard');
}
