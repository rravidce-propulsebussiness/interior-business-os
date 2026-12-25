begin;

-- A project workspace is one existing normalized mobile record. Its journal is
-- committed with the business transaction. It is never a write queue or an
-- authorization lease. Tenant/global epochs conservatively invalidate shared
-- dependencies; independent project changes retain independent cursors.
create table private.mobile_project_feed_scopes (
  scope_key text primary key,
  organization_id uuid,
  generation uuid not null default gen_random_uuid(),
  revision bigint not null default 0 check (revision >= 0),
  marker uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  check ((scope_key = 'global' and organization_id is null)
    or (organization_id is not null and scope_key = 'tenant:' || organization_id::text))
);
create table private.mobile_project_feed_heads (
  organization_id uuid not null,
  project_id uuid not null,
  source uuid not null default gen_random_uuid(),
  marker uuid not null default gen_random_uuid(),
  revision bigint not null default 0 check (revision >= 0),
  floor bigint not null default 0 check (floor >= 0 and floor <= revision),
  live boolean not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, project_id)
);
-- The per-commit marker also distinguishes a restored/forked counter at the
-- same numeric revision. A restored exact head can only match its exact data.
-- There is intentionally no FK to business projects: a deleted project's
-- identity and tombstone must survive that project's deletion.
create index mobile_project_feed_heads_retention
  on private.mobile_project_feed_heads(organization_id, live, updated_at desc, project_id);
create table private.mobile_project_feed_events (
  organization_id uuid not null,
  project_id uuid not null,
  source uuid not null,
  revision bigint not null check (revision > 0),
  action text not null check (action in ('upsert','delete')),
  created_at timestamptz not null default now(),
  primary key (organization_id, project_id, revision),
  foreign key (organization_id, project_id)
    references private.mobile_project_feed_heads on delete cascade
);
create table private.mobile_project_feed_pending (
  transaction_id xid8 not null,
  scope_key text not null,
  organization_id uuid,
  project_id uuid,
  created_source boolean not null default false,
  primary key (transaction_id, scope_key)
);
create table private.mobile_project_feed_dependencies (
  relation regclass primary key,
  mode text not null check (mode in ('project','projects','tenant','buyer','global','marketplace_epoch'))
);

