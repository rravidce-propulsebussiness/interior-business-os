-- Idempotent canonical receipt wrappers for Priority 5 commercial project
-- actions: advance waiver, advance proforma invoice preparation, and saved
-- quotation-to-lead linking. Delegates strictly to existing canonical RPCs so
-- owner, finance, CRM and agreement-gate protections stay authoritative.
begin;

create table private.project_commercial_receipts (
  organization_id uuid not null,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  project_id uuid not null,
  action text not null check (
    action in ('advance_waive', 'advance_proforma', 'quote_link')
  ),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  receipt jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id, actor_id, submission_id),
  foreign key (organization_id, project_id)
    references public.projects(organization_id, id) on delete cascade,
  check (
    (receipt is null and completed_at is null)
    or (
      receipt is not null
      and completed_at is not null
      and jsonb_typeof(receipt) = 'object'
      and receipt->>'action' = action
    )
  )
);

alter table private.project_commercial_receipts enable row level security;
alter table private.project_commercial_receipts force row level security;
revoke all on private.project_commercial_receipts from public, anon, authenticated;
create policy deny_direct_project_commercial_receipts
  on private.project_commercial_receipts
  as restrictive
  for all
  to anon, authenticated
  using (false)
  with check (false);

create function private.project_commercial_receipt_complete_only()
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
    raise exception 'An accepted project commercial receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger complete_project_commercial_receipt_once
  before update on private.project_commercial_receipts
  for each row execute function private.project_commercial_receipt_complete_only();

create function private.project_commercial_receipt_scope(
  p_org uuid,
  p_project uuid,
  p_action text
) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_org is null or p_project is null then
    raise exception 'Project commercial receipt access unavailable' using errcode = '42501';
  end if;
  case p_action
    when 'advance_waive' then
      if not coalesce(private.site_owner(p_org), false) then
        raise exception 'Only the company owner can waive the advance payment' using errcode = '42501';
      end if;
    when 'advance_proforma' then
      if not coalesce(private.site_owner(p_org), false)
         or not coalesce(private.finance_access(p_org, 'invoice.create'), false)
         or not coalesce(private.finance_access(p_org, 'invoice.manage'), false)
         or not coalesce(private.finance_access(p_org, 'invoice.issue'), false)
      then
        raise exception 'Advance proforma access unavailable' using errcode = '42501';
      end if;
    when 'quote_link' then
      if not coalesce(private.has_permission(p_org, 'quotation.create'), false)
         or not coalesce(private.has_permission(p_org, 'lead.view'), false)
      then
        raise exception 'Not authorized to link this lead and quotation' using errcode = '42501';
      end if;
    else
      raise exception 'Invalid project commercial action' using errcode = '22023';
  end case;
end
$$;

create function public.project_commercial_commit(
  p_org uuid,
  p_project uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.project_commercial_receipts;
  waive_res jsonb;
  invoice_id uuid;
  sealed jsonb;
begin
  if p_submission is null
     or p_input is null
     or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 8000
  then
    raise exception 'Invalid project commercial receipt request' using errcode = '22023';
  end if;
  perform private.project_commercial_receipt_scope(p_org, p_project, p_action);
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'action', p_action,
    'input', p_input
  );
  insert into private.project_commercial_receipts (
    organization_id, actor_id, submission_id, project_id, action, request
  ) values (p_org, actor, p_submission, p_project, p_action, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.project_commercial_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different project commercial change' using errcode = '40001';
  end if;
  perform private.project_commercial_receipt_scope(p_org, p_project, p_action);
  if stored.receipt is not null then
    return stored.receipt;
  end if;

  case p_action
    when 'advance_waive' then
      waive_res := public.project_advance_waive(
        p_org,
        p_project,
        p_input->>'reason'
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'contract_id', waive_res->>'contract_id',
        'waived', coalesce((waive_res->>'waived')::int, 0)
      );
    when 'advance_proforma' then
      invoice_id := public.project_advance_proforma_prepare(
        p_org,
        p_project,
        (p_input->>'percent')::numeric
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'invoice_id', invoice_id
      );
    when 'quote_link' then
      perform public.lead_quotation_link(
        p_org,
        (p_input->>'lead_id')::uuid,
        (p_input->>'quotation_id')::uuid,
        (p_input->>'source_project_id')::uuid
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'lead_id', p_input->>'lead_id',
        'quotation_id', p_input->>'quotation_id',
        'source_project_id', p_input->>'source_project_id'
      );
    else
      raise exception 'Invalid project commercial action' using errcode = '22023';
  end case;

  perform private.project_commercial_receipt_scope(p_org, p_project, p_action);
  update private.project_commercial_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Project commercial receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.project_commercial_receipt_read(
  p_org uuid,
  p_project uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.project_commercial_receipts;
begin
  if p_submission is null
     or p_input is null
     or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 8000
  then
    raise exception 'Invalid project commercial receipt request' using errcode = '22023';
  end if;
  perform private.project_commercial_receipt_scope(p_org, p_project, p_action);
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'project_id', p_project,
    'action', p_action,
    'input', p_input
  );
  select * into stored
    from private.project_commercial_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.project_id is distinct from p_project
     or stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different project commercial change' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

revoke all on function
  private.project_commercial_receipt_complete_only(),
  private.project_commercial_receipt_scope(uuid, uuid, text)
from public, anon, authenticated;

revoke all on function
  public.project_commercial_commit(uuid, uuid, text, jsonb, uuid),
  public.project_commercial_receipt_read(uuid, uuid, text, jsonb, uuid)
from public, anon;

grant execute on function
  public.project_commercial_commit(uuid, uuid, text, jsonb, uuid),
  public.project_commercial_receipt_read(uuid, uuid, text, jsonb, uuid)
to authenticated;

do $feed$
begin
  insert into private.mobile_project_feed_dependencies(relation, mode)
    values ('private.project_commercial_receipts'::regclass, 'project');
  execute 'create trigger mobile_project_feed_changed after insert or update or delete on private.project_commercial_receipts for each row execute function private.mobile_project_feed_changed(''project'')';
  execute 'create trigger mobile_project_feed_truncated after truncate on private.project_commercial_receipts for each statement execute function private.mobile_project_feed_truncated()';
  perform private.mobile_project_feed_enqueue('global');
end
$feed$;

do $reset$
declare
  entries text;
  targets regclass[] := private.test_reset_targets();
  candidate regclass := 'private.project_commercial_receipts'::regclass;
begin
  if not (candidate = any(targets)) then
    targets := targets || candidate;
  end if;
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
