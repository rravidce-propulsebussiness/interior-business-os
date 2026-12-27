begin;

-- No organization is enrolled by this migration. A staging HTTP allowlist is
-- also required. Read-only workspace enrollment never enables this writer.
create table private.universal_staging_lead_edit_scopes (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  reviewed_until timestamptz not null check (isfinite(reviewed_until))
);
alter table private.universal_staging_lead_edit_scopes enable row level security;
alter table private.universal_staging_lead_edit_scopes force row level security;
revoke all on private.universal_staging_lead_edit_scopes from public, anon, authenticated;
create policy deny_client on private.universal_staging_lead_edit_scopes
  as restrictive for all to public using (false) with check (false);

create table private.universal_lead_edit_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  lead_id uuid not null,
  base_version integer not null check (base_version between 1 and 2147483646),
  original_body text not null check (octet_length(original_body) between 1 and 32768),
  receipt jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id, actor_id, submission_id),
  -- A lead's lifetime must not erase its accepted submission identity. A
  -- deleted/recreated UUID cannot make an old command execute a second time.
  foreign key (organization_id) references public.organizations(id) on delete cascade,
  check ((receipt is null and completed_at is null) or (
    receipt is not null and completed_at is not null and receipt = jsonb_build_object(
      'version', 1, 'outcome', 'confirmed',
      'original', jsonb_build_object(
        'scope', jsonb_build_object('userId', actor_id, 'organizationId', organization_id),
        'id', submission_id, 'operation', 'lead_edit', 'body', original_body),
      'receipt', jsonb_build_object('operation', 'lead_edit', 'submissionId', submission_id,
        'leadId', lead_id, 'baseVersion', base_version, 'committedVersion', base_version + 1)
    )
  ))
);
alter table private.universal_lead_edit_receipts enable row level security;
alter table private.universal_lead_edit_receipts force row level security;
revoke all on private.universal_lead_edit_receipts from public, anon, authenticated;
create policy deny_client on private.universal_lead_edit_receipts
  as restrictive for all to public using (false) with check (false);

create function private.universal_lead_edit_receipt_complete_only()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if not exists(select 1 from public.organizations where id = old.organization_id)
       or (coalesce(current_setting('business_os.test_reset_org', true), '') = old.organization_id::text
         and private.owner_test_reset_allowed(old.organization_id))
    then return old; end if;
    raise exception 'An accepted lead edit identity is retained' using errcode = '23514';
  end if;
  if old.receipt is not null or new.receipt is null
     or new.organization_id is distinct from old.organization_id
     or new.actor_id is distinct from old.actor_id
     or new.submission_id is distinct from old.submission_id
     or new.lead_id is distinct from old.lead_id
     or new.base_version is distinct from old.base_version
     or convert_to(new.original_body, 'UTF8') is distinct from convert_to(old.original_body, 'UTF8')
     or new.created_at is distinct from old.created_at
  then
    raise exception 'An accepted lead edit receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger complete_once before update or delete on private.universal_lead_edit_receipts
  for each row execute function private.universal_lead_edit_receipt_complete_only();

