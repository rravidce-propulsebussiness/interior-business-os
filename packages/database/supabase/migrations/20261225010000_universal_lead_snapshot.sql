begin;

-- No tenant is enrolled by this migration. A reviewed disposable tenant must
-- also be enabled at the HTTP staging boundary. Ordinary clients cannot read
-- or change this configuration, or invoke the new RPC outside an enrolled scope.
create table private.universal_staging_read_scopes (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  generation uuid not null default gen_random_uuid(),
  enabled boolean not null default false,
  reviewed_until timestamptz not null check (isfinite(reviewed_until)),
  lease_seconds integer not null check (lease_seconds between 1 and 86400)
);
alter table private.universal_staging_read_scopes enable row level security;
alter table private.universal_staging_read_scopes force row level security;
revoke all on private.universal_staging_read_scopes from public, anon, authenticated;
create policy deny_client on private.universal_staging_read_scopes
  as restrictive for all to public using (false) with check (false);

create function private.universal_staging_read_scope_changed()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.generation := gen_random_uuid();
  return new;
end
$$;
create trigger universal_staging_read_scope_changed
  before update on private.universal_staging_read_scopes
  for each row execute function private.universal_staging_read_scope_changed();
revoke all on function private.universal_staging_read_scope_changed()
  from public, anon, authenticated;

