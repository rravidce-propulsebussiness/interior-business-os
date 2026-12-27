-- Idempotent canonical receipt wrapper for Priority 4 team membership, role,
-- and invitation revocation/resend actions. Delegates strictly to existing
-- canonical writers so owner, self-modification and privilege-escalation
-- guards stay authoritative. Intentionally excludes one-time invitation code
-- creation so plaintext invite codes are never persisted in receipt rows.
begin;

create table private.team_admin_receipts (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references public.profiles(id),
  submission_id uuid not null,
  action text not null check (
    action in (
      'invite_member',
      'set_membership_status',
      'set_member_role',
      'save_role',
      'invitation_revoke',
      'invitation_resend'
    )
  ),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  receipt jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (organization_id, actor_id, submission_id),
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

alter table private.team_admin_receipts enable row level security;
alter table private.team_admin_receipts force row level security;
revoke all on private.team_admin_receipts from public, anon, authenticated;
create policy deny_direct_team_admin_receipts
  on private.team_admin_receipts
  as restrictive
  for all
  to anon, authenticated
  using (false)
  with check (false);

create function private.team_admin_receipt_complete_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.receipt is not null or new.receipt is null
     or new.organization_id is distinct from old.organization_id
     or new.actor_id is distinct from old.actor_id
     or new.submission_id is distinct from old.submission_id
     or new.action is distinct from old.action
     or new.request is distinct from old.request
     or new.created_at is distinct from old.created_at
  then
    raise exception 'An accepted team administration receipt is immutable' using errcode = '23514';
  end if;
  return new;
end
$$;

create trigger complete_team_admin_receipt_once
  before update on private.team_admin_receipts
  for each row execute function private.team_admin_receipt_complete_only();

create function private.team_admin_receipt_scope(
  p_org uuid,
  p_action text,
  p_input jsonb
) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_org is null then
    raise exception 'Team administration access unavailable' using errcode = '42501';
  end if;
  case p_action
    when 'invite_member', 'invitation_revoke', 'invitation_resend' then
      if not coalesce(private.has_permission(p_org, 'team.invite'), false) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
    when 'set_membership_status' then
      if not coalesce(private.has_permission(p_org, 'team.manage'), false) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
      if p_input->>'status' = 'revoked'
         and not coalesce(private.has_permission(p_org, 'team.remove'), false) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
    when 'set_member_role' then
      if not coalesce(private.has_permission(p_org, 'team.manage'), false)
         or not coalesce(private.has_permission(p_org, 'role.manage'), false) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
    when 'save_role' then
      if not coalesce(private.has_permission(p_org, 'role.manage'), false) then
        raise exception 'Forbidden' using errcode = '42501';
      end if;
    else
      raise exception 'Invalid team administration action' using errcode = '22023';
  end case;
end
$$;

create function public.team_admin_commit(
  p_org uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  wanted jsonb;
  stored private.team_admin_receipts;
  entry_id uuid;
  sealed jsonb;
  v_branch uuid;
  v_remove boolean;
begin
  if p_submission is null
     or p_input is null
     or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 16000
  then
    raise exception 'Invalid team administration receipt request' using errcode = '22023';
  end if;
  perform private.team_admin_receipt_scope(p_org, p_action, p_input);
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'action', p_action,
    'input', p_input
  );
  insert into private.team_admin_receipts (
    organization_id, actor_id, submission_id, action, request
  ) values (p_org, actor, p_submission, p_action, wanted)
  on conflict (organization_id, actor_id, submission_id) do nothing;
  select * into strict stored
    from private.team_admin_receipts
   where organization_id = p_org and actor_id = actor and submission_id = p_submission
   for update;
  if stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different team administration change' using errcode = '40001';
  end if;
  perform private.team_admin_receipt_scope(p_org, p_action, p_input);
  if stored.receipt is not null then
    return stored.receipt;
  end if;

  case p_action
    when 'invite_member' then
      v_branch := nullif(p_input->>'branch_id', '')::uuid;
      entry_id := public.invite_member(
        p_org,
        (p_input->>'user_id')::uuid,
        v_branch
      );
      sealed := jsonb_build_object('action', p_action, 'id', entry_id);
    when 'set_membership_status' then
      perform public.set_membership_status(
        p_org,
        (p_input->>'membership_id')::uuid,
        p_input->>'status'
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'membership_id', p_input->>'membership_id',
        'status', p_input->>'status'
      );
    when 'set_member_role' then
      v_branch := nullif(p_input->>'branch_id', '')::uuid;
      v_remove := coalesce((p_input->>'remove')::boolean, false);
      perform public.set_member_role(
        p_org,
        (p_input->>'membership_id')::uuid,
        (p_input->>'role_id')::uuid,
        v_branch,
        v_remove
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'membership_id', p_input->>'membership_id',
        'role_id', p_input->>'role_id',
        'remove', v_remove
      );
    when 'save_role' then
      entry_id := public.save_role(p_org, p_input);
      sealed := jsonb_build_object('action', p_action, 'id', entry_id);
    when 'invitation_revoke' then
      perform public.employee_invitation_revoke(
        p_org,
        (p_input->>'invitation_id')::uuid
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'invitation_id', p_input->>'invitation_id'
      );
    when 'invitation_resend' then
      perform public.employee_invitation_resend(
        p_org,
        (p_input->>'invitation_id')::uuid
      );
      sealed := jsonb_build_object(
        'action', p_action,
        'invitation_id', p_input->>'invitation_id'
      );
    else
      raise exception 'Invalid team administration action' using errcode = '22023';
  end case;

  perform private.team_admin_receipt_scope(p_org, p_action, p_input);
  update private.team_admin_receipts
     set receipt = sealed, completed_at = now()
   where organization_id = p_org and actor_id = actor and submission_id = p_submission and receipt is null;
  if not found then
    raise exception 'Team administration receipt changed before acceptance' using errcode = '40001';
  end if;
  return sealed;
end
$$;

create function public.team_admin_receipt_read(
  p_org uuid,
  p_action text,
  p_input jsonb,
  p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  wanted jsonb;
  stored private.team_admin_receipts;
begin
  if p_submission is null
     or p_input is null
     or jsonb_typeof(p_input) is distinct from 'object'
     or octet_length(p_input::text) > 16000
  then
    raise exception 'Invalid team administration receipt request' using errcode = '22023';
  end if;
  perform private.team_admin_receipt_scope(p_org, p_action, p_input);
  wanted := jsonb_build_object(
    'organization_id', p_org,
    'action', p_action,
    'input', p_input
  );
  select * into stored
    from private.team_admin_receipts
   where organization_id = p_org and actor_id = auth.uid() and submission_id = p_submission;
  if not found then
    return null;
  end if;
  if stored.action is distinct from p_action
     or stored.request is distinct from wanted
  then
    raise exception 'This submission belongs to a different team administration change' using errcode = '40001';
  end if;
  return stored.receipt;
end
$$;

revoke all on function
  private.team_admin_receipt_complete_only(),
  private.team_admin_receipt_scope(uuid, text, jsonb)
from public, anon, authenticated;

revoke all on function
  public.team_admin_commit(uuid, text, jsonb, uuid),
  public.team_admin_receipt_read(uuid, text, jsonb, uuid)
from public, anon;

grant execute on function
  public.team_admin_commit(uuid, text, jsonb, uuid),
  public.team_admin_receipt_read(uuid, text, jsonb, uuid)
to authenticated;

do $reset$
declare
  entries text;
  targets regclass[] := private.test_reset_targets();
  candidate regclass := 'private.team_admin_receipts'::regclass;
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
