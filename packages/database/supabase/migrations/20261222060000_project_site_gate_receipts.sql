-- Append-only gate entries use submission identity rather than an invented
-- optimistic record version. The existing site command remains the writer.
begin;
create table private.project_site_gate_receipts (
 organization_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 submission_id uuid not null,
 project_id uuid not null,
 request jsonb not null check(jsonb_typeof(request)='object'),
 receipt jsonb,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or
  (receipt is not null and completed_at is not null and
   jsonb_typeof(receipt->'id') is not distinct from 'string' and
   receipt=jsonb_build_object('id',(receipt->>'id')::uuid,'action','gate_add')))
);
alter table private.project_site_gate_receipts enable row level security;
alter table private.project_site_gate_receipts force row level security;
revoke all on private.project_site_gate_receipts from public,anon,authenticated;
create policy deny_direct_gate_receipts on private.project_site_gate_receipts
 as restrictive for all to anon,authenticated using(false) with check(false);

create function private.project_site_gate_receipt_complete_only()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.receipt is not null or new.receipt is null
  or new.organization_id is distinct from old.organization_id
  or new.actor_id is distinct from old.actor_id
  or new.submission_id is distinct from old.submission_id
  or new.project_id is distinct from old.project_id
  or new.request is distinct from old.request
  or new.created_at is distinct from old.created_at
 then raise exception 'An accepted gate receipt is immutable' using errcode='23514';end if;
 return new;
end;
$$;
create trigger complete_gate_receipt_once before update on private.project_site_gate_receipts
 for each row execute function private.project_site_gate_receipt_complete_only();

create function private.project_site_gate_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Project gate access unavailable' using errcode='42501';end if;
end;
$$;

create function private.project_site_gate_request(
 p_org uuid,p_project uuid,p_kind text,p_description text,p_notes text,p_submission uuid
) returns jsonb language plpgsql immutable set search_path='' as $$
begin
 if p_org is null or p_project is null or p_submission is null
  or p_kind is null or p_kind not in ('material_delivery','visitor','labour','security_round','curing')
  or p_description is null or length(btrim(p_description)) not between 3 and 1500
  or p_notes is null or length(p_notes)>3000
  or octet_length(jsonb_build_object('kind',p_kind,'description',p_description,'notes',p_notes)::text)>16000
 then raise exception 'Invalid gate receipt request' using errcode='22023';end if;
 -- Keep raw identity. The canonical writer alone trims the persisted description.
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,
  'kind',p_kind,'description',p_description,'notes',p_notes);
end;
$$;

create function public.project_site_gate_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.project_site_gate_scope(p_org,p_project);
 return jsonb_build_object('organizationId',p_org,'projectId',p_project,
  'access',jsonb_build_object('schemaVersion',1,'complete',true,'submit',
   coalesce(private.site_allowed(p_org,p_project,array['manager','watchman']),false)
   and exists(select 1 from private.site_state s where s.organization_id=p_org
    and s.project_id=p_project and s.stage='execution')));
end;
$$;

create function public.project_site_gate_commit(
 p_org uuid,p_project uuid,p_kind text,p_description text,p_notes text,p_submission uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid=auth.uid();wanted jsonb;stored private.project_site_gate_receipts;
 result jsonb;entry uuid;
begin
 perform private.project_site_gate_scope(p_org,p_project);
 wanted=private.project_site_gate_request(p_org,p_project,p_kind,p_description,p_notes,p_submission);
 insert into private.project_site_gate_receipts(organization_id,actor_id,submission_id,project_id,request)
 values(p_org,actor,p_submission,p_project,wanted)
 on conflict(organization_id,actor_id,submission_id) do nothing;
 select * into strict stored from private.project_site_gate_receipts
 where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to a different gate entry' using errcode='40001';end if;
 -- Recheck after waiting for a competing request. An existing receipt requires
 -- current read access, not the now-possibly-revoked ability to append another row.
 perform private.project_site_gate_scope(p_org,p_project);
 if stored.receipt is not null then return stored.receipt;end if;
 result=public.project_site_command(p_org,p_project,'gate_add',
  jsonb_build_object('kind',p_kind,'description',p_description,'notes',p_notes));
 if jsonb_typeof(result) is distinct from 'object'
  or jsonb_typeof(result->'id') is distinct from 'string'
  or result->>'action' is distinct from 'gate_add'
 then raise exception 'Canonical gate receipt was not confirmed' using errcode='23514';end if;
 begin
  entry=(result->>'id')::uuid;
 exception when invalid_text_representation then
  raise exception 'Canonical gate receipt was not confirmed' using errcode='23514';
 end;
 if entry is null or result<>jsonb_build_object('id',entry,'action','gate_add')
  or not exists(select 1 from private.site_gate g where g.organization_id=p_org
   and g.project_id=p_project and g.id=entry and g.created_by=actor
   and g.kind=p_kind and g.description=btrim(p_description) and g.notes=p_notes)
 then raise exception 'Canonical gate receipt was not confirmed' using errcode='23514';end if;
 perform private.project_site_gate_scope(p_org,p_project);
 update private.project_site_gate_receipts set receipt=result,completed_at=now()
 where organization_id=p_org and actor_id=actor and submission_id=p_submission and receipt is null;
 if not found then raise exception 'Gate receipt changed before acceptance' using errcode='40001';end if;
 return result;
end;
$$;

create function public.project_site_gate_receipt_read(
 p_org uuid,p_project uuid,p_kind text,p_description text,p_notes text,p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_site_gate_receipts;
begin
 perform private.project_site_gate_scope(p_org,p_project);
 wanted=private.project_site_gate_request(p_org,p_project,p_kind,p_description,p_notes,p_submission);
 -- No row lock, placeholder or writer: an uncommitted/absent receipt is unknown.
 select * into stored from private.project_site_gate_receipts
 where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to a different gate entry' using errcode='40001';end if;
 return stored.receipt;
end;
$$;

revoke all on function private.project_site_gate_receipt_complete_only(),
 private.project_site_gate_scope(uuid,uuid),
 private.project_site_gate_request(uuid,uuid,text,text,text,uuid) from public,anon,authenticated;
revoke all on function public.project_site_gate_context(uuid,uuid),
 public.project_site_gate_commit(uuid,uuid,text,text,text,uuid),
 public.project_site_gate_receipt_read(uuid,uuid,text,text,text,uuid) from public,anon;
grant execute on function public.project_site_gate_context(uuid,uuid),
 public.project_site_gate_commit(uuid,uuid,text,text,text,uuid),
 public.project_site_gate_receipt_read(uuid,uuid,text,text,text,uuid) to authenticated;

-- Preserve the guarded owner-only reset's complete dependency inventory.
-- No reset is executed here; its existing tenant/confirmation/audit gates apply.
do $migration$
declare entries text;
begin
 if 'private.project_site_gate_receipts'::regclass=any(private.test_reset_targets()) then return;end if;
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(private.test_reset_targets()||'private.project_site_gate_receipts'::regclass)
  with ordinality as t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets()
 returns regclass[] language sql stable set search_path=''
 as $function$ select array[%s]::regclass[] $function$$def$,entries);
end;
$migration$;
commit;
