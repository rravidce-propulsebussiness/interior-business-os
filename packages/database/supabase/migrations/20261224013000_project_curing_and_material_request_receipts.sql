-- Idempotent canonical receipt wrappers for project curing commands and
-- work-item material requests. Existing writers remain authoritative.
begin;

create table private.project_curing_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  project_id uuid not null,
  action text not null check (action in ('plan_create','plan_cancel','round_record','round_photo')),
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

create table private.project_work_item_material_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  project_id uuid not null,
  stage_id uuid not null,
  item_index integer not null check (item_index >= 0),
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
      jsonb_typeof(receipt->'count') = 'number' and
      receipt->>'stage_id' = stage_id::text and
      jsonb_typeof(receipt->'material_ids') = 'array'))
);

do $security$
declare
  t text;
begin
  foreach t in array array['project_curing_receipts','project_work_item_material_receipts'] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('alter table private.%I force row level security', t);
    execute format('revoke all on private.%I from public, anon, authenticated', t);
    execute format('create policy deny_direct_receipts on private.%I as restrictive for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end
$security$;

create function private.project_curing_receipt_complete_only()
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
    raise exception 'An accepted curing receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger complete_curing_receipt_once
  before update on private.project_curing_receipts
  for each row execute function private.project_curing_receipt_complete_only();

create function private.project_work_item_material_receipt_complete_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.receipt is not null or new.receipt is null
     or new.organization_id is distinct from old.organization_id
     or new.actor_id is distinct from old.actor_id
     or new.submission_id is distinct from old.submission_id
     or new.project_id is distinct from old.project_id
     or new.stage_id is distinct from old.stage_id
     or new.item_index is distinct from old.item_index
     or new.request is distinct from old.request
     or new.created_at is distinct from old.created_at
  then
    raise exception 'An accepted material request receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger complete_material_request_receipt_once
  before update on private.project_work_item_material_receipts
  for each row execute function private.project_work_item_material_receipt_complete_only();

create function private.project_curing_receipt_scope(p_org uuid, p_project uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_org is null or p_project is null
     or not coalesce(private.site_access(p_org, p_project), false)
  then
    raise exception 'Project curing access unavailable' using errcode = '42501';
  end if;
end
$$;

create function private.project_curing_receipt_request(
  p_org uuid, p_project uuid, p_action text, p_input jsonb, p_submission uuid
) returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p_org is null or p_project is null or p_submission is null
     or p_action is null or p_action not in ('plan_create','plan_cancel','round_record','round_photo')
     or p_input is null or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 6000
  then
    raise exception 'Invalid curing receipt request' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'action', p_action,
    'input', p_input
  );
end
$$;

create function public.project_curing_commit(
  p_org uuid, p_project uuid, p_action text, p_input jsonb, p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.project_curing_receipts;
  result jsonb;
  sealed jsonb;
  entry uuid;
begin
  perform private.project_curing_receipt_scope(p_org, p_project);
  wanted := private.project_curing_receipt_request(p_org, p_project, p_action, p_input, p_submission);
  insert into private.project_curing_receipts(organization_id, actor_id, submission_id, project_id, action, request)
    values (p_org, actor, p_submission, p_project, p_action, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.project_curing_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different curing command' using errcode = '40001';
  end if;
  perform private.project_curing_receipt_scope(p_org, p_project);
  if stored.receipt is not null then
    return stored.receipt;
  end if;
  result := public.project_curing_command(p_org, p_project, p_action, p_input);
  if jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'id') is distinct from 'string' then
    raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
  end if;
  begin
    entry := (result->>'id')::uuid;
  exception when invalid_text_representation then
    raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
  end;
  if entry is null then
    raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
  end if;
  if p_action in ('plan_create','plan_cancel') then
    if not exists (
      select 1 from private.project_curing_plans p
       where p.organization_id = p_org and p.project_id = p_project and p.id = entry
         and (p_action = 'plan_create' and p.status = 'active' or p_action = 'plan_cancel' and p.status = 'cancelled')
    ) then
      raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
    end if;
    sealed := jsonb_build_object('action', p_action, 'id', entry);
  elsif p_action = 'round_record' then
    if jsonb_typeof(result->'late') is distinct from 'boolean'
       or not exists (
         select 1 from private.site_gate g
          where g.organization_id = p_org and g.project_id = p_project and g.id = entry
            and g.kind = 'curing' and g.curing_plan_id is not null and g.created_by = actor
       )
    then
      raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
    end if;
    sealed := jsonb_build_object('action', p_action, 'id', entry, 'late', (result->>'late')::boolean);
  else
    if not exists (
      select 1 from private.site_gate g
       where g.organization_id = p_org and g.project_id = p_project and g.id = entry
         and g.kind = 'curing' and g.curing_plan_id is not null and g.photo_id is not null
    ) then
      raise exception 'Canonical curing receipt was not confirmed' using errcode = '23514';
    end if;
    sealed := jsonb_build_object('action', p_action, 'id', entry);
  end if;
  perform private.project_curing_receipt_scope(p_org, p_project);
  update private.project_curing_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Curing receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.project_curing_receipt_read(
  p_org uuid, p_project uuid, p_action text, p_input jsonb, p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.project_curing_receipts;
begin
  perform private.project_curing_receipt_scope(p_org, p_project);
  wanted := private.project_curing_receipt_request(p_org, p_project, p_action, p_input, p_submission);
  select * into stored
    from private.project_curing_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different curing command' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

create function private.project_work_item_material_request_shape(
  p_org uuid, p_project uuid, p_stage uuid, p_index integer, p_items jsonb, p_submission uuid
) returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p_org is null or p_project is null or p_stage is null or p_submission is null
     or p_index is null or p_index < 0
     or p_items is null or jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) not between 1 and 12
     or octet_length(p_items::text) > 12000
  then
    raise exception 'Invalid material request receipt input' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'stage_id', p_stage,
    'item_index', p_index,
    'items', p_items
  );
end
$$;

create function public.project_work_item_material_commit(
  p_org uuid, p_project uuid, p_stage uuid, p_index integer, p_items jsonb, p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.project_work_item_material_receipts;
  before_ids uuid[];
  created_ids uuid[];
  result jsonb;
  sealed jsonb;
  expected_count integer;
begin
  perform private.project_curing_receipt_scope(p_org, p_project);
  wanted := private.project_work_item_material_request_shape(p_org, p_project, p_stage, p_index, p_items, p_submission);
  insert into private.project_work_item_material_receipts(organization_id, actor_id, submission_id, project_id, stage_id, item_index, request)
    values (p_org, actor, p_submission, p_project, p_stage, p_index, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.project_work_item_material_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.project_id is distinct from p_project
     or stored.stage_id is distinct from p_stage
     or stored.item_index is distinct from p_index
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different material request' using errcode = '40001';
  end if;
  perform private.project_curing_receipt_scope(p_org, p_project);
  if stored.receipt is not null then
    return stored.receipt;
  end if;
  -- Match the canonical writer's project lock before snapshotting existing IDs.
  perform 1 from public.projects where organization_id = p_org and id = p_project for update;
  select coalesce(array_agg(id order by id), array[]::uuid[]) into before_ids
    from private.site_material_needs
   where organization_id = p_org and project_id = p_project and activity_index = p_index;
  result := public.project_work_item_material_request(p_org, p_project, p_stage, p_index, p_items);
  expected_count := jsonb_array_length(p_items);
  if jsonb_typeof(result) is distinct from 'object'
     or (result->>'count')::integer is distinct from expected_count
     or result->>'stage_id' is distinct from p_stage::text
  then
    raise exception 'Canonical material request receipt was not confirmed' using errcode = '23514';
  end if;
  select coalesce(array_agg(id order by id), array[]::uuid[]) into created_ids
    from private.site_material_needs
   where organization_id = p_org and project_id = p_project and activity_index = p_index
     and requested_by = actor and not (id = any(before_ids));
  if coalesce(cardinality(created_ids), 0) <> expected_count then
    raise exception 'Canonical material request receipt was not confirmed' using errcode = '23514';
  end if;
  sealed := jsonb_build_object(
    'count', expected_count,
    'stage_id', p_stage,
    'material_ids', to_jsonb(created_ids)
  );
  perform private.project_curing_receipt_scope(p_org, p_project);
  update private.project_work_item_material_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Material request receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.project_work_item_material_receipt_read(
  p_org uuid, p_project uuid, p_stage uuid, p_index integer, p_items jsonb, p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.project_work_item_material_receipts;
begin
  perform private.project_curing_receipt_scope(p_org, p_project);
  wanted := private.project_work_item_material_request_shape(p_org, p_project, p_stage, p_index, p_items, p_submission);
  select * into stored
    from private.project_work_item_material_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.project_id is distinct from p_project
     or stored.stage_id is distinct from p_stage
     or stored.item_index is distinct from p_index
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different material request' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

revoke all on function
  private.project_curing_receipt_complete_only(),
  private.project_work_item_material_receipt_complete_only(),
  private.project_curing_receipt_scope(uuid, uuid),
  private.project_curing_receipt_request(uuid, uuid, text, jsonb, uuid),
  private.project_work_item_material_request_shape(uuid, uuid, uuid, integer, jsonb, uuid)
from public, anon, authenticated;

revoke all on function
  public.project_curing_commit(uuid, uuid, text, jsonb, uuid),
  public.project_curing_receipt_read(uuid, uuid, text, jsonb, uuid),
  public.project_work_item_material_commit(uuid, uuid, uuid, integer, jsonb, uuid),
  public.project_work_item_material_receipt_read(uuid, uuid, uuid, integer, jsonb, uuid)
from public, anon;

grant execute on function
  public.project_curing_commit(uuid, uuid, text, jsonb, uuid),
  public.project_curing_receipt_read(uuid, uuid, text, jsonb, uuid),
  public.project_work_item_material_commit(uuid, uuid, uuid, integer, jsonb, uuid),
  public.project_work_item_material_receipt_read(uuid, uuid, uuid, integer, jsonb, uuid)
to authenticated;

do $feed$
declare
  tab regclass;
begin
  foreach tab in array array[
    'private.project_curing_receipts'::regclass,
    'private.project_work_item_material_receipts'::regclass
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
    'private.project_curing_receipts'::regclass,
    'private.project_work_item_material_receipts'::regclass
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
