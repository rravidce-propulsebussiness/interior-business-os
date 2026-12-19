-- A draft belongs to one member. Publishing or performing a business action
-- still requires the module's normal permissions and workflow.
create table public.mobile_workspace_drafts (
  organization_id uuid not null,
  user_id uuid not null,
  id uuid not null,
  module text not null check (length(module) between 1 and 80),
  fields jsonb not null check (jsonb_typeof(fields)='object' and octet_length(fields::text)<=24000),
  version integer not null default 1 check (version>0),
  updated_at timestamptz not null default now(),
  primary key (organization_id,user_id,id),
  foreign key (organization_id,user_id) references public.organization_memberships(organization_id,user_id) on delete cascade
);
alter table public.mobile_workspace_drafts enable row level security;
alter table public.mobile_workspace_drafts force row level security;
revoke all on public.mobile_workspace_drafts from public,anon,authenticated;
grant select,insert,update(fields,version,updated_at) on public.mobile_workspace_drafts to authenticated;
create policy mobile_own_drafts on public.mobile_workspace_drafts for all to authenticated
 using (user_id=(select auth.uid()) and exists (
   select 1 from public.organization_memberships m
   where m.organization_id=mobile_workspace_drafts.organization_id
     and m.user_id=(select auth.uid()) and m.status='active'
 ))
 with check (user_id=(select auth.uid()) and exists (
   select 1 from public.organization_memberships m
   where m.organization_id=mobile_workspace_drafts.organization_id
     and m.user_id=(select auth.uid()) and m.status='active'
 ));