do $private$
declare t text;
begin
  foreach t in array array['mobile_project_feed_scopes','mobile_project_feed_heads',
    'mobile_project_feed_events','mobile_project_feed_pending','mobile_project_feed_dependencies'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('alter table private.%I force row level security',t);
    execute format('create policy deny_client on private.%I as restrictive for all to public using(false) with check(false)',t);
    execute format('revoke all on private.%I from public, anon, authenticated',t);
  end loop;
end;
$private$;

create function private.mobile_project_feed_enqueue(
  p_key text, p_org uuid default null, p_project uuid default null,
  p_created boolean default false
) returns void language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(case
    when p_key='global' then p_org is null and p_project is null
    when p_project is null then p_org is not null and p_key='tenant:'||p_org::text
    else p_org is not null and p_key='project:'||p_org::text||':'||p_project::text
  end,false) then raise exception 'Invalid internal feed scope'; end if;
  insert into private.mobile_project_feed_pending(transaction_id,scope_key,organization_id,project_id,created_source)
  values(pg_current_xact_id(),p_key,p_org,p_project,p_created)
  on conflict(transaction_id,scope_key) do update
    set created_source=private.mobile_project_feed_pending.created_source or excluded.created_source;
end;
$$;

-- Trigger collection does not lock a feed head while canonical writers still
-- acquire project/evidence/receipt locks. At transaction end, sorted head locks
-- serialize each scope before its revision becomes visible. Sequence values or
-- transaction IDs alone cannot provide this commit-order guarantee.
create function private.mobile_project_feed_flush()
returns trigger language plpgsql security definer set search_path='' as $$
declare v record; h private.mobile_project_feed_heads; v_live boolean;
  v_source uuid; v_revision bigint; v_org uuid;
begin
  for v in select * from private.mobile_project_feed_pending
    where transaction_id=pg_current_xact_id()
    order by case when scope_key='global' then 0 when project_id is null then 1 else 2 end,scope_key
    for update
  loop
    if v.project_id is null then
      insert into private.mobile_project_feed_scopes(scope_key,organization_id)
        values(v.scope_key,v.organization_id) on conflict do nothing;
      update private.mobile_project_feed_scopes set
        generation=case when revision=9223372036854775807 then gen_random_uuid() else generation end,
        revision=case when revision=9223372036854775807 then 1 else revision+1 end,
        marker=gen_random_uuid(),updated_at=clock_timestamp()
      where scope_key=v.scope_key;
    else
      select exists(select 1 from public.projects p
        where p.organization_id=v.organization_id and p.id=v.project_id) into v_live;
      insert into private.mobile_project_feed_heads(organization_id,project_id,live)
        values(v.organization_id,v.project_id,false) on conflict do nothing;
      select * into strict h from private.mobile_project_feed_heads
        where organization_id=v.organization_id and project_id=v.project_id for update;
      if v.created_source or (v_live and not h.live) or h.revision=9223372036854775807 then
        v_source:=gen_random_uuid();v_revision:=1;
        delete from private.mobile_project_feed_events
          where organization_id=v.organization_id and project_id=v.project_id;
      else v_source:=h.source;v_revision:=h.revision+1; end if;
      update private.mobile_project_feed_heads set source=v_source,marker=gen_random_uuid(),revision=v_revision,
        floor=greatest(0,v_revision-512),live=v_live,updated_at=clock_timestamp()
        where organization_id=v.organization_id and project_id=v.project_id;
      insert into private.mobile_project_feed_events(organization_id,project_id,source,revision,action)
        values(v.organization_id,v.project_id,v_source,v_revision,case when v_live then 'upsert' else 'delete' end);
      delete from private.mobile_project_feed_events where organization_id=v.organization_id
        and project_id=v.project_id and revision<=greatest(0,v_revision-512);
    end if;
  end loop;
  -- Every project INSERT/DELETE also invalidates its tenant. The tenant head
  -- lock serializes this bounded tombstone retirement. Losing an older deleted
  -- head cannot revive its cursor: recreation receives a fresh source UUID.
  for v_org in select distinct organization_id from private.mobile_project_feed_pending
    where transaction_id=pg_current_xact_id() and project_id is null and organization_id is not null
  loop
    delete from private.mobile_project_feed_heads retired using (
      select project_id from private.mobile_project_feed_heads
      where organization_id=v_org and not live
      order by updated_at desc,project_id offset 512
    ) stale where retired.organization_id=v_org and retired.project_id=stale.project_id;
  end loop;
  delete from private.mobile_project_feed_pending where transaction_id=pg_current_xact_id();
  return null;
end;
$$;
create constraint trigger mobile_project_feed_flush
  after insert or update on private.mobile_project_feed_pending
  deferrable initially deferred for each row execute function private.mobile_project_feed_flush();

create function private.mobile_project_feed_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare prior jsonb; following jsonb; r jsonb; v_org uuid; v_project uuid;
  v_mode text:=TG_ARGV[0]; v_created boolean;
begin
  if TG_OP<>'INSERT' then prior:=to_jsonb(OLD); end if;
  if TG_OP<>'DELETE' then following:=to_jsonb(NEW); end if;
  if TG_OP='UPDATE' and prior=following then return NEW; end if;
  for r in select distinct x from unnest(array[prior,following]) x where x is not null
  loop
    v_org:=null;v_project:=null;
    if v_mode='global' then
      perform private.mobile_project_feed_enqueue('global');continue;
    elsif v_mode='marketplace_epoch' then
      if r->>'kind'='material' then
        select organization_id,project_id into v_org,v_project from private.site_material_needs where id=(r->>'entity_id')::uuid;
      elsif r->>'kind' in ('project','site') then
        select organization_id,id into v_org,v_project from public.projects where id=(r->>'entity_id')::uuid;
      end if;
      if v_org is null or v_project is null then
        perform private.mobile_project_feed_enqueue('global');continue;
      end if;
    else
      v_org:=(r->>case when v_mode='buyer' then 'buyer_organization_id' else 'organization_id' end)::uuid;
      if v_mode='projects' then v_project:=(r->>'id')::uuid;
      elsif v_mode='project' then v_project:=(r->>'project_id')::uuid; end if;
      if v_org is null then perform private.mobile_project_feed_enqueue('global');continue; end if;
    end if;
    if v_mode in ('tenant','buyer','projects') or v_project is null then
      perform private.mobile_project_feed_enqueue('tenant:'||v_org::text,v_org);
    end if;
    if v_project is not null then
      v_created:=v_mode='projects' and following is not null and r=following
        and (TG_OP='INSERT' or prior->>'id' is distinct from following->>'id'
          or prior->>'organization_id' is distinct from following->>'organization_id');
      perform private.mobile_project_feed_enqueue('project:'||v_org::text||':'||v_project::text,v_org,v_project,v_created);
    end if;
  end loop;
  if TG_OP='DELETE' then return OLD; end if;return NEW;
end;
$$;
create function private.mobile_project_feed_truncated()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.mobile_project_feed_enqueue('global');return null;
end;
$$;
create function private.mobile_project_feed_projects_truncating()
returns trigger language plpgsql security definer set search_path='' as $$
declare p record;
begin
  for p in select organization_id,id from public.projects order by organization_id,id loop
    perform private.mobile_project_feed_enqueue('tenant:'||p.organization_id::text,p.organization_id);
    perform private.mobile_project_feed_enqueue('project:'||p.organization_id::text||':'||p.id::text,p.organization_id,p.id);
  end loop;
  return null;
end;
$$;
create trigger mobile_project_feed_projects_truncating before truncate on public.projects
  for each statement execute function private.mobile_project_feed_projects_truncating();

-- Audited transitive RPC, direct-query and navigation dependencies.
insert into private.mobile_project_feed_dependencies(relation,mode) values
  ('auth.users'::regclass,'global'),
  ('private.client_design_decisions'::regclass,'tenant'),
  ('private.client_project_access'::regclass,'tenant'),
  ('private.construction_project_roles'::regclass,'project'),
  ('private.construction_project_stages'::regclass,'project'),
  ('private.construction_project_workflows'::regclass,'project'),
  ('private.construction_stage_clearances'::regclass,'project'),
  ('private.construction_stage_dependencies'::regclass,'project'),
  ('private.construction_stage_execution'::regclass,'project'),
  ('private.construction_stage_inspections'::regclass,'project'),
  ('private.construction_stage_qc_item_reviews'::regclass,'project'),
  ('private.construction_stage_record_links'::regclass,'project'),
  ('private.construction_stage_reviews'::regclass,'project'),
  ('private.construction_stage_tasks'::regclass,'project'),
  ('private.lead_quotation_links'::regclass,'tenant'),
  ('private.marketplace_orders'::regclass,'buyer'),
  ('private.marketplace_products'::regclass,'global'),
  ('private.marketplace_sellers'::regclass,'global'),
  ('private.project_advance_proformas'::regclass,'tenant'),
  ('private.project_advance_requirements'::regclass,'project'),
  ('private.project_agreement_events'::regclass,'project'),
  ('private.project_client_requests'::regclass,'project'),
  ('private.project_curing_plans'::regclass,'project'),
  ('private.project_daily_report_sources'::regclass,'project'),
  ('private.project_marketplace_request_epochs'::regclass,'marketplace_epoch'),
  ('private.project_preflight'::regclass,'project'),
  ('private.project_stage_activity_progress'::regclass,'project'),
  ('private.project_stage_guidance'::regclass,'project'),
  ('private.project_stage_item_schedule'::regclass,'project'),
  ('private.project_stage_lifecycle_changes'::regclass,'project'),
  ('private.project_stage_lifecycle_sources'::regclass,'project'),
  ('private.project_stage_optional_items'::regclass,'project'),
  ('private.project_stage_qc_media_sources'::regclass,'project'),
  ('private.project_work_item_events'::regclass,'project'),
  ('private.quotation_final_selections'::regclass,'tenant'),
  ('private.site_checks'::regclass,'project'),
  ('private.site_designs'::regclass,'project'),
  ('private.site_events'::regclass,'project'),
  ('private.site_gate'::regclass,'project'),
  ('private.site_material_needs'::regclass,'project'),
  ('private.site_media'::regclass,'project'),
  ('private.site_reports'::regclass,'project'),
  ('private.site_state'::regclass,'project'),
  ('private.site_team'::regclass,'project'),
  ('public.branches'::regclass,'tenant'),
  ('public.change_orders'::regclass,'tenant'),
  ('public.construction_boq_documents'::regclass,'project'),
  ('public.contracts'::regclass,'tenant'),
  ('public.customers'::regclass,'tenant'),
  ('public.industries'::regclass,'global'),
  ('public.invoices'::regclass,'tenant'),
  ('public.leads'::regclass,'tenant'),
  ('public.membership_roles'::regclass,'tenant'),
  ('public.modules'::regclass,'global'),
  ('public.organization_entitlements'::regclass,'tenant'),
  ('public.organization_industries'::regclass,'tenant'),
  ('public.organization_memberships'::regclass,'tenant'),
  ('public.organizations'::regclass,'global'),
  ('public.payment_requests'::regclass,'tenant'),
  ('public.payment_schedule_items'::regclass,'tenant'),
  ('public.payment_schedules'::regclass,'tenant'),
  ('public.payments'::regclass,'tenant'),
  ('public.permissions'::regclass,'global'),
  ('public.plan_modules'::regclass,'global'),
  ('public.plans'::regclass,'global'),
  ('public.profiles'::regclass,'global'),
  ('public.project_inspections'::regclass,'project'),
  ('public.project_tasks'::regclass,'project'),
  ('public.projects'::regclass,'projects'),
  ('public.purchase_orders'::regclass,'tenant'),
  ('public.quotation_customer_responses'::regclass,'tenant'),
  ('public.quotation_items'::regclass,'tenant'),
  ('public.quotation_revisions'::regclass,'tenant'),
  ('public.quotation_share_links'::regclass,'tenant'),
  ('public.quotations'::regclass,'tenant'),
  ('public.role_permissions'::regclass,'tenant'),
  ('public.roles'::regclass,'tenant');
do $triggers$
declare r record;
begin
  for r in select * from private.mobile_project_feed_dependencies order by relation::text loop
    execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',r.relation,r.mode);
    execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',r.relation);
  end loop;
end;
$triggers$;
-- Trigger DDL locks all dependencies before this bootstrap, closing the gap
-- between the migration's source inventory and future transactional changes.
insert into private.mobile_project_feed_scopes(scope_key) values('global');
insert into private.mobile_project_feed_scopes(scope_key,organization_id)
  select 'tenant:'||id::text,id from public.organizations;
insert into private.mobile_project_feed_heads(organization_id,project_id,live)
  select organization_id,id,true from public.projects;

-- Projection clocks are separate from the offline authorization lease. Curing
-- round starts/grace deadlines and both relevant midnights require a fresh
-- projection without expiring an otherwise valid offline project grant.
create function private.mobile_project_feed_deadlines(p_org uuid,p_project uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with clock as (
    select now() observed,private.project_zone(p_org) zone,
      (now() at time zone private.project_zone(p_org))::date today
  ), grant_times as (
    select t from public.organization_entitlements e,clock c,
      lateral unnest(array[e.valid_from,e.valid_until]) t
    where e.organization_id=p_org and t>=c.observed
  ), rounds as (
    select p.id,((d::date+t) at time zone c.zone) round_at,p.grace_minutes
    from private.project_curing_plans p cross join clock c
    cross join lateral generate_series(greatest(p.starts_on,c.today-1),least(p.ends_on,c.today+1),interval '1 day') d
    cross join lateral unnest(p.round_times) t
    where p.organization_id=p_org and p.project_id=p_project and p.status='active'
  ), boundaries as (
    select ((c.today+1)::timestamp at time zone c.zone) at from clock c
    union all select ((current_date+1)::timestamp at time zone current_setting('TimeZone'))
    union all select t from grant_times
    union all select q.expires_at from public.quotation_share_links q,clock c
      where q.organization_id=p_org and q.revoked_at is null and q.expires_at>=c.observed
    union all select t from rounds r cross join clock c,
      lateral unnest(array[r.round_at,r.round_at+make_interval(mins=>r.grace_minutes)]) t
      where t>=c.observed and not exists(select 1 from private.site_gate g
        where g.curing_plan_id=r.id and g.round_at=r.round_at)
  ) select jsonb_build_object(
    'expires_at',to_char((select min(at) from boundaries) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'grant_expires_at',to_char((select min(t) from grant_times) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))
$$;

create function public.mobile_project_workspace_feed_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid();v_readable boolean;v_complete boolean;
  h private.mobile_project_feed_heads;v_tenant uuid;v_global uuid;v_clock jsonb;
  v_base jsonb;
begin
  if v_actor is null or p_org is null or p_project is null
    or not private.is_member(p_org) or not private.entitled(p_org,'projects') then
    raise exception 'Project workspace unavailable' using errcode='42501';
  end if;
  select exists(select 1 from public.projects p where p.organization_id=p_org and p.id=p_project
    and not p.is_sales_prospect and not p.removed_from_workspace
    and (private.commercial_access(p_org,'project.view','projects') or private.site_access(p_org,p_project))) into v_readable;
  v_base:=jsonb_build_object('schemaVersion',1,'actor_id',v_actor,'organization_id',p_org,'project_id',p_project,
    'readable',v_readable,'complete',true,'source',null,'change',null,'revision',null,'floor',null,'tenant',null,'global',null,
    'observed_at',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'expires_at',null,'grant_expires_at',null);
  if not v_readable then return v_base;end if;
  select * into h from private.mobile_project_feed_heads where organization_id=p_org and project_id=p_project;
  select marker into v_tenant from private.mobile_project_feed_scopes where scope_key='tenant:'||p_org::text;
  select marker into v_global from private.mobile_project_feed_scopes where scope_key='global';
  -- Reads never seed missing source metadata or force another transaction's
  -- deferred journal. A caller reading its own uncommitted write is incomplete.
  v_complete:=h.source is not null and h.live and v_tenant is not null and v_global is not null
    and not exists(select 1 from private.mobile_project_feed_pending where transaction_id=pg_current_xact_id_if_assigned()
      and scope_key in ('global','tenant:'||p_org::text,'project:'||p_org::text||':'||p_project::text));
  if not v_complete then return v_base||jsonb_build_object('complete',false);end if;
  v_clock:=private.mobile_project_feed_deadlines(p_org,p_project);
  return v_base||v_clock||jsonb_build_object('source',h.source,'change',h.marker,'revision',h.revision::text,'floor',h.floor::text,
    'tenant',v_tenant,'global',v_global);
end;
$$;

revoke all on function private.mobile_project_feed_enqueue(text,uuid,uuid,boolean) from public,anon,authenticated;
revoke all on function private.mobile_project_feed_flush() from public,anon,authenticated;
revoke all on function private.mobile_project_feed_changed() from public,anon,authenticated;
revoke all on function private.mobile_project_feed_truncated() from public,anon,authenticated;
revoke all on function private.mobile_project_feed_projects_truncating() from public,anon,authenticated;
revoke all on function private.mobile_project_feed_deadlines(uuid,uuid) from public,anon,authenticated;
revoke all on function public.mobile_project_workspace_feed_context(uuid,uuid) from public,anon;
grant execute on function public.mobile_project_workspace_feed_context(uuid,uuid) to authenticated;

comment on function public.mobile_project_workspace_feed_context(uuid,uuid) is
  'Read-only authorized project record head and next projection/authority clock boundaries. A cursor is not an authorization grant.';
commit;
