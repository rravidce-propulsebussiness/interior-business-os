-- Native devices are separate from browser Web Push subscriptions.
-- Service role only; the authenticated API verifies membership and permission.
create table public.android_push_devices (
  token text primary key check (length(token) between 20 and 4096),
  organization_id uuid not null,
  user_id uuid not null,
  updated_at timestamptz not null default now(),
  foreign key (organization_id, user_id)
    references public.organization_memberships(organization_id, user_id) on delete cascade
);

create index android_push_devices_organization
  on public.android_push_devices(organization_id, updated_at desc);

alter table public.android_push_devices enable row level security;
alter table public.android_push_devices force row level security;
revoke all on public.android_push_devices from public, anon, authenticated;
grant select, insert, update, delete on public.android_push_devices to service_role;
