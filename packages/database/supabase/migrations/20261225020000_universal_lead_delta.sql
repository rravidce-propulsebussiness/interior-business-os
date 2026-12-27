-- Versioned staging reads. Ordinary lead data changes do not rotate read-v2
-- authority. V1 and every existing writer/receipt/guard retain their semantics.
begin;

create table private.universal_lead_read_v2_extra_epochs (
  kind text not null check (kind in ('actor', 'organization', 'global')),
  identity_id uuid not null,
  marker uuid not null default gen_random_uuid(),
  primary key (kind, identity_id),
  check (kind <> 'global' or identity_id = '00000000-0000-0000-0000-000000000000')
);
-- No source FK: deleting/recreating an actor or organization cannot erase its
-- previous incarnation. These rows are authority metadata, not business data.
create table private.universal_lead_read_v2_pending (
  transaction_id xid8 not null,
  parent_scope text not null,
  kind text not null check (kind in ('actor', 'organization', 'global')),
  identity_id uuid not null,
  primary key (transaction_id, parent_scope, kind, identity_id),
  check (parent_scope = case when kind = 'organization'
    then 'tenant:' || identity_id::text else 'global' end),
  check (kind <> 'global' or identity_id = '00000000-0000-0000-0000-000000000000')
);
do $security$
declare tab text;
begin
  foreach tab in array array['universal_lead_read_v2_extra_epochs', 'universal_lead_read_v2_pending'] loop
    execute format('alter table private.%I enable row level security', tab);
    execute format('alter table private.%I force row level security', tab);
    execute format('revoke all on private.%I from public, anon, authenticated', tab);
    execute format('create policy universal_lead_v2_private on private.%I as restrictive for all to public using(false) with check(false)', tab);
  end loop;
end
$security$;