-- Parse without rewriting the retained JSON text. Duplicate keys are rejected
-- at both object levels; receipt identity includes JSON ordering/whitespace as
-- well as the exact four raw strings. Only crm_save performs the business edit.
create function private.universal_lead_edit_request(p_original text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_json json; v_body jsonb; v_fields jsonb; v_version numeric;
begin
  if p_original is null or octet_length(p_original) not between 1 and 32768 then
    raise exception 'Invalid lead edit original' using errcode = '22023';
  end if;
  begin
    v_json := p_original::json;
    v_body := v_json::jsonb;
  exception when invalid_text_representation or untranslatable_character then
    raise exception 'Invalid lead edit original' using errcode = '22023';
  end;
  if jsonb_typeof(v_body) is distinct from 'object' then
    raise exception 'Invalid lead edit original' using errcode = '22023';
  end if;
  if (select count(*) from json_each(v_json)) <> 3
     or not v_body ?& array['leadId', 'baseVersion', 'fields']
     or (select count(*) from jsonb_object_keys(v_body)) <> 3
     or jsonb_typeof(v_body->'leadId') is distinct from 'string'
     or v_body->>'leadId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or jsonb_typeof(v_body->'baseVersion') is distinct from 'number'
     or jsonb_typeof(v_body->'fields') is distinct from 'object'
  then
    raise exception 'Invalid lead edit original' using errcode = '22023';
  end if;
  v_version := (v_body->>'baseVersion')::numeric;
  v_fields := v_body->'fields';
  if v_version <> trunc(v_version) or v_version not between 1 and 2147483646
     or (select count(*) from json_each(v_json->'fields')) <> 4
     or not v_fields ?& array['name', 'phone', 'location', 'notes']
     or (select count(*) from jsonb_object_keys(v_fields)) <> 4
     or exists(select 1 from jsonb_each(v_fields) where jsonb_typeof(value) <> 'string')
     or length(v_fields->>'name') not between 1 and 120
     or length(btrim(v_fields->>'name')) < 1
     or length(v_fields->>'phone') not between 3 and 32
     or length(v_fields->>'location') > 200
     or length(v_fields->>'notes') > 2000
  then
    raise exception 'Invalid lead edit original' using errcode = '22023';
  end if;
  return v_body;
end
$$;

-- Canonical crm_save requires organization-wide lead.manage and lead.view.
-- Preserve that restriction; do not flatten a branch grant into an org grant.
-- The exact row's current branch must also be active and authorized. This
-- helper grants nothing to a persisted client and exposes no public context RPC.
create function private.universal_lead_edit_scope(p_org uuid, p_lead uuid, p_submit boolean)
returns public.leads language plpgsql stable security definer set search_path = '' as $$
declare v_lead public.leads; v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or p_org is null or p_lead is null or p_submit is null
     or current_setting('transaction_isolation') <> 'read committed'
     or not exists(select 1 from private.universal_staging_lead_edit_scopes
       where organization_id = p_org and enabled and reviewed_until > v_now)
  then
    raise exception 'Staging lead edit unavailable' using errcode = '42501';
  end if;
  perform private.crm_require(p_org, case when p_submit then 'lead.manage' else 'lead.view' end);
  -- The existing entitlement helper uses transaction time. Conservatively
  -- refuse a transaction that crossed a scheduled entitlement transition.
  if exists(select 1 from public.organization_entitlements e,
       lateral unnest(array[e.valid_from, e.valid_until]) t
       where e.organization_id = p_org and t >= transaction_timestamp() and t <= v_now)
  then
    raise exception 'Staging lead edit authority changed' using errcode = '42501';
  end if;
  select * into v_lead from public.leads where organization_id = p_org and id = p_lead;
  if v_lead.id is null
     or not coalesce(private.has_permission(p_org, 'lead.view', v_lead.branch_id), false)
     or (p_submit and (v_lead.lifecycle = 'archived'
       or not coalesce(private.has_permission(p_org, 'lead.manage', v_lead.branch_id), false)))
  then
    raise exception 'Staging lead edit unavailable' using errcode = '42501';
  end if;
  return v_lead;
end
$$;

create function public.universal_lead_edit_commit(p_org uuid, p_submission uuid, p_original text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_body jsonb := private.universal_lead_edit_request(p_original);
  v_lead uuid := (v_body->>'leadId')::uuid;
  v_version integer := (v_body->>'baseVersion')::numeric::integer;
  v_row public.leads;
  v_stored private.universal_lead_edit_receipts;
  v_result uuid;
  v_receipt jsonb;
begin
  if p_submission is null then
    raise exception 'Invalid lead edit submission' using errcode = '22023';
  end if;
  perform private.universal_lead_edit_scope(p_org, v_lead, true);
  -- Match the canonical writer's organization-first lock order. Recheck live
  -- authority after waiting; do not use a pre-lock row or a state-equality ack.
  perform 1 from public.organizations where id = p_org for update;
  perform 1 from public.leads where organization_id = p_org and id = v_lead for update;
  v_row := private.universal_lead_edit_scope(p_org, v_lead, true);
  insert into private.universal_lead_edit_receipts
    (organization_id, actor_id, submission_id, lead_id, base_version, original_body)
    values(p_org, v_actor, p_submission, v_lead, v_version, p_original)
    on conflict(organization_id, actor_id, submission_id) do nothing;
  select * into strict v_stored from private.universal_lead_edit_receipts
    where organization_id = p_org and actor_id = v_actor and submission_id = p_submission for update;
  if v_stored.lead_id is distinct from v_lead
     or v_stored.base_version is distinct from v_version
     or convert_to(v_stored.original_body, 'UTF8') is distinct from convert_to(p_original, 'UTF8')
  then
    raise exception 'Submission belongs to a different lead edit' using errcode = '40001';
  end if;
  v_row := private.universal_lead_edit_scope(p_org, v_lead, true);
  if v_stored.receipt is not null then return v_stored.receipt; end if;
  if v_row.version is distinct from v_version then
    raise exception 'Stale lead edit version' using errcode = '40001';
  end if;
  v_result := public.crm_save(p_org, 'leads', v_body->'fields' ||
    jsonb_build_object('id', v_lead, 'version', v_version));
  v_row := private.universal_lead_edit_scope(p_org, v_lead, true);
  if v_result is distinct from v_lead or v_row.version is distinct from v_version + 1
     or jsonb_build_object('name', v_row.name, 'phone', v_row.phone,
                          'location', v_row.location, 'notes', v_row.notes) is distinct from v_body->'fields'
  then
    raise exception 'Canonical lead edit was not confirmed' using errcode = '23514';
  end if;
  v_receipt := jsonb_build_object('version', 1, 'outcome', 'confirmed',
    'original', jsonb_build_object(
      'scope', jsonb_build_object('userId', v_actor, 'organizationId', p_org),
      'id', p_submission, 'operation', 'lead_edit', 'body', p_original),
    'receipt', jsonb_build_object('operation', 'lead_edit', 'submissionId', p_submission,
      'leadId', v_lead, 'baseVersion', v_version, 'committedVersion', v_row.version));
  update private.universal_lead_edit_receipts set receipt = v_receipt, completed_at = clock_timestamp()
    where organization_id = p_org and actor_id = v_actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Lead edit receipt changed before acceptance' using errcode = '40001';
  end if;
  -- Receipt storage itself can wait or fail. Recheck before returning from
  -- this transaction, not just before dispatching its durable UPDATE.
  perform private.universal_lead_edit_scope(p_org, v_lead, true);
  return v_receipt;
end
$$;

create function public.universal_lead_edit_receipt_read(p_org uuid, p_submission uuid, p_original text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_body jsonb := private.universal_lead_edit_request(p_original);
  v_lead uuid := (v_body->>'leadId')::uuid;
  v_stored private.universal_lead_edit_receipts;
begin
  if p_submission is null then
    raise exception 'Invalid lead edit submission' using errcode = '22023';
  end if;
  perform private.universal_lead_edit_scope(p_org, v_lead, false);
  -- No row lock, placeholder, writer, retry, or state-equality shortcut.
  -- A missing or still-uncommitted receipt is unknown, never proof of non-commit.
  select * into v_stored from private.universal_lead_edit_receipts
    where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then return null; end if;
  if v_stored.lead_id is distinct from v_lead
     or v_stored.base_version is distinct from (v_body->>'baseVersion')::numeric::integer
     or convert_to(v_stored.original_body, 'UTF8') is distinct from convert_to(p_original, 'UTF8')
  then
    raise exception 'Submission belongs to a different lead edit' using errcode = '40001';
  end if;
  return v_stored.receipt;
end
$$;

revoke all on function private.universal_lead_edit_receipt_complete_only(),
  private.universal_lead_edit_request(text), private.universal_lead_edit_scope(uuid,uuid,boolean)
  from public, anon, authenticated;
revoke all on function public.universal_lead_edit_commit(uuid,uuid,text),
  public.universal_lead_edit_receipt_read(uuid,uuid,text) from public, anon;
grant execute on function public.universal_lead_edit_commit(uuid,uuid,text),
  public.universal_lead_edit_receipt_read(uuid,uuid,text) to authenticated;
comment on function public.universal_lead_edit_commit(uuid,uuid,text) is
  'Staging-only exact-original four-field edit; calls crm_save once and records the actor/org/submission-bound receipt in the same transaction. No offline authority grant.';
comment on function public.universal_lead_edit_receipt_read(uuid,uuid,text) is
  'Read-only exact-original lead edit recovery. Null is unknown and must never authorize retry.';

-- Preserve the existing owner-only reset's explicit dependency inventory.
-- This migration executes no reset and does not enroll any organization.
do $migration$
declare entries text;
begin
  select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I', n.nspname, c.relname)) || '::regclass', ',' order by t.ord)
    into entries from unnest(private.test_reset_targets() ||
      array['private.universal_lead_edit_receipts'::regclass,
            'private.universal_staging_lead_edit_scopes'::regclass]) with ordinality as t(target, ord)
    join pg_catalog.pg_class c on c.oid = t.target
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace;
  execute format($def$create or replace function private.test_reset_targets()
    returns regclass[] language sql stable set search_path = ''
    as $function$ select array[%s]::regclass[] $function$$def$, entries);
end
$migration$;
commit;
