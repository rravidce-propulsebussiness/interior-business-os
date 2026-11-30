begin;
set local lock_timeout = '5s';

-- Publish only tenant-protected, read-authorized rows. The browser uses
-- INSERT/UPDATE notifications to refetch existing server-authorized views.
-- Private construction data stays private: emit only a project invalidation.
create table public.project_live_updates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  project_id uuid not null,
  changed_at timestamptz not null default now(),
  unique (organization_id, project_id),
  constraint project_live_updates_project_fkey
    foreign key (organization_id, project_id)
    references public.projects (organization_id, id) on delete cascade
);
alter table public.project_live_updates enable row level security;
revoke all on public.project_live_updates from public, anon, authenticated;
grant select on public.project_live_updates to authenticated;
create policy project_live_updates_read on public.project_live_updates
  for select to authenticated using (
    private.commercial_access(organization_id, 'project.view', 'projects')
  );

create function private.signal_project_live_update()
returns trigger language plpgsql security definer set search_path = '' as $f$
declare org uuid; project uuid;
begin
  if tg_op = 'DELETE' then
    org := old.organization_id; project := old.project_id;
  else
    org := new.organization_id; project := new.project_id;
  end if;
  -- A cascaded project deletion must not recreate the signal or block cleanup.
  insert into public.project_live_updates(organization_id, project_id, changed_at)
    select p.organization_id, p.id, clock_timestamp()
      from public.projects p where p.organization_id = org and p.id = project
    on conflict (organization_id, project_id)
    do update set changed_at = excluded.changed_at;
  return null;
end
$f$;
revoke all on function private.signal_project_live_update() from public, anon, authenticated;

-- Canonical progress, site activity, QC, curing, stage schedules and tasks.
do $triggers$
declare target regclass;
begin
  foreach target in array array[
    'private.project_stage_activity_progress'::regclass,
    'private.construction_stage_execution'::regclass,
    'private.construction_stage_clearances'::regclass,
    'private.construction_stage_qc_item_reviews'::regclass,
    'private.project_stage_optional_items'::regclass,
    'private.project_stage_item_schedule'::regclass,
    'private.project_curing_plans'::regclass,
    'private.site_events'::regclass,
    'public.project_milestones'::regclass,
    'public.project_tasks'::regclass
  ] loop
    execute format('create trigger project_live_update after insert or update or delete on %s for each row execute function private.signal_project_live_update()', target);
  end loop;
end
$triggers$;

do $publication$
declare tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array['leads', 'projects', 'notifications', 'project_live_updates'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end
$publication$;

-- Reuse the canonical public hostname, publication, component and entitlement
-- check, but return only the immutable version and current forms permission.
-- No published build or asset bytes need to cross the network on cache hits.
create function public.website_public_cache_key(p_hostname text)
returns text language sql stable security invoker set search_path = '' as $f$
  select (site->>'version') || ':' || coalesce(site->>'formsEnabled', 'false')
  from (select public.website_public(p_hostname) as site) as resolved
$f$;
revoke all on function public.website_public_cache_key(text) from public, anon, authenticated;
grant execute on function public.website_public_cache_key(text) to anon, authenticated;

commit;