create function private.universal_lead_read_v2_enqueue(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_parent text;
begin
  if p_kind not in ('actor', 'organization', 'global') or p_kind is null or p_id is null
     or (p_kind = 'global' and p_id <> '00000000-0000-0000-0000-000000000000') then
    raise exception 'Invalid internal lead authority scope' using errcode = '22023';
  end if;
  v_parent := case when p_kind = 'organization' then 'tenant:' || p_id::text else 'global' end;
  insert into private.universal_lead_read_v2_pending(transaction_id, parent_scope, kind, identity_id)
    values(pg_current_xact_id(), v_parent, p_kind, p_id) on conflict do nothing;
  -- Insert our pending key FIRST. Explicit enqueue then works whether the
  -- canonical constraint trigger is deferred, already ran, or is immediate.
  perform private.mobile_project_feed_enqueue(v_parent,
    case when p_kind = 'organization' then p_id else null end);
end
$$;

create function private.universal_lead_read_v2_parent_updated()
returns trigger language plpgsql security definer set search_path = '' as $$
declare entry record;
begin
  -- The canonical flusher owns NEW.scope_key's row lock before this hook.
  -- Each extra has exactly one parent; acquire no source/domain/other-parent
  -- lock here. A separate deferred flusher would not establish this ordering.
  for entry in select kind, identity_id from private.universal_lead_read_v2_pending
    where transaction_id = pg_current_xact_id_if_assigned() and parent_scope = new.scope_key
    order by kind, identity_id
  loop
    insert into private.universal_lead_read_v2_extra_epochs(kind, identity_id)
      values(entry.kind, entry.identity_id)
      on conflict(kind, identity_id) do update set marker = gen_random_uuid();
  end loop;
  delete from private.universal_lead_read_v2_pending
    where transaction_id = pg_current_xact_id_if_assigned() and parent_scope = new.scope_key;
  return new;
end
$$;
create trigger universal_lead_read_v2_parent_updated
  after update on private.mobile_project_feed_scopes
  for each row execute function private.universal_lead_read_v2_parent_updated();

create function private.universal_lead_read_v2_source_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare before_row jsonb; after_row jsonb; source_key text; entry uuid; kind text;
begin
  if tg_op = 'TRUNCATE' then
    perform private.universal_lead_read_v2_enqueue('global', '00000000-0000-0000-0000-000000000000');
    return null;
  end if;
  if tg_op <> 'INSERT' then before_row := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then after_row := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and before_row is not distinct from after_row then return new; end if;
  if tg_table_name = 'industries' then
    perform private.universal_lead_read_v2_enqueue('global', '00000000-0000-0000-0000-000000000000');
  else
    kind := case when tg_table_name in ('organization_industries', 'organizations')
      then 'organization' else 'actor' end;
    source_key := case when tg_table_name = 'organization_industries' then 'organization_id' else 'id' end;
    for entry in select distinct value from unnest(array[(before_row->>source_key)::uuid, (after_row->>source_key)::uuid]) value
      where value is not null order by value
    loop
      perform private.universal_lead_read_v2_enqueue(kind, entry);
    end loop;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
do $dependencies$
declare relation text;
begin
  foreach relation in array array['auth.users', 'public.profiles', 'public.organization_industries', 'public.industries'] loop
    execute format('create trigger universal_lead_read_v2_source_changed after insert or update or delete on %s for each row execute function private.universal_lead_read_v2_source_changed()', relation);
    execute format('create trigger universal_lead_read_v2_source_truncated after truncate on %s for each statement execute function private.universal_lead_read_v2_source_changed()', relation);
  end loop;
end
$dependencies$;
-- Empty/new organizations need a real marker before their first industry row.
create trigger universal_lead_read_v2_organization_created after insert on public.organizations
  for each row execute function private.universal_lead_read_v2_source_changed();
create trigger universal_lead_read_v2_organization_truncated after truncate on public.organizations
  for each statement execute function private.universal_lead_read_v2_source_changed();

-- Trigger DDL holds the dependency locks until commit, closing backfill gaps.
insert into private.universal_lead_read_v2_extra_epochs(kind, identity_id)
  values('global', '00000000-0000-0000-0000-000000000000');
insert into private.universal_lead_read_v2_extra_epochs(kind, identity_id)
  select 'actor', id from auth.users union select 'actor', id from public.profiles;
insert into private.universal_lead_read_v2_extra_epochs(kind, identity_id)
  select 'organization', id from public.organizations;

create function public.universal_lead_read_v2_authority(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  base jsonb; company_source uuid; company_version integer; company_global uuid;
  actor_extra uuid; organization_extra uuid; global_extra uuid; epoch text; epochs jsonb; fingerprint text;
begin
  -- Reuse canonical membership, org-wide lead.view, CRM, private reviewed
  -- staging enrollment, scoped context and the original database deadline.
  base := public.universal_lead_authority(p_org);
  if exists(select 1 from private.universal_lead_read_v2_pending
    where transaction_id = pg_current_xact_id_if_assigned()
      and parent_scope in ('global', 'tenant:' || p_org::text)) then
    raise exception 'Universal lead authority is incomplete' using errcode = '40001';
  end if;
  select source, version into company_source, company_version from private.company_settings_sources
    where organization_id = p_org and section = 'company';
  select marker into company_global from private.company_settings_global where id;
  select marker into actor_extra from private.universal_lead_read_v2_extra_epochs
    where kind = 'actor' and identity_id = auth.uid();
  select marker into organization_extra from private.universal_lead_read_v2_extra_epochs
    where kind = 'organization' and identity_id = p_org;
  select marker into global_extra from private.universal_lead_read_v2_extra_epochs
    where kind = 'global' and identity_id = '00000000-0000-0000-0000-000000000000';
  if company_source is null or company_version is null or company_global is null
     or actor_extra is null or organization_extra is null or global_extra is null then
    raise exception 'Universal lead authority is incomplete' using errcode = '55000';
  end if;
  epoch := encode(sha256(convert_to(jsonb_build_object(
    'scope', base->'scope', 'companySource', company_source, 'companyVersion', company_version,
    'companyGlobal', company_global, 'actor', actor_extra, 'organization', organization_extra,
    'global', global_extra)::text, 'UTF8')), 'hex');
  epochs := jsonb_build_object('authorization', epoch, 'staging', base#>'{epochs,staging}');
  fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'issuer', 'business-os/universal-lead-read-v2', 'scope', base->'scope',
    'context', base->'context', 'capabilities', base->'capabilities', 'epochs', epochs,
    'transition', base->'nextEntitlementTransitionAt')::text, 'UTF8')), 'hex');
  return base || jsonb_build_object('issuer', 'business-os/universal-lead-read-v2',
    'epochs', epochs, 'fingerprint', fingerprint);
end
$$;

