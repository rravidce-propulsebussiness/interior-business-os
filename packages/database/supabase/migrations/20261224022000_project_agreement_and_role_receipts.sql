-- Idempotent canonical receipt wrappers for Priority 5 agreement decisions
-- and construction project role assignments/deactivations. Existing canonical
-- writers remain authoritative for authorization, versioning and event logs.
begin;

create table private.project_agreement_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  project_id uuid not null,
  contract_id uuid not null,
  action text not null check (action in ('record_signed_pdf', 'owner_exception', 'revoke')),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  receipt jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id, actor_id, submission_id),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, id) on delete cascade,
  check ((receipt is null and completed_at is null) or
    (receipt is not null and completed_at is not null and
      jsonb_typeof(receipt) = 'object' and
      receipt->>'action' = action and
      receipt->>'contract_id' = contract_id::text and
      jsonb_typeof(receipt->'event_id') = 'string'))
);

create table private.project_role_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  project_id uuid not null,
  action text not null check (action in ('role_assign', 'role_deactivate')),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  receipt jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id, actor_id, submission_id),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, id) on delete cascade,
  check ((receipt is null and completed_at is null) or
    (receipt is not null and completed_at is not null and
      jsonb_typeof(receipt) = 'object' and
      receipt->>'action' = action and
      jsonb_typeof(receipt->'id') = 'string'))
);

do $security$
declare
  t text;