-- This returns fresh authority metadata, not a reusable bearer credential or
-- a persisted offline signature. The public projection below remains SECURITY
-- INVOKER so its lead rows use the caller's existing canonical RLS policies.
create function public.universal_lead_authority(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_observed timestamptz := now();
  v_config private.universal_staging_read_scopes;
  v_context jsonb;
  v_tenant uuid;
  v_global uuid;
  v_transition timestamptz;
  v_expires timestamptz;
  v_scope jsonb;
  v_capabilities jsonb;
  v_fingerprint text;
begin
  if v_actor is null or p_org is null
     or not coalesce(private.is_member(p_org), false)
     or not coalesce(private.has_permission(p_org, 'lead.view'), false)
     or not coalesce(private.entitled(p_org, 'crm'), false)
  then
    raise exception 'Universal lead workspace unavailable' using errcode = '42501';
  end if;
  select * into v_config from private.universal_staging_read_scopes
   where organization_id = p_org and enabled and reviewed_until > v_observed;
  if not found then
    raise exception 'Universal lead workspace unavailable' using errcode = '42501';
  end if;

  -- An authenticated caller must never checkpoint its own uncommitted rows
  -- before the existing deferred collectors have assigned committed revisions.
  if exists (
    select 1 from private.mobile_domain_feed_pending
     where transaction_id = pg_current_xact_id_if_assigned()
       and organization_id = p_org and domain = 'lead'
  ) or exists (
    select 1 from private.mobile_project_feed_pending
     where transaction_id = pg_current_xact_id_if_assigned()
       and scope_key in ('global', 'tenant:' || p_org::text)
  ) then
    raise exception 'Universal lead snapshot is incomplete' using errcode = '40001';
  end if;

  v_context := public.organization_context(p_org);
  if v_context->>'userId' is distinct from v_actor::text
     or v_context->>'organizationId' is distinct from p_org::text
     or v_context->>'membershipStatus' is distinct from 'active'
  then
    raise exception 'Universal lead workspace unavailable' using errcode = '42501';
  end if;
  -- Canonicalize arrays without removing branch scope or changing permissions.
  v_context := v_context || jsonb_build_object(
    'roles', (select coalesce(jsonb_agg(value order by value::text), '[]'::jsonb)
                from jsonb_array_elements(v_context->'roles')),
    'grants', (select coalesce(jsonb_agg(value order by value::text), '[]'::jsonb)
                 from jsonb_array_elements(v_context->'grants')),
    'entitlements', (select coalesce(jsonb_agg(value order by value::text), '[]'::jsonb)
                       from jsonb_array_elements(v_context->'entitlements')),
    'industryKeys', (select coalesce(jsonb_agg(value order by value::text), '[]'::jsonb)
                       from jsonb_array_elements(v_context->'industryKeys'))
  );
  select marker into v_tenant from private.mobile_project_feed_scopes
   where scope_key = 'tenant:' || p_org::text and organization_id = p_org;
  select marker into v_global from private.mobile_project_feed_scopes
   where scope_key = 'global' and organization_id is null;
  if v_tenant is null or v_global is null then
    raise exception 'Universal lead authority is incomplete' using errcode = '55000';
  end if;

  -- Use the existing entitlement transition rule, conservatively including
  -- every module in this tenant. No client clock or client TTL grants access.
  select min(t) into v_transition
    from public.organization_entitlements e,
         lateral unnest(array[e.valid_from, e.valid_until]) t
   where e.organization_id = p_org and t >= v_observed;
  v_expires := least(v_observed + make_interval(secs => v_config.lease_seconds),
                    v_config.reviewed_until, v_transition);
  if v_expires <= v_observed or not isfinite(v_expires) then
    raise exception 'Universal lead authority has expired' using errcode = '42501';
  end if;
  v_scope := jsonb_build_object('userId', v_actor, 'organizationId', p_org);
  v_capabilities := jsonb_build_array(jsonb_build_object(
    'domain', 'lead', 'projection', 'lead-root-v1',
    'scope', jsonb_build_object('kind', 'organization'), 'read', true));
  v_fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'issuer', 'business-os/universal-lead-read-v1', 'scope', v_scope,
    'context', v_context, 'capabilities', v_capabilities,
    'tenant', v_tenant, 'global', v_global, 'staging', v_config.generation,
    'reviewedUntil', v_config.reviewed_until,
    'leaseSeconds', v_config.lease_seconds, 'transition', v_transition
  )::text, 'UTF8')), 'hex');
  return jsonb_build_object(
    'issuer', 'business-os/universal-lead-read-v1', 'scope', v_scope,
    'context', v_context, 'capabilities', v_capabilities,
    'fingerprint', v_fingerprint,
    'epochs', jsonb_build_object('tenant', v_tenant, 'global', v_global,
                                'staging', v_config.generation),
    'observedAt', to_char(v_observed at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'expiresAt', to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'nextEntitlementTransitionAt', case when v_transition is null then null else
      to_char(v_transition at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
  );
end
$$;

-- All SELECTs inside this STABLE invoker function use the calling statement's
-- MVCC snapshot: authority, committed domain head, count/byte proof and bodies
-- cannot come from independent HTTP pages or different committed instants.
create function public.universal_lead_snapshot(p_org uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_authority jsonb;
  v_head jsonb;
  v_count bigint;
  v_bytes bigint;
  v_largest bigint;
  v_records jsonb;
  v_result jsonb;
begin
  v_authority := public.universal_lead_authority(p_org);
  v_head := public.mobile_domain_feed_since(p_org, 'lead', 0, null, 1);
  if v_head->>'complete' is distinct from 'true'
     or v_head->>'domain' is distinct from 'lead'
     or v_head->>'generation' is null
     or (v_head->>'floorRevision')::bigint > (v_head->>'headRevision')::bigint
  then
    raise exception 'Universal lead cursor is incomplete' using errcode = '55000';
  end if;

  -- One extra row detects overflow. Never silently truncate a complete set.
  -- Count and byte bounds are established before aggregating the JSON array.
  with bounded as (
    select id, organization_id, version, updated_at, lead_number, name, phone,
           email, location, lifecycle, stage_id, source_id, assigned_to,
           branch_id, priority, next_follow_up_at, notes
      from public.leads where organization_id = p_org order by id limit 5001
  )
  select count(*), coalesce(sum(octet_length(to_jsonb(bounded)::text)), 0),
         coalesce(max(octet_length(to_jsonb(bounded)::text)), 0)
    into v_count, v_bytes, v_largest from bounded;
  if v_count > 5000 or v_largest > 65536 or v_bytes > 2097152 then
    raise exception 'Universal lead snapshot exceeds its bound' using errcode = '54000';
  end if;
  select coalesce(jsonb_agg(to_jsonb(rows) order by id), '[]'::jsonb)
    into v_records from (
      select id, organization_id, version, updated_at, lead_number, name, phone,
             email, location, lifecycle, stage_id, source_id, assigned_to,
             branch_id, priority, next_follow_up_at, notes
        from public.leads where organization_id = p_org order by id limit 5001
    ) rows;
  if jsonb_array_length(v_records) <> v_count then
    raise exception 'Universal lead snapshot is incomplete' using errcode = '40001';
  end if;
  v_result := jsonb_build_object(
    'version', 1, 'scope', v_authority->'scope', 'authority', v_authority,
    'snapshot', jsonb_build_object(
      'kind', 'snapshot', 'domain', 'lead', 'projection', 'lead-root-v1',
      'complete', true, 'deletionsAuthoritative', true,
      'cursor', jsonb_build_object('generation', v_head->'generation',
                                  'revision', v_head->'headRevision'),
      'floorRevision', v_head->'floorRevision',
      'recordCount', v_count, 'records', v_records
    )
  );
  if octet_length(v_result::text) > 2097152 then
    raise exception 'Universal lead snapshot exceeds its bound' using errcode = '54000';
  end if;
  return v_result;
end
$$;

revoke all on function public.universal_lead_authority(uuid),
  public.universal_lead_snapshot(uuid) from public, anon;
grant execute on function public.universal_lead_authority(uuid),
  public.universal_lead_snapshot(uuid) to authenticated;
comment on function public.universal_lead_authority(uuid) is
  'Staging-only fresh lead read authority with scoped canonical grants and database expiry; not a persisted offline signature or command grant.';
comment on function public.universal_lead_snapshot(uuid) is
  'Staging-only complete bounded lead-root-v1 RLS projection and decimal feed cursor from one statement snapshot. No delta or business writes.';

commit;