create function public.universal_lead_read_v2_snapshot(p_org uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  -- Nested STABLE readers share the outer statement's MVCC observation.
  result := public.universal_lead_snapshot(p_org) || jsonb_build_object(
    'version', 2, 'authority', public.universal_lead_read_v2_authority(p_org));
  if octet_length(result::text) > 2097152 then
    raise exception 'Universal lead snapshot exceeds its bound' using errcode = '54000';
  end if;
  return result;
end
$$;

create function public.universal_lead_read_v2_delta(p_org uuid, p_expected jsonb, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  authority jsonb; page jsonb; result jsonb; data jsonb; reason text;
  expected_generation uuid; after_revision bigint; head_revision bigint; floor_revision bigint;
  last_revision bigint; item jsonb; revision bigint; seen uuid[] := array[]::uuid[]; record_id uuid;
  change_count integer; row_count bigint; total_bytes bigint; largest_row bigint; inconsistent boolean;
  records jsonb; observed_cursor jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 or p_expected is null
     or jsonb_typeof(p_expected) is distinct from 'object' or octet_length(p_expected::text) > 2048 then
    raise exception 'Invalid universal lead cursor' using errcode = '22023';
  end if;
  if p_expected - array['cursor', 'authorityFingerprint', 'epochs'] <> '{}'
     or jsonb_typeof(p_expected->'cursor') is distinct from 'object'
     or jsonb_typeof(p_expected->'epochs') is distinct from 'object'
     or jsonb_typeof(p_expected->'authorityFingerprint') is distinct from 'string' then
    raise exception 'Invalid universal lead cursor' using errcode = '22023';
  end if;
  if (p_expected->'cursor') - array['generation', 'revision'] <> '{}'
     or (p_expected->'epochs') - array['authorization', 'staging'] <> '{}'
     or jsonb_typeof(p_expected#>'{cursor,generation}') is distinct from 'string'
     or jsonb_typeof(p_expected#>'{cursor,revision}') is distinct from 'string'
     or jsonb_typeof(p_expected#>'{epochs,authorization}') is distinct from 'string'
     or jsonb_typeof(p_expected#>'{epochs,staging}') is distinct from 'string'
     or (p_expected->>'authorityFingerprint') !~ '^[a-f0-9]{64}$'
     or (p_expected#>>'{epochs,authorization}') !~ '^[a-f0-9]{64}$'
     or (p_expected#>>'{cursor,revision}') !~ '^(0|[1-9][0-9]{0,18})$' then
    raise exception 'Invalid universal lead cursor' using errcode = '22023';
  end if;
  if (p_expected#>>'{cursor,revision}')::numeric > 9223372036854775807
     or (p_expected#>>'{cursor,generation}')::uuid::text is distinct from p_expected#>>'{cursor,generation}'
     or (p_expected#>>'{epochs,staging}')::uuid::text is distinct from p_expected#>>'{epochs,staging}' then
    raise exception 'Invalid universal lead cursor' using errcode = '22023';
  end if;
  expected_generation := (p_expected#>>'{cursor,generation}')::uuid;
  after_revision := (p_expected#>>'{cursor,revision}')::bigint;
  authority := public.universal_lead_read_v2_authority(p_org);
  page := public.mobile_domain_feed_since(p_org, 'lead', after_revision, expected_generation, p_limit);
  head_revision := (page->>'headRevision')::bigint;
  floor_revision := (page->>'floorRevision')::bigint;
  if page->>'domain' is distinct from 'lead' or head_revision is null or floor_revision is null
     or floor_revision < 0 or floor_revision > head_revision then
    raise exception 'Universal lead feed is incomplete' using errcode = '55000';
  end if;
  observed_cursor := case when page->>'generation' is null then null else
    jsonb_build_object('generation', page->'generation', 'revision', page->'headRevision') end;
  if authority->>'fingerprint' is distinct from p_expected->>'authorityFingerprint'
     or authority->'epochs' is distinct from p_expected->'epochs' then reason := 'authority-changed';
  elsif observed_cursor is null then reason := 'feed-unavailable';
  elsif (page->>'generation')::uuid <> expected_generation then reason := 'generation-changed';
  elsif after_revision < floor_revision then reason := 'retention-floor';
  elsif after_revision > head_revision then reason := 'cursor-ahead';
  elsif page->>'complete' is distinct from 'true' then
    raise exception 'Universal lead feed is incomplete' using errcode = '55000';
  end if;
  if reason is null then
    if jsonb_typeof(page->'changes') is distinct from 'array' or jsonb_typeof(page->'hasMore') is distinct from 'boolean' then
      raise exception 'Universal lead feed is incomplete' using errcode = '55000';
    end if;
    change_count := jsonb_array_length(page->'changes');
    if change_count > p_limit or ((page->>'hasMore')::boolean and change_count <> p_limit) then
      raise exception 'Universal lead feed is incomplete' using errcode = '55000';
    end if;
    last_revision := after_revision;
    for item in select value from jsonb_array_elements(page->'changes') loop
      record_id := (item->>'recordId')::uuid;
      revision := (item->>'revision')::bigint;
      if record_id is null or record_id = any(seen) or revision is null
         or revision <= last_revision or revision > head_revision
         or item->>'action' not in ('upsert', 'delete') or item->>'action' is null then
        raise exception 'Universal lead feed is incomplete' using errcode = '55000';
      end if;
      seen := array_append(seen, record_id); last_revision := revision;
    end loop;
    if ((page->>'hasMore')::boolean and last_revision >= head_revision)
       or (not (page->>'hasMore')::boolean and last_revision <> head_revision) then
      raise exception 'Universal lead feed is incomplete' using errcode = '55000';
    end if;
    -- Same statement snapshot for canonical metadata, RLS bodies, counts and
    -- byte proof. An absent upsert is not an invented deletion tombstone.
    with changes as (
      select * from jsonb_to_recordset(page->'changes') as c("recordId" uuid, revision text, action text)
    ), bodies as (
      select c.action, r.id, case when r.id is not null then to_jsonb(r) end body
        from changes c left join (
          select id, organization_id, version, updated_at, lead_number, name, phone,
                 email, location, lifecycle, stage_id, source_id, assigned_to,
                 branch_id, priority, next_follow_up_at, notes
            from public.leads where organization_id = p_org
        ) r on r.id = c."recordId"
    ) select count(*) filter(where action = 'upsert' and id is not null),
      coalesce(sum(octet_length(body::text)) filter(where action = 'upsert'), 0),
      coalesce(max(octet_length(body::text)) filter(where action = 'upsert'), 0),
      coalesce(bool_or((action = 'upsert' and id is null) or (action = 'delete' and id is not null)), false)
      into row_count, total_bytes, largest_row, inconsistent from bodies;
    if inconsistent then reason := 'projection-inconsistent';
    elsif row_count > p_limit or largest_row > 65536 or total_bytes > 2097152 then
      raise exception 'Universal lead delta exceeds its bound' using errcode = '54000';
    else
      select coalesce(jsonb_agg(to_jsonb(r) order by c.revision::bigint), '[]'::jsonb) into records
        from jsonb_to_recordset(page->'changes') as c("recordId" uuid, revision text, action text)
        join (
          select id, organization_id, version, updated_at, lead_number, name, phone,
                 email, location, lifecycle, stage_id, source_id, assigned_to,
                 branch_id, priority, next_follow_up_at, notes
            from public.leads where organization_id = p_org
        ) r on r.id = c."recordId" where c.action = 'upsert';
      if jsonb_array_length(records) <> row_count then
        raise exception 'Universal lead delta is incomplete' using errcode = '40001';
      end if;
      data := jsonb_build_object('kind', 'delta', 'domain', 'lead', 'projection', 'lead-root-v1',
        'complete', true, 'deletionsAuthoritative', true,
        'cursor', jsonb_build_object('generation', page->'generation', 'revision', last_revision::text),
        'headRevision', page->'headRevision', 'floorRevision', page->'floorRevision',
        'hasMore', page->'hasMore', 'changeCount', change_count, 'changes', page->'changes',
        'recordCount', row_count, 'records', records);
    end if;
  end if;
  if reason is not null then
    data := jsonb_build_object('kind', 'reset-required', 'domain', 'lead', 'projection', 'lead-root-v1',
      'complete', false, 'deletionsAuthoritative', false, 'reason', reason,
      'observedCursor', observed_cursor,
      'floorRevision', case when observed_cursor is null then null else page->'floorRevision' end);
  end if;
  result := jsonb_build_object('version', 2, 'scope', authority->'scope', 'authority', authority,
    'expected', p_expected, 'limit', p_limit, 'delta', data);
  if octet_length(result::text) > 2097152 then
    raise exception 'Universal lead delta exceeds its bound' using errcode = '54000';
  end if;
  return result;
end
$$;

revoke all on function private.universal_lead_read_v2_enqueue(text,uuid),
  private.universal_lead_read_v2_parent_updated(), private.universal_lead_read_v2_source_changed()
  from public, anon, authenticated;
revoke all on function public.universal_lead_read_v2_authority(uuid), public.universal_lead_read_v2_snapshot(uuid),
  public.universal_lead_read_v2_delta(uuid,jsonb,integer) from public, anon;
grant execute on function public.universal_lead_read_v2_authority(uuid), public.universal_lead_read_v2_snapshot(uuid),
  public.universal_lead_read_v2_delta(uuid,jsonb,integer) to authenticated;
comment on function public.universal_lead_read_v2_delta(uuid,jsonb,integer) is
  'Staging-only bounded latest-root lead feed. Exact read-v2 authority/cursor expected; explicit reset without rows; no writer, admission or replay permission.';
commit;