begin
  foreach t in array array['project_agreement_receipts', 'project_role_receipts'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('alter table private.%I force row level security', t);
    execute format('revoke all on private.%I from public, anon, authenticated', t);
    execute format('create policy deny_direct_receipts on private.%I as restrictive for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end
$security$;

create function private.project_agreement_receipt_complete_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.receipt is not null or new.receipt is null
     or new.organization_id is distinct from old.organization_id
     or new.actor_id is distinct from old.actor_id
     or new.submission_id is distinct from old.submission_id
     or new.project_id is distinct from old.project_id
     or new.contract_id is distinct from old.contract_id
     or new.action is distinct from old.action
     or new.request is distinct from old.request
     or new.created_at is distinct from old.created_at
  then
    raise exception 'An accepted agreement receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger complete_agreement_receipt_once
  before update on private.project_agreement_receipts
  for each row execute function private.project_agreement_receipt_complete_only();

create function private.project_role_receipt_complete_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.receipt is not null or new.receipt is null
     or new.organization_id is distinct from old.organization_id
     or new.actor_id is distinct from old.actor_id
     or new.submission_id is distinct from old.submission_id
     or new.project_id is distinct from old.project_id
     or new.action is distinct from old.action
     or new.request is distinct from old.request
     or new.created_at is distinct from old.created_at
  then
    raise exception 'An accepted project role receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger complete_role_receipt_once
  before update on private.project_role_receipts
  for each row execute function private.project_role_receipt_complete_only();

create function private.project_agreement_receipt_scope(p_org uuid, p_project uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_org is null or p_project is null
     or not coalesce(private.construction_can_manage(p_org, p_project), false)
     or not coalesce(private.finance_access(p_org, 'contract.manage'), false)
  then
    raise exception 'Agreement receipt access unavailable' using errcode = '42501';
  end if;
end
$$;

create function private.project_role_receipt_scope(p_org uuid, p_project uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_org is null or p_project is null
     or not coalesce(private.construction_can_manage(p_org, p_project), false)
  then
    raise exception 'Project role receipt access unavailable' using errcode = '42501';
  end if;
end
$$;

create function public.project_agreement_commit(
  p_org uuid,
  p_project uuid,
  p_contract uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.project_agreement_receipts;
  event_id uuid;
  sealed jsonb;
begin
  perform private.project_agreement_receipt_scope(p_org, p_project);
  if p_contract is null or p_submission is null
     or p_action not in ('record_signed_pdf', 'owner_exception', 'revoke')
     or p_input is null or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 12000
  then
    raise exception 'Invalid agreement receipt request' using errcode = '22023';
  end if;
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'contract_id', p_contract,
    'action', p_action,
    'input', p_input
  );
  insert into private.project_agreement_receipts (
    organization_id, actor_id, submission_id, project_id, contract_id, action, request
  ) values (p_org, actor, p_submission, p_project, p_contract, p_action, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.project_agreement_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.project_id is distinct from p_project
     or stored.contract_id is distinct from p_contract
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different agreement decision' using errcode = '40001';
  end if;
  perform private.project_agreement_receipt_scope(p_org, p_project);
  if stored.receipt is not null then
    return stored.receipt;
  end if;
  event_id := public.project_agreement_command(p_org, p_project, p_contract, p_action, p_input);
  if event_id is null or not exists (
    select 1 from private.project_agreement_events e
     where e.organization_id = p_org and e.project_id = p_project
       and e.contract_id = p_contract and e.id = event_id and e.created_by = actor
  ) then
    raise exception 'Canonical agreement receipt was not confirmed' using errcode = '23514';
  end if;
  sealed := jsonb_build_object('action', p_action, 'contract_id', p_contract, 'event_id', event_id);
  perform private.project_agreement_receipt_scope(p_org, p_project);
  update private.project_agreement_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Agreement receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.project_agreement_receipt_read(
  p_org uuid,
  p_project uuid,
  p_contract uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.project_agreement_receipts;
begin
  perform private.project_agreement_receipt_scope(p_org, p_project);
  if p_contract is null or p_submission is null
     or p_action not in ('record_signed_pdf', 'owner_exception', 'revoke')
     or p_input is null or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 12000
  then
    raise exception 'Invalid agreement receipt request' using errcode = '22023';
  end if;
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'contract_id', p_contract,
    'action', p_action,
    'input', p_input
  );
  select * into stored
    from private.project_agreement_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.project_id is distinct from p_project
     or stored.contract_id is distinct from p_contract
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different agreement decision' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

create function public.project_role_commit(
  p_org uuid,
  p_project uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.project_role_receipts;
  result jsonb;
  entry uuid;
  sealed jsonb;
begin
  perform private.project_role_receipt_scope(p_org, p_project);
  if p_submission is null
     or p_action not in ('role_assign', 'role_deactivate')
     or p_input is null or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 4000
  then
    raise exception 'Invalid project role receipt request' using errcode = '22023';
  end if;
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'action', p_action,
    'input', p_input
  );
  insert into private.project_role_receipts (
    organization_id, actor_id, submission_id, project_id, action, request
  ) values (p_org, actor, p_submission, p_project, p_action, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.project_role_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different project role change' using errcode = '40001';
  end if;
  perform private.project_role_receipt_scope(p_org, p_project);
  if stored.receipt is not null then
    return stored.receipt;
  end if;
  result := public.construction_project_command(p_org, p_project, p_action, p_input);
  if jsonb_typeof(result) is distinct from 'object'
     or result->>'action' is distinct from p_action
     or jsonb_typeof(result->'id') is distinct from 'string'
  then
    raise exception 'Canonical project role receipt was not confirmed' using errcode = '23514';
  end if;
  entry := (result->>'id')::uuid;
  if entry is null or not exists (
    select 1 from private.construction_project_roles r
     where r.organization_id = p_org and r.project_id = p_project and r.id = entry
  ) then
    raise exception 'Canonical project role receipt was not confirmed' using errcode = '23514';
  end if;
  sealed := jsonb_build_object('action', p_action, 'id', entry);
  perform private.project_role_receipt_scope(p_org, p_project);
  update private.project_role_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Project role receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.project_role_receipt_read(
  p_org uuid,
  p_project uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.project_role_receipts;
begin
  perform private.project_role_receipt_scope(p_org, p_project);
  if p_submission is null
     or p_action not in ('role_assign', 'role_deactivate')
     or p_input is null or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 4000
  then
    raise exception 'Invalid project role receipt request' using errcode = '22023';
  end if;
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'action', p_action,
    'input', p_input
  );
  select * into stored
    from private.project_role_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different project role change' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

revoke all on function
  private.project_agreement_receipt_complete_only(),
  private.project_role_receipt_complete_only(),
  private.project_agreement_receipt_scope(uuid, uuid),
  private.project_role_receipt_scope(uuid, uuid)
from public, anon, authenticated;

revoke all on function
  public.project_agreement_commit(uuid, uuid, uuid, text, jsonb, uuid),
  public.project_agreement_receipt_read(uuid, uuid, uuid, text, jsonb, uuid),
  public.project_role_commit(uuid, uuid, text, jsonb, uuid),
  public.project_role_receipt_read(uuid, uuid, text, jsonb, uuid)
from public, anon;

grant execute on function
  public.project_agreement_commit(uuid, uuid, uuid, text, jsonb, uuid),
  public.project_agreement_receipt_read(uuid, uuid, uuid, text, jsonb, uuid),
  public.project_role_commit(uuid, uuid, text, jsonb, uuid),
  public.project_role_receipt_read(uuid, uuid, text, jsonb, uuid)
to authenticated;

do $feed$
declare
  tab regclass;
begin
  foreach tab in array array[
    'private.project_agreement_receipts'::regclass,
    'private.project_role_receipts'::regclass
  ] loop
    insert into private.mobile_project_feed_dependencies(relation, mode)
      values (tab, 'project');
    execute format(
      'create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',
      tab, 'project'
    );
    execute format(
      'create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',
      tab
    );
  end loop;
  perform private.mobile_project_feed_enqueue('global');
end
$feed$;

do $reset$
declare
  entries text;
  targets regclass[] := private.test_reset_targets();
  candidate regclass;
begin
  foreach candidate in array array[
    'private.project_agreement_receipts'::regclass,
    'private.project_role_receipts'::regclass
  ] loop
    if not (candidate = any(targets)) then
      targets := targets || candidate;
    end if;
  end loop;
  select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I', n.nspname, c.relname)) || '::regclass', ',' order by t.ord)
    into entries
    from unnest(targets) with ordinality as t(target, ord)
    join pg_catalog.pg_class c on c.oid = t.target
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace;
  execute format(
    $def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $function$ select array[%s]::regclass[] $function$$def$,
    entries
  );
end
$reset$;

commit;
