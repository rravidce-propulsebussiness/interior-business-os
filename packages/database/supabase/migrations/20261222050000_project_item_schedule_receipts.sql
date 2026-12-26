-- Attribute one accepted planning save to its originating device submission.
-- The legacy writer and its planning/version checks remain unchanged.
create table private.project_stage_item_schedule_receipts (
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
   receipt=jsonb_build_object('saved',true,'version',(request->>'expected_version')::integer+1)))
);
alter table private.project_stage_item_schedule_receipts enable row level security;
alter table private.project_stage_item_schedule_receipts force row level security;
revoke all on private.project_stage_item_schedule_receipts from public,anon,authenticated;
create policy deny_direct_schedule_receipts on private.project_stage_item_schedule_receipts
 as restrictive for all to anon,authenticated using(false) with check(false);

-- A placeholder can only become its accepted receipt. Completed receipts and
-- the identity/input of an in-flight placeholder cannot be overwritten.
create function private.project_schedule_receipt_complete_only()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.receipt is not null or new.receipt is null
  or new.organization_id is distinct from old.organization_id
  or new.actor_id is distinct from old.actor_id
  or new.submission_id is distinct from old.submission_id
  or new.project_id is distinct from old.project_id
  or new.request is distinct from old.request
  or new.created_at is distinct from old.created_at
 then raise exception 'An accepted planning receipt is immutable' using errcode='23514';end if;
 return new;
end;
$$;
create trigger complete_receipt_once before update on private.project_stage_item_schedule_receipts
 for each row execute function private.project_schedule_receipt_complete_only();

create function private.project_schedule_receipt_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not private.construction_project_access(p_org,p_project)
  or not exists(select 1 from public.projects p
   where p.organization_id=p_org and p.id=p_project and p.status='active')
 then raise exception 'Project planning receipt unavailable' using errcode='42501';end if;
end;
$$;

create function private.project_schedule_receipt_request(
 p_org uuid,p_project uuid,p_stage uuid,p_kind text,p_index integer,
 p_title text,p_start date,p_finish date,p_note text,p_expected_version integer,p_submission uuid
) returns jsonb language plpgsql immutable set search_path='' as $$
begin
 if p_org is null or p_project is null or p_stage is null or p_submission is null
  or p_kind is null or p_kind not in ('work','check','test','qc','material')
  or p_index is null or p_index not between 0 and 49
  or p_title is null or length(btrim(p_title)) not between 2 and 180
  or p_start is null or p_finish is null or not isfinite(p_start) or not isfinite(p_finish)
  or p_finish<p_start or p_note is null or length(p_note)>500
  or p_expected_version is null or p_expected_version not between 0 and 2147483646
 then raise exception 'Invalid planning receipt request' using errcode='22023';end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,
  'stage_id',p_stage,'kind',p_kind,'index',p_index,'title',btrim(p_title),
  'planned_start',p_start,'planned_finish',p_finish,'note',p_note,
  'expected_version',p_expected_version);
end;
$$;

create function public.project_stage_item_schedule_commit(
 p_org uuid,p_project uuid,p_stage uuid,p_kind text,p_index integer,
 p_title text,p_start date,p_finish date,p_note text,p_expected_version integer,p_submission uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_actor uuid=auth.uid();
 v_request jsonb;
 v_row private.project_stage_item_schedule_receipts;
 v_receipt jsonb;
begin
 perform private.project_schedule_receipt_scope(p_org,p_project);
 v_request=private.project_schedule_receipt_request(p_org,p_project,p_stage,p_kind,p_index,
  p_title,p_start,p_finish,p_note,p_expected_version,p_submission);

 -- The unique key waits for an earlier in-flight transaction. On rollback its
 -- placeholder disappears; on commit this caller reads the original result.
 -- The placeholder, canonical write and receipt all share this transaction.
 insert into private.project_stage_item_schedule_receipts(
  organization_id,actor_id,submission_id,project_id,request)
 values(p_org,v_actor,p_submission,p_project,v_request)
 on conflict(organization_id,actor_id,submission_id) do nothing;
 select * into strict v_row from private.project_stage_item_schedule_receipts
 where organization_id=p_org and actor_id=v_actor and submission_id=p_submission for update;
 if v_row.project_id is distinct from p_project or v_row.request is distinct from v_request
 then raise exception 'Planning submission already belongs to another request' using errcode='40001';end if;
 -- Waiting for another transaction must not preserve a now-revoked read grant.
 perform private.project_schedule_receipt_scope(p_org,p_project);
 if v_row.receipt is not null then return v_row.receipt;end if;

 -- Only a new claim invokes the canonical writer, which checks current planning
 -- permission, active project, exact source title and locked expected version.
 v_receipt=public.project_stage_item_schedule_save(p_org,p_project,p_stage,p_kind,p_index,
  btrim(p_title),p_start,p_finish,p_note,p_expected_version);
 if v_receipt is distinct from jsonb_build_object('saved',true,'version',p_expected_version+1)
 then raise exception 'Planning save did not return its exact receipt' using errcode='23514';end if;
 update private.project_stage_item_schedule_receipts
 set receipt=v_receipt,completed_at=clock_timestamp()
 where organization_id=p_org and actor_id=v_actor and submission_id=p_submission and receipt is null;
 if not found then raise exception 'Planning receipt changed during completion' using errcode='40001';end if;
 return v_receipt;
end;
$$;

create function public.project_stage_item_schedule_receipt_read(
 p_org uuid,p_project uuid,p_stage uuid,p_kind text,p_index integer,
 p_title text,p_start date,p_finish date,p_note text,p_expected_version integer,p_submission uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 v_request jsonb;
 v_row private.project_stage_item_schedule_receipts;
begin
 perform private.project_schedule_receipt_scope(p_org,p_project);
 v_request=private.project_schedule_receipt_request(p_org,p_project,p_stage,p_kind,p_index,
  p_title,p_start,p_finish,p_note,p_expected_version,p_submission);
 select * into v_row from private.project_stage_item_schedule_receipts
 where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 -- An absent or uncommitted receipt is unknown. This read never creates a
 -- placeholder, invokes the writer, waits on a claim, or retries a mutation.
 if not found then return null;end if;
 if v_row.project_id is distinct from p_project or v_row.request is distinct from v_request
 then raise exception 'Planning submission already belongs to another request' using errcode='40001';end if;
 return v_row.receipt;
end;
$$;

revoke all on function private.project_schedule_receipt_complete_only() from public,anon,authenticated;
revoke all on function private.project_schedule_receipt_scope(uuid,uuid) from public,anon,authenticated;
revoke all on function private.project_schedule_receipt_request(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) from public,anon,authenticated;
revoke all on function public.project_stage_item_schedule_commit(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) from public,anon,authenticated;
revoke all on function public.project_stage_item_schedule_receipt_read(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) from public,anon,authenticated;
grant execute on function public.project_stage_item_schedule_commit(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) to authenticated;
grant execute on function public.project_stage_item_schedule_receipt_read(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) to authenticated;

comment on function public.project_stage_item_schedule_commit(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) is
 'Atomically records the originating actor/submission and exact canonical planning receipt; an equal duplicate returns its original receipt without another write.';
comment on function public.project_stage_item_schedule_receipt_read(uuid,uuid,uuid,text,integer,text,date,date,text,integer,uuid) is
 'Read-only originating-actor receipt lookup under current project read access; NULL means unknown and never authorizes replay.';
