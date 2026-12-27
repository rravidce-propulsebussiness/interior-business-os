begin;

-- Additional authority dependencies only. Existing company guards are read,
-- never changed here. No source FK may erase an earlier incarnation. In
-- particular identity_id is not a project_id swept by guarded fixture reset.
create table private.universal_project_gate_epochs (
  kind text not null check (kind in ('actor','organization','global','project')),
  organization_id uuid not null,
  identity_id uuid not null,
  marker uuid not null default gen_random_uuid(),
  primary key(kind,organization_id,identity_id),
  check ((kind in ('actor','global') and organization_id='00000000-0000-0000-0000-000000000000')
    or (kind='organization' and organization_id=identity_id) or kind='project'),
  check (kind<>'global' or identity_id='00000000-0000-0000-0000-000000000000')
);
create table private.universal_project_gate_pending (
  transaction_id xid8 not null,
  parent_scope text not null,
  kind text not null check (kind in ('actor','organization','global','project')),
  organization_id uuid not null,
  identity_id uuid not null,
  primary key(transaction_id,parent_scope,kind,organization_id,identity_id),
  check (parent_scope=case when kind in ('actor','global') then 'global'
    when kind='organization' then 'tenant:'||organization_id::text
    else 'project:'||organization_id::text||':'||identity_id::text end),
  check ((kind in ('actor','global') and organization_id='00000000-0000-0000-0000-000000000000')
    or (kind='organization' and organization_id=identity_id) or kind='project'),
  check (kind<>'global' or identity_id='00000000-0000-0000-0000-000000000000')
);
-- Empty by default. This only restricts the new staging v2 boundary; it does
-- not change permissions or disable existing canonical/legacy entry points.
create table private.universal_staging_project_gate_scopes (
  organization_id uuid not null,
  project_id uuid not null,
  generation uuid not null default gen_random_uuid(),
  enabled boolean not null default false,
  commands_enabled boolean not null default false,
  reviewed_until timestamptz not null check(isfinite(reviewed_until)),
  lease_seconds integer not null check(lease_seconds between 1 and 300),
  primary key(organization_id,project_id),
  foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
do $private$
declare tab text;
begin
  foreach tab in array array['universal_project_gate_epochs','universal_project_gate_pending','universal_staging_project_gate_scopes'] loop
    execute format('alter table private.%I enable row level security',tab);
    execute format('alter table private.%I force row level security',tab);
    execute format('revoke all on private.%I from public,anon,authenticated',tab);
    execute format('create policy deny_client on private.%I as restrictive for all to public using(false) with check(false)',tab);
  end loop;
end
$private$;
create function private.universal_project_gate_enrollment_changed()
returns trigger language plpgsql set search_path='' as $$
begin
  new.generation:=gen_random_uuid();
  return new;
end
$$;
create trigger universal_project_gate_enrollment_changed
  before insert or update on private.universal_staging_project_gate_scopes
  for each row execute function private.universal_project_gate_enrollment_changed();

create function private.universal_project_gate_enqueue(p_kind text,p_org uuid,p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare parent text; zero constant uuid:='00000000-0000-0000-0000-000000000000';
begin
  if p_kind is null or p_kind not in ('actor','organization','global','project') or p_org is null or p_id is null
    or (p_kind in ('actor','global') and p_org<>zero)
    or (p_kind='organization' and p_org<>p_id) or (p_kind='global' and p_id<>zero) then
    raise exception 'Invalid internal project gate scope' using errcode='22023';
  end if;
  parent:=case when p_kind in ('actor','global') then 'global'
    when p_kind='organization' then 'tenant:'||p_org::text
    else 'project:'||p_org::text||':'||p_id::text end;
  insert into private.universal_project_gate_pending(transaction_id,parent_scope,kind,organization_id,identity_id)
    values(pg_current_xact_id(),parent,p_kind,p_org,p_id) on conflict do nothing;
  -- Our key exists before explicit enqueue, including SET CONSTRAINTS IMMEDIATE
  -- and any earlier canonical flush. No source trigger takes an epoch lock.
  perform private.mobile_project_feed_enqueue(parent,
    case when p_kind in ('organization','project') then p_org else null end,
    case when p_kind='project' then p_id else null end);
end
$$;
create function private.universal_project_gate_parent_updated()
returns trigger language plpgsql security definer set search_path='' as $$
declare parent text; entry record;
begin
  if tg_table_name='mobile_project_feed_scopes' then
    parent:=new.scope_key;
  else
    parent:='project:'||new.organization_id::text||':'||new.project_id::text;
  end if;
  -- The existing flusher already owns this one parent. Every extra has one
  -- fixed parent; this hook acquires no source, domain or other-parent lock.
  for entry in select kind,organization_id,identity_id from private.universal_project_gate_pending
    where transaction_id=pg_current_xact_id_if_assigned() and parent_scope=parent
    order by kind,organization_id,identity_id
  loop
    insert into private.universal_project_gate_epochs(kind,organization_id,identity_id)
      values(entry.kind,entry.organization_id,entry.identity_id)
      on conflict(kind,organization_id,identity_id) do update set marker=gen_random_uuid();
  end loop;
  delete from private.universal_project_gate_pending
    where transaction_id=pg_current_xact_id_if_assigned() and parent_scope=parent;
  return new;
end
$$;
create trigger universal_project_gate_scope_updated after update on private.mobile_project_feed_scopes
  for each row execute function private.universal_project_gate_parent_updated();
create trigger universal_project_gate_head_updated after update on private.mobile_project_feed_heads
  for each row execute function private.universal_project_gate_parent_updated();

create function private.universal_project_gate_source_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare before_row jsonb; after_row jsonb; r jsonb; kind text; org uuid; id uuid;
  keys text[]; zero constant uuid:='00000000-0000-0000-0000-000000000000';
begin
  if tg_op='TRUNCATE' then
    perform private.universal_project_gate_enqueue('global',zero,zero);
    return null;
  end if;
  if tg_op<>'INSERT' then before_row:=to_jsonb(old); end if;
  if tg_op<>'DELETE' then after_row:=to_jsonb(new); end if;
  if tg_op='UPDATE' then
    keys:=case tg_table_name
      when 'projects' then array['id','organization_id','status','branch_id']
      when 'site_state' then array['organization_id','project_id','stage']
      when 'site_team' then array['id','organization_id','project_id','user_id','role','active']
      when 'construction_project_roles' then array['id','organization_id','project_id','user_id','role','active']
      else null end;
    if (keys is null and before_row=after_row) or (keys is not null and not exists(
      select 1 from unnest(keys) k where before_row->k is distinct from after_row->k)) then return new; end if;
  end if;
  if tg_table_name='industries' then
    perform private.universal_project_gate_enqueue('global',zero,zero);
  else
    for r in select distinct value from unnest(array[before_row,after_row]) value where value is not null
    loop
      if tg_table_name in ('auth.users','users','profiles') then
        kind:='actor';org:=zero;id:=(r->>'id')::uuid;
      elsif tg_table_name in ('organizations','organization_industries') then
        kind:='organization';id:=(r->>case when tg_table_name='organizations' then 'id' else 'organization_id' end)::uuid;org:=id;
      else
        kind:='project';org:=(r->>'organization_id')::uuid;
        id:=(r->>case when tg_table_name='projects' then 'id' else 'project_id' end)::uuid;
      end if;
      perform private.universal_project_gate_enqueue(kind,org,id);
    end loop;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end
$$;
do $dependencies$
declare relation text;
begin
  foreach relation in array array['auth.users','public.profiles','public.organization_industries','public.industries',
    'public.projects','private.site_team','private.construction_project_roles','private.site_state'] loop
    execute format('create trigger universal_project_gate_source_changed after insert or update or delete on %s for each row execute function private.universal_project_gate_source_changed()',relation);
    execute format('create trigger universal_project_gate_source_truncated after truncate on %s for each statement execute function private.universal_project_gate_source_changed()',relation);
  end loop;
end
$dependencies$;
create trigger universal_project_gate_organization_created after insert on public.organizations
  for each row execute function private.universal_project_gate_source_changed();
create trigger universal_project_gate_organization_truncated after truncate on public.organizations
  for each statement execute function private.universal_project_gate_source_changed();
-- Dependency DDL is locked until commit, closing the backfill gap.
insert into private.universal_project_gate_epochs(kind,organization_id,identity_id)
  values('global','00000000-0000-0000-0000-000000000000','00000000-0000-0000-0000-000000000000');
insert into private.universal_project_gate_epochs(kind,organization_id,identity_id)
  select 'actor','00000000-0000-0000-0000-000000000000'::uuid,id from auth.users
  union select 'actor','00000000-0000-0000-0000-000000000000'::uuid,id from public.profiles;
insert into private.universal_project_gate_epochs(kind,organization_id,identity_id)
  select 'organization',id,id from public.organizations;
insert into private.universal_project_gate_epochs(kind,organization_id,identity_id)
  select 'project',organization_id,id from public.projects;

create function private.universal_project_gate_authority(p_org uuid,p_project uuid,p_purpose text,p_snapshot boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor uuid:=auth.uid(); observed timestamptz:=now(); expires timestamptz; transition_at timestamptz;
  config private.universal_staging_project_gate_scopes; project public.projects;
  head private.mobile_project_feed_heads; context jsonb; gate jsonb; scope jsonb; target jsonb;
  enrollment jsonb; epochs jsonb; read_caps jsonb; child_caps jsonb; read_authority jsonb;
  company_source uuid; company_version integer; company_global uuid;
  actor_marker uuid; org_marker uuid; global_marker uuid; project_marker uuid;
  epoch text; read_fingerprint text; child_fingerprint text;
  zero constant uuid:='00000000-0000-0000-0000-000000000000';
begin
  if p_purpose is null or p_purpose not in ('command','receipt-recovery') then
    raise exception 'Invalid project gate purpose' using errcode='22023';
  end if;
  perform private.project_site_gate_scope(p_org,p_project);
  select * into config from private.universal_staging_project_gate_scopes
    where organization_id=p_org and project_id=p_project and enabled
      and (p_purpose='receipt-recovery' or commands_enabled) and reviewed_until>observed;
  if not found then raise exception 'Project gate staging scope unavailable' using errcode='42501';end if;
  gate:=public.project_site_gate_context(p_org,p_project)->'access';
  if gate->>'complete' is distinct from 'true' or (p_purpose='command' and gate->>'submit' is distinct from 'true') then
    raise exception 'Project gate purpose unavailable' using errcode='42501';
  end if;
  select * into strict project from public.projects where organization_id=p_org and id=p_project;
  select * into head from private.mobile_project_feed_heads where organization_id=p_org and project_id=p_project and live;
  if not found then raise exception 'Project gate checkpoint incomplete' using errcode='55000';end if;
  -- Snapshot publication rejects every own pending data/authority dependency.
  -- Delivery may create ordinary gate/event data, but never use an unflushed
  -- authority change. Its final guard therefore checks our exact extra queue.
  if (p_snapshot and exists(select 1 from private.mobile_project_feed_pending
       where transaction_id=pg_current_xact_id_if_assigned()
         and scope_key in ('global','tenant:'||p_org::text,'project:'||p_org::text||':'||p_project::text)))
     or exists(select 1 from private.universal_project_gate_pending
       where transaction_id=pg_current_xact_id_if_assigned() and (
         kind='global' or (kind='actor' and identity_id=actor)
         or (kind='organization' and organization_id=p_org)
         or (kind='project' and organization_id=p_org and identity_id=p_project))) then
    raise exception 'Project gate authority is incomplete' using errcode='40001';
  end if;
  context:=public.organization_context(p_org);
  if context->>'userId' is distinct from actor::text or context->>'organizationId' is distinct from p_org::text
     or context->>'membershipStatus' is distinct from 'active' then
    raise exception 'Project gate context unavailable' using errcode='42501';
  end if;
  context:=context||jsonb_build_object(
    'roles',(select coalesce(jsonb_agg(value order by value::text),'[]'::jsonb) from jsonb_array_elements(context->'roles')),
    'grants',(select coalesce(jsonb_agg(value order by value::text),'[]'::jsonb) from jsonb_array_elements(context->'grants')),
    'entitlements',(select coalesce(jsonb_agg(value order by value::text),'[]'::jsonb) from jsonb_array_elements(context->'entitlements')),
    'industryKeys',(select coalesce(jsonb_agg(value order by value::text),'[]'::jsonb) from jsonb_array_elements(context->'industryKeys')));
  select source,version into company_source,company_version from private.company_settings_sources where organization_id=p_org and section='company';
  select marker into company_global from private.company_settings_global where id;
  select marker into actor_marker from private.universal_project_gate_epochs where kind='actor' and organization_id=zero and identity_id=actor;
  select marker into org_marker from private.universal_project_gate_epochs where kind='organization' and organization_id=p_org and identity_id=p_org;
  select marker into global_marker from private.universal_project_gate_epochs where kind='global' and organization_id=zero and identity_id=zero;
  select marker into project_marker from private.universal_project_gate_epochs where kind='project' and organization_id=p_org and identity_id=p_project;
  if company_source is null or company_version is null or company_global is null or actor_marker is null
    or org_marker is null or global_marker is null or project_marker is null then
    raise exception 'Project gate authority is incomplete' using errcode='55000';
  end if;
  select min(t) into transition_at from public.organization_entitlements e,
    lateral unnest(array[e.valid_from,e.valid_until]) t where e.organization_id=p_org and t>=observed;
  expires:=least(observed+make_interval(secs=>config.lease_seconds),config.reviewed_until,transition_at);
  if not isfinite(expires) or expires<=observed or expires<=clock_timestamp() then
    raise exception 'Project gate authority has expired' using errcode='42501';
  end if;
  scope:=jsonb_build_object('userId',actor,'organizationId',p_org);
  target:=jsonb_build_object('projectId',p_project,'branchId',project.branch_id,'projectIncarnation',head.source,
    'status',project.status,'siteStage',coalesce((select stage from private.site_state where organization_id=p_org and project_id=p_project),'not_started'));
  enrollment:=jsonb_build_object('generation',config.generation,'reviewedUntil',to_char(config.reviewed_until at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'leaseSeconds',config.lease_seconds);
  epoch:=encode(sha256(convert_to(jsonb_build_object('scope',scope,'companySource',company_source,'companyVersion',company_version,
    'companyGlobal',company_global,'actor',actor_marker,'organization',org_marker,'global',global_marker,'project',project_marker)::text,'UTF8')),'hex');
  epochs:=jsonb_build_object('authorization',epoch,'staging',config.generation);
  read_caps:=jsonb_build_array(jsonb_build_object('domain','project','projection','project-gate-header-v1',
    'scope',jsonb_build_object('kind','project','projectId',p_project,'branchId',project.branch_id),
    'actions',jsonb_build_array('record:read','projection:replace')));
  read_fingerprint:=encode(sha256(convert_to(jsonb_build_object('issuer','business-os/universal-project-gate-header-read-v1',
    'scope',scope,'context',context,'target',target,'epochs',epochs,'enrollment',enrollment,'capabilities',read_caps,'transition',transition_at)::text,'UTF8')),'hex');
  read_authority:=jsonb_build_object('issuer','business-os/universal-project-gate-header-read-v1','scope',scope,'context',context,
    'fingerprint',read_fingerprint,'target',target,'epochs',epochs,'enrollment',enrollment,'capabilities',read_caps,
    'observedAt',to_char(observed at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt',to_char(expires at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'nextEntitlementTransitionAt',case when transition_at is null then null else to_char(transition_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end);
  child_caps:=jsonb_build_array(jsonb_build_object('domain','project','operation','gate_add',
    'scope',jsonb_build_object('kind','project','projectId',p_project,'branchId',project.branch_id),
    'actions',case when p_purpose='command' then jsonb_build_array('draft:read','draft:write','command:create') else jsonb_build_array('receipt:read') end)
    ||case when p_purpose='command' then jsonb_build_object('fields',jsonb_build_array('kind','description','notes')) else '{}'::jsonb end);
  child_fingerprint:=encode(sha256(convert_to(jsonb_build_object('issuer','business-os/universal-project-gate-admission-v1',
    'scope',scope,'readFingerprint',read_fingerprint,'purpose',p_purpose,'target',target,'capabilities',child_caps,
    'access',jsonb_build_object('read',true,'submit',gate->'submit'))::text,'UTF8')),'hex');
  return jsonb_build_object('scope',scope,'purpose',p_purpose,'authority',jsonb_build_object(
    'issuer','business-os/universal-project-gate-admission-v1','scope',scope,'fingerprint',child_fingerprint,
    'readAuthority',read_authority,'target',target,'access',jsonb_build_object('read',true,'submit',gate->'submit'),
    'observedAt',read_authority->'observedAt','expiresAt',read_authority->'expiresAt','capabilities',child_caps));
end
$$;

-- Unlike direct projects RLS, canonical site access includes assigned watchmen
-- without company-wide project.view. This exact-target definer reads only the
-- same authorized header already available through canonical site readers.
create function public.universal_project_gate_admission(p_org uuid,p_project uuid,p_purpose text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare observation jsonb; body jsonb; head private.mobile_project_feed_heads; result jsonb;
begin
  observation:=private.universal_project_gate_authority(p_org,p_project,p_purpose,true);
  select jsonb_build_object('id',p.id,'organization_id',p.organization_id,'branch_id',p.branch_id,
    'name',p.name,'code',p.code,'status',p.status,'site_stage',coalesce(s.stage,'not_started')) into strict body
    from public.projects p left join private.site_state s on s.organization_id=p.organization_id and s.project_id=p.id
    where p.organization_id=p_org and p.id=p_project;
  if octet_length(body::text)>16384 then raise exception 'Project gate header exceeds its bound' using errcode='54000';end if;
  select * into strict head from private.mobile_project_feed_heads where organization_id=p_org and project_id=p_project and live;
  result:=observation||jsonb_build_object('version',1,'snapshot',jsonb_build_object(
    'kind','snapshot','domain','project','projection','project-gate-header-v1',
    'scope',jsonb_build_object('kind','project','projectId',p_project,'branchId',body->'branch_id'),
    'complete',true,'deletionsAuthoritative',true,'cursor',jsonb_build_object('generation',head.source,'revision',head.revision::text),
    'floorRevision',head.floor::text,'recordCount',1,'records',jsonb_build_array(body)));
  if octet_length(result::text)>262144 then raise exception 'Project gate admission exceeds its bound' using errcode='54000';end if;
  if (result#>>'{authority,expiresAt}')::timestamptz<=clock_timestamp() then raise exception 'Project gate authority has expired' using errcode='42501';end if;
  return result;
end
$$;

create function private.universal_project_gate_expected(observation jsonb,p_expected jsonb,p_origin uuid)
returns void language plpgsql immutable set search_path='' as $$
declare current_expected jsonb;
begin
  if p_expected is null or jsonb_typeof(p_expected)<>'object' or octet_length(p_expected::text)>2048 or p_origin is null then
    raise exception 'Invalid project gate correlation' using errcode='22023';
  end if;
  current_expected:=jsonb_build_object('purpose',observation->'purpose',
    'readFingerprint',observation#>'{authority,readAuthority,fingerprint}',
    'authorityFingerprint',observation#>'{authority,fingerprint}',
    'authorizationEpoch',observation#>'{authority,readAuthority,epochs,authorization}',
    'enrollmentGeneration',observation#>'{authority,readAuthority,epochs,staging}',
    'projectIncarnation',observation#>'{authority,target,projectIncarnation}');
  if p_expected is distinct from current_expected or p_origin::text is distinct from observation#>>'{authority,target,projectIncarnation}' then
    raise exception 'Project gate admission changed' using errcode='40001';
  end if;
end
$$;

-- A bounded transient selector, not a directory snapshot or workspace grant.
-- Canonical site_access includes assigned staff without direct projects RLS.
create function public.universal_project_gate_projects(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); observed timestamptz:=now(); context jsonb;
  choices jsonb; deadline timestamptz; result jsonb;
begin
  context:=public.organization_context(p_org);
  if actor is null or context->>'userId' is distinct from actor::text
    or context->>'organizationId' is distinct from p_org::text
    or context->>'membershipStatus' is distinct from 'active'
    or not coalesce(private.entitled(p_org,'projects'),false) then
    raise exception 'Project gate selection unavailable' using errcode='42501';
  end if;
  select coalesce(jsonb_agg(choice order by id),'[]'::jsonb),min(reviewed_until) into choices,deadline from (
    select p.id,c.reviewed_until,jsonb_build_object('id',p.id,'name',p.name,'code',p.code) as choice
      from private.universal_staging_project_gate_scopes c
      join public.projects p on p.organization_id=c.organization_id and p.id=c.project_id
      where c.organization_id=p_org and c.enabled and c.reviewed_until>observed
        and private.site_access(p_org,p.id)
      order by p.id limit 50
  ) selected;
  if deadline is not null and deadline<=clock_timestamp() then
    raise exception 'Project gate selection expired' using errcode='42501';
  end if;
  if exists(select 1 from jsonb_array_elements(choices) c where octet_length(c::text)>16384) then
    raise exception 'Project gate selection exceeds its bound' using errcode='54000';
  end if;
  result:=jsonb_build_object('version',1,'scope',jsonb_build_object('userId',actor,'organizationId',p_org),
    'projects',choices,'limit',50,'complete',false);
  if octet_length(result::text)>262144 then raise exception 'Project gate selection exceeds its bound' using errcode='54000';end if;
  return result;
end
$$;

create function public.universal_project_gate_commit_v2(p_org uuid,p_project uuid,p_kind text,p_description text,p_notes text,p_submission uuid,p_origin uuid,p_expected jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare observation jsonb; receipt jsonb;
begin
  -- Preserve canonical project -> receipt ordering. This serializes project
  -- recreation and canonical site/role mutation; it is not a lock on every
  -- organization/catalog/actor revocation. Recheck after waits and the writer.
  perform private.project_site_gate_scope(p_org,p_project);
  perform 1 from public.projects where organization_id=p_org and id=p_project for update;
  if not found then raise exception 'Project gate unavailable' using errcode='42501';end if;
  observation:=private.universal_project_gate_authority(p_org,p_project,'command',false);
  perform private.universal_project_gate_expected(observation,p_expected,p_origin);
  receipt:=public.project_site_gate_commit(p_org,p_project,p_kind,p_description,p_notes,p_submission);
  observation:=private.universal_project_gate_authority(p_org,p_project,'command',false);
  perform private.universal_project_gate_expected(observation,p_expected,p_origin);
  return receipt;
end
$$;
create function public.universal_project_gate_receipt_v2(p_org uuid,p_project uuid,p_kind text,p_description text,p_notes text,p_submission uuid,p_origin uuid,p_expected jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare observation jsonb; receipt jsonb;
begin
  observation:=private.universal_project_gate_authority(p_org,p_project,'receipt-recovery',false);
  perform private.universal_project_gate_expected(observation,p_expected,p_origin);
  receipt:=public.project_site_gate_receipt_read(p_org,p_project,p_kind,p_description,p_notes,p_submission);
  if (observation#>>'{authority,expiresAt}')::timestamptz<=clock_timestamp() then raise exception 'Project gate authority has expired' using errcode='42501';end if;
  return receipt;
end
$$;

revoke all on function private.universal_project_gate_enrollment_changed(),
  private.universal_project_gate_enqueue(text,uuid,uuid),private.universal_project_gate_parent_updated(),
  private.universal_project_gate_source_changed(),private.universal_project_gate_authority(uuid,uuid,text,boolean),
  private.universal_project_gate_expected(jsonb,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.universal_project_gate_admission(uuid,uuid,text),public.universal_project_gate_projects(uuid),
  public.universal_project_gate_commit_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb),
  public.universal_project_gate_receipt_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.universal_project_gate_admission(uuid,uuid,text),public.universal_project_gate_projects(uuid),
  public.universal_project_gate_commit_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb),
  public.universal_project_gate_receipt_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb) to authenticated;

-- The existing guarded reset checks a complete dependency inventory before
-- doing anything. The new enrollment is a project child and must be removed
-- by that same owner/confirmation/audit-controlled reset. Retained epochs are
-- deliberately not reset targets. No reset is executed by this migration.
do $reset_inventory$
declare entries text;
begin
  if 'private.universal_staging_project_gate_scopes'::regclass=any(private.test_reset_targets()) then return;end if;
  select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
    into entries from unnest(private.test_reset_targets()||'private.universal_staging_project_gate_scopes'::regclass)
      with ordinality as t(target,ord)
    join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
  execute format($definition$create or replace function private.test_reset_targets()
    returns regclass[] language sql stable set search_path=''
    as $function$ select array[%s]::regclass[] $function$$definition$,entries);
end
$reset_inventory$;
comment on function public.universal_project_gate_admission(uuid,uuid,text) is
  'Fresh staging exact-project header and separate read/command-or-recovery authority. Completeness is only this single header, not a project directory. No persisted or signed offline grant.';
comment on function public.universal_project_gate_projects(uuid) is
  'At most 50 current reviewed canonical-site choices for transient selection. Not a complete directory, snapshot, cursor or workspace authority; selection still requires exact-project admission.';
comment on function public.universal_project_gate_commit_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb) is
  'Current canonical gate writer constrained by reviewed staging enrollment and expected authorization/project incarnations. Correlation is not a credential or proof of cross-request issuance time.';
comment on function public.universal_project_gate_receipt_v2(uuid,uuid,text,text,text,uuid,uuid,jsonb) is
  'Read-only current-scope recovery for the same original project incarnation. Missing receipt remains unknown; never dispatches a writer.';
commit;
