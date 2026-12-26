-- Ordering delegation and homeowner-to-supplier cash evidence retain exact
-- actor/submission receipts. They never create a company receipt or expense.
begin;
create table private.project_material_authority_receipts (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,operation text not null check(operation in ('material_order_permission','material_homeowner_cash')),
 request jsonb not null check(jsonb_typeof(request)='object'),receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
create index project_material_authority_receipts_project_idx
 on private.project_material_authority_receipts(organization_id,project_id,operation,completed_at);
alter table private.project_material_authority_receipts enable row level security;
alter table private.project_material_authority_receipts force row level security;
revoke all on private.project_material_authority_receipts from public,anon,authenticated;
create policy deny_direct_material_authority on private.project_material_authority_receipts
 as restrictive for all to anon,authenticated using(false) with check(false);

create function private.project_material_authority_receipt_immutable()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id)
  then raise exception 'The original procurement receipt is retained' using errcode='40001';end if;
  return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or (to_jsonb(new)-array['receipt','completed_at']) is distinct from (to_jsonb(old)-array['receipt','completed_at'])
 then raise exception 'The original procurement receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger material_authority_receipt_immutable before update or delete on private.project_material_authority_receipts
 for each row execute function private.project_material_authority_receipt_immutable();

-- Existing project lifecycle revisions cover site-team/construction-role ABA.
-- Settings generations already cover membership, permissions, entitlement and
-- profile/catalog changes under their canonical global/organization locks.
create function private.project_material_authority_target(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare context text;revision bigint=private.project_stage_lifecycle_version(p_org,p_project,null)+
 (select count(*) from private.project_material_authority_receipts where organization_id=p_org and project_id=p_project
  and operation='material_order_permission' and completed_at is not null);
begin
 select p.generation::text||':'||md5(jsonb_build_array(p.version,s.generation,s.version,b.generation,b.version,
   c.source,c.version,g.marker,revision)::text) into context
 from private.project_marketplace_request_epochs p
 join private.project_marketplace_request_epochs b on b.kind='organization' and b.entity_id=p_org
 left join private.project_marketplace_request_epochs s on s.kind='site' and s.entity_id=p_project
 join private.company_settings_sources c on c.organization_id=p_org and c.section='company'
 cross join private.company_settings_global g
 where p.kind='project' and p.entity_id=p_project and g.id;
 if context is null or revision>2147483647 then raise exception 'Current procurement authority generation unavailable' using errcode='40001';end if;
 return jsonb_build_object('context',context,'version',revision);
end$$;

create function private.project_material_authority_lock(p_org uuid,p_project uuid,p_material uuid default null,p_order uuid default null)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current procurement authority generation unavailable' using errcode='40001';end if;
 -- Seller decisions own their order before material/project side effects.
 if p_order is not null then
  perform 1 from private.marketplace_orders o where o.id=p_order and o.buyer_organization_id=p_org
   and exists(select 1 from private.site_material_needs n where n.organization_id=p_org and n.project_id=p_project
    and n.id=p_material and n.marketplace_order_id=o.id) for share;
 end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project procurement unavailable' using errcode='42501';end if;
 perform 1 from public.organizations where id=p_org for share;
 perform private.project_material_transition_scope(p_org,p_project);
end$$;

create function public.project_material_order_permission_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare members jsonb='[]';target jsonb;source jsonb=null;can_submit boolean;count_members integer;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 can_submit=coalesce(private.site_is_manager(p_org,p_project),false);
 if can_submit then
  -- Match the canonical writer's active site-role precedence and fallback. An
  -- existing inactive site row keeps its original role when it is reactivated.
  with candidates as (
   select m.user_id,coalesce(nullif(btrim(pr.full_name),''),left(m.user_id::text,8)) label,
    coalesce(t.role,r.role) role,coalesce(t.active and t.can_order_materials,false) can_order,
    case when coalesce(t.active,false) then t.role else r.role end eligibility
   from public.organization_memberships m join public.profiles pr on pr.id=m.user_id and pr.status='active'
   left join private.site_team t on t.organization_id=m.organization_id and t.project_id=p_project and t.user_id=m.user_id
   left join lateral (
    select case when x.role='procurement' then 'procurement' else 'site_engineer' end role
    from private.construction_project_roles x where x.organization_id=p_org and x.project_id=p_project and x.user_id=m.user_id
     and x.active and x.role in ('site_engineer','project_manager','procurement','supervisor')
    order by case when x.role='procurement' then 0 else 1 end,x.id limit 1
   ) r on true
   where m.organization_id=p_org and m.status='active'
  )
  select count(*),coalesce(jsonb_agg(jsonb_build_object('userId',user_id,'label',label,'role',role,'canOrder',can_order) order by user_id),'[]')
   into count_members,members from (select * from candidates
    where eligibility in ('manager','site_engineer','procurement') order by user_id limit 251) eligible;
  if count_members>250 then
   return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
    'source',null,'members','[]'::jsonb,'reason','The complete eligible ordering team could not be confirmed.');
  end if;
  target=private.project_material_authority_target(p_org,p_project);
  target=jsonb_set(target,'{context}',to_jsonb(split_part(target->>'context',':',1)||':'||md5(jsonb_build_array(target,members)::text)));
  source=target||jsonb_build_object('submit',count_members>0 and (target->>'version')::bigint<=2147483646,
   'blockers',case when count_members=0 then '["Assign an active eligible site role before changing ordering authority."]'::jsonb
    when (target->>'version')::bigint>2147483646 then '["This project source cannot accept another revision."]'::jsonb else '[]'::jsonb end,
   'currentValues',jsonb_build_object('user_id','','allowed','true'));
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,'can_submit',can_submit,
  'source',source,'members',members,'reason',null);
end$$;

create function private.project_material_order_permission_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or not(p_target ?& array['context','version']) or p_target-array['context','version']<>'{}'
  or not(p_values ?& array['user_id','allowed']) or p_values-array['user_id','allowed']<>'{}'
  or jsonb_typeof(p_target->'context') is distinct from 'string'
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_target->'version') is distinct from 'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$'
  or (p_target->>'version')::bigint>2147483646
  or jsonb_typeof(p_values->'user_id') is distinct from 'string' or (p_values->>'user_id')!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or jsonb_typeof(p_values->'allowed') is distinct from 'string' or p_values->>'allowed' not in ('true','false')
 then raise exception 'Invalid original ordering delegation' using errcode='22023';end if;
 return jsonb_build_object('operation','material_order_permission','projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;

create function private.project_material_cash_source(p_org uuid,p_project uuid,p_material uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare material private.site_material_needs;source jsonb;authority jsonb;target jsonb;
begin
 select * into material from private.site_material_needs where organization_id=p_org and project_id=p_project and id=p_material;
 if not found or material.homeowner_paid_amount is not null or material.status not in ('ordered','received')
  or material.source not in ('outside','marketplace') or length(btrim(material.vendor_reference))<3 then return null;end if;
 source=private.project_material_transition_source(p_org,p_project,p_material);
 if source is null or (material.source='marketplace' and source->>'marketplaceStatus' is distinct from 'accepted') then return null;end if;
 authority=private.project_material_authority_target(p_org,p_project);
 target=source-array['actions','blockers','currentValues'];
 target=jsonb_set(target,'{context}',to_jsonb(split_part(target->>'context',':',1)||':'||md5(jsonb_build_array(target->>'context',authority)::text)));
 return target||jsonb_build_object('submit',(target->>'version')::bigint<=2147483600,
  'blockers',case when (target->>'version')::bigint>2147483600 then '["This material source cannot accept another revision."]'::jsonb else '[]'::jsonb end,
  'currentValues',jsonb_build_object('supplier','','amount','','paid_date','','reference','','note',''));
end$$;
create function public.project_material_cash_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare visible jsonb;sources jsonb='[]';source jsonb;entry record;can_submit boolean;today date=(now() at time zone 'Asia/Kolkata')::date;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 can_submit=coalesce(private.project_material_can_order(p_org,p_project),false);
 if can_submit then
  visible=public.project_site_read(p_org,p_project)->'materials';
  if jsonb_typeof(visible) is distinct from 'array' or jsonb_array_length(visible)>250
   or (select count(distinct x->>'id') from jsonb_array_elements(visible) x)<>jsonb_array_length(visible)
   or (select count(*) from private.site_material_needs n where n.organization_id=p_org and n.project_id=p_project
    and exists(select 1 from jsonb_array_elements(visible) x where x->>'id'=n.id::text))<>jsonb_array_length(visible)
  then return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
   'sources','[]'::jsonb,'policy',null,'reason','The complete visible material inventory could not be confirmed.');end if;
  for entry in select n.id from private.site_material_needs n where n.organization_id=p_org and n.project_id=p_project
   and exists(select 1 from jsonb_array_elements(visible) x where x->>'id'=n.id::text) order by n.id loop
   source=private.project_material_cash_source(p_org,p_project,entry.id);
   if source is not null then sources=sources||jsonb_build_array(source);end if;
  end loop;
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,'can_submit',can_submit,
  'sources',sources,'policy',jsonb_build_object('today',to_char(today,'YYYY-MM-DD'),'maxDate',to_char(today,'YYYY-MM-DD')),'reason',null);
end$$;

create function private.project_material_cash_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare key text;value text;day date;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or octet_length(p_target::text)>20000 or octet_length(p_values::text)>131072
  or not(p_target ?& array['materialId','item','quantity','unit','context','version','status','source','reference','deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus'])
  or p_target-array['materialId','item','quantity','unit','context','version','status','source','reference','deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus']<>'{}'
  or not(p_values ?& array['supplier','amount','paid_date','reference','note']) or p_values-array['supplier','amount','paid_date','reference','note']<>'{}'
 then raise exception 'Invalid original cash source or raw form' using errcode='22023';end if;
 foreach key in array array['materialId','item','quantity','unit','context','status','source','reference'] loop
  if jsonb_typeof(p_target->key) is distinct from 'string' then raise exception 'Invalid cash source text' using errcode='22023';end if;
 end loop;
 if (p_target->>'materialId')!~pattern or private.project_stage_field_utf16(p_target->>'item')>2000
  or length(btrim(p_target->>'item')) not between 2 and 200
  or (p_target->>'quantity')!~'^(0|[1-9][0-9]*)\.[0-9]{3}$' or (p_target->>'quantity')::numeric<=0 or (p_target->>'quantity')::numeric>100000000
  or p_target->>'unit' not in ('bags','kg','tonnes','litres','nos','sqft','sqm','cft','cum','yards','metres','feet')
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_target->'version')<>'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483600
  or p_target->>'status' not in ('ordered','received') or p_target->>'source' not in ('marketplace','outside')
  or length(p_target->>'reference')>500 or length(btrim(p_target->>'reference'))<3
 then raise exception 'Invalid exact unpaid material identity' using errcode='22023';end if;
 foreach key in array array['deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus'] loop
  if jsonb_typeof(p_target->key) not in ('null','string') then raise exception 'Invalid original material state value' using errcode='22023';end if;
 end loop;
 if p_target->'deliveryDate'<>'null'::jsonb then
  value=p_target->>'deliveryDate';if value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' then raise exception 'Invalid original delivery date' using errcode='22023';end if;
  begin day=value::date;exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid original delivery date' using errcode='22023';end;
  if not isfinite(day) or to_char(day,'YYYY-MM-DD')<>value then raise exception 'Invalid original delivery date' using errcode='22023';end if;
 end if;
 if (p_target->'deliveryWindow'<>'null'::jsonb and p_target->>'deliveryWindow' not in ('morning','afternoon','evening','anytime'))
  or (p_target->'orderAmount'<>'null'::jsonb and ((p_target->>'orderAmount')!~'^(0|[1-9][0-9]*)\.[0-9]{2}$' or (p_target->>'orderAmount')::numeric>100000000))
  or (p_target->'receivedQuantity'<>'null'::jsonb and ((p_target->>'receivedQuantity')!~'^(0|[1-9][0-9]*)\.[0-9]{3}$' or (p_target->>'receivedQuantity')::numeric<=0 or (p_target->>'receivedQuantity')::numeric>99999999999.999))
  or (p_target->'decisionNote'<>'null'::jsonb and length(p_target->>'decisionNote') not between 3 and 1000)
  or (p_target->'marketplaceOrderId'<>'null'::jsonb and (p_target->>'marketplaceOrderId')!~pattern)
  or (p_target->'marketplaceStatus'<>'null'::jsonb and p_target->>'marketplaceStatus' not in ('requested','accepted','rejected'))
  or (p_target->>'source'='marketplace' and (p_target->'marketplaceOrderId'='null'::jsonb or p_target->>'marketplaceStatus' is distinct from 'accepted'))
 then raise exception 'Invalid original confirmed material state' using errcode='22023';end if;
 foreach key in array array['supplier','amount','paid_date','reference','note'] loop
  if jsonb_typeof(p_values->key)<>'string' or private.project_stage_field_utf16(p_values->>key)>(case when key in ('amount','paid_date') then 128 else 16000 end)
  then raise exception 'Invalid original cash form text' using errcode='22023';end if;
 end loop;
 perform private.project_material_transition_number(p_values->>'amount',2,false);
 if private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'supplier')) not between 2 and 200
  or private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'reference'))>200
  or private.project_stage_field_utf16(private.project_stage_field_trim(p_values->>'note')) not between 3 and 1500
 then raise exception 'Enter a valid supplier, reference and cash evidence note' using errcode='22023';end if;
 value=p_values->>'paid_date';
 if value!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' then raise exception 'Invalid original cash date' using errcode='22023';end if;
 begin day=value::date;exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid original cash date' using errcode='22023';end;
 if not isfinite(day) or to_char(day,'YYYY-MM-DD')<>value then raise exception 'Invalid original cash date' using errcode='22023';end if;
 return jsonb_build_object('operation','material_homeowner_cash','projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;

create function private.project_material_authority_receipt_read(p_org uuid,p_project uuid,p_request jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare stored private.project_material_authority_receipts;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 select * into stored from private.project_material_authority_receipts
  where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.request is distinct from p_request
 then raise exception 'This submission belongs to another original procurement command' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function public.project_material_order_permission_receipt_read(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select private.project_material_authority_receipt_read(p_org,p_project,
  private.project_material_order_permission_input(p_project,p_target,p_values,p_submission),p_submission)
$$;
create function public.project_material_cash_receipt_read(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select private.project_material_authority_receipt_read(p_org,p_project,
  private.project_material_cash_input(p_project,p_target,p_values,p_submission),p_submission)
$$;

create function public.project_material_order_permission_commit(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
<<permission_commit>>
declare actor uuid=auth.uid();wanted jsonb;prior jsonb;stored private.project_material_authority_receipts;
 context jsonb;source jsonb;member jsonb;result jsonb;receipt jsonb;accepted jsonb;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 wanted=private.project_material_order_permission_input(p_project,p_target,p_values,p_submission);
 prior=private.project_material_authority_receipt_read(p_org,p_project,wanted,p_submission);
 if prior is not null then return prior;end if;
 perform private.project_material_authority_lock(p_org,p_project);
 insert into private.project_material_authority_receipts(organization_id,actor_id,submission_id,project_id,operation,request)
  values(p_org,actor,p_submission,p_project,'material_order_permission',wanted) on conflict do nothing;
 select * into strict stored from private.project_material_authority_receipts
  where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to another original procurement command' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 context=public.project_material_order_permission_context(p_org,p_project);source=context->'source';
 select x into member from jsonb_array_elements(context->'members') x where (x->>'userId')::uuid=(p_values->>'user_id')::uuid;
 if context->'complete'<>'true'::jsonb or context->'can_submit'<>'true'::jsonb or source->'submit' is distinct from 'true'::jsonb
  or (source-array['submit','blockers','currentValues']) is distinct from p_target or member is null
 then raise exception 'Ordering authority or the eligible team changed. Review the original saved command' using errcode='40001';end if;
 accepted=public.project_material_permission_set(p_org,p_project,(p_values->>'user_id')::uuid,(p_values->>'allowed')::boolean);
 if accepted->'saved' is distinct from 'true'::jsonb or not exists(select 1 from private.site_team t
  where t.organization_id=p_org and t.project_id=p_project and t.user_id=(p_values->>'user_id')::uuid and t.active
   and t.role=member->>'role' and t.can_order_materials=(p_values->>'allowed')::boolean)
 then raise exception 'The canonical ordering grant did not match its exact command' using errcode='40001';end if;
 result=jsonb_build_object('userId',p_values->>'user_id','allowed',(p_values->>'allowed')::boolean);
 receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'submission_id',p_submission,'target',p_target,'values',p_values,'result',result);
 update private.project_material_authority_receipts r set receipt=permission_commit.receipt,completed_at=now()
  where r.organization_id=p_org and r.actor_id=actor and r.submission_id=p_submission;
 return receipt;
end$$;

create function public.project_material_cash_commit(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
<<cash_commit>>
declare actor uuid=auth.uid();wanted jsonb;prior jsonb;stored private.project_material_authority_receipts;context jsonb;source jsonb;
 material_id uuid;result jsonb;receipt jsonb;accepted jsonb;amount numeric;supplier text;reference text;note text;material private.site_material_needs;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 wanted=private.project_material_cash_input(p_project,p_target,p_values,p_submission);
 prior=private.project_material_authority_receipt_read(p_org,p_project,wanted,p_submission);
 if prior is not null then return prior;end if;
 material_id=(p_target->>'materialId')::uuid;
 perform private.project_material_authority_lock(p_org,p_project,material_id,(p_target->>'marketplaceOrderId')::uuid);
 insert into private.project_material_authority_receipts(organization_id,actor_id,submission_id,project_id,operation,request)
  values(p_org,actor,p_submission,p_project,'material_homeowner_cash',wanted) on conflict do nothing;
 select * into strict stored from private.project_material_authority_receipts
  where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted
 then raise exception 'This submission belongs to another original procurement command' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 perform 1 from private.site_state where organization_id=p_org and project_id=p_project for share;
 perform 1 from private.site_material_needs where organization_id=p_org and project_id=p_project and id=material_id for update;
 if not found then raise exception 'The original material source is unavailable' using errcode='40001';end if;
 context=public.project_material_cash_context(p_org,p_project);
 select x into source from jsonb_array_elements(context->'sources') x where (x-array['submit','blockers','currentValues'])=p_target;
 if context->'complete'<>'true'::jsonb or context->'can_submit'<>'true'::jsonb or source->'submit' is distinct from 'true'::jsonb
 then raise exception 'Ordering authority or unpaid material changed. Review the original saved cash evidence' using errcode='40001';end if;
 amount=private.project_material_transition_number(p_values->>'amount',2,false);
 supplier=private.project_stage_field_trim(p_values->>'supplier');reference=private.project_stage_field_trim(p_values->>'reference');note=private.project_stage_field_trim(p_values->>'note');
 accepted=public.project_material_homeowner_cash_paid(p_org,p_project,material_id,amount,(p_values->>'paid_date')::date,supplier,reference,note);
 select * into strict material from private.site_material_needs where organization_id=p_org and project_id=p_project and id=material_id;
 if accepted->'saved' is distinct from 'true'::jsonb or accepted->'already_recorded' is distinct from 'false'::jsonb
  or material.homeowner_paid_amount is distinct from amount or material.homeowner_paid_date is distinct from (p_values->>'paid_date')::date
  or material.homeowner_paid_by is distinct from actor or material.homeowner_paid_method is distinct from 'cash'
  or material.homeowner_paid_to is distinct from supplier or material.homeowner_paid_reference is distinct from reference or material.homeowner_paid_note is distinct from note
 then raise exception 'The canonical direct cash evidence did not match its exact command' using errcode='40001';end if;
 result=jsonb_build_object('method','cash','amount',material.homeowner_paid_amount::text,'paidDate',to_char(material.homeowner_paid_date,'YYYY-MM-DD'),
  'supplier',material.homeowner_paid_to,'reference',material.homeowner_paid_reference,'note',material.homeowner_paid_note);
 receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'material_id',material_id,'submission_id',p_submission,'target',p_target,'values',p_values,'result',result);
 update private.project_material_authority_receipts r set receipt=cash_commit.receipt,completed_at=now()
  where r.organization_id=p_org and r.actor_id=actor and r.submission_id=p_submission;
 return receipt;
end$$;

-- Preserve legacy writers and their business rules, while putting them in the
-- same lock order and rechecking authority after any wait. Their ordinary row
-- triggers already invalidate the lifecycle/material generations atomically.
do $patch$
declare definition text=pg_get_functiondef('public.project_material_permission_set(uuid,uuid,uuid,boolean)'::regprocedure);
 original text=$old$begin
 if not private.site_is_manager(p_org,p_project) then$old$;
 replacement text=$new$begin
 perform private.project_material_authority_lock(p_org,p_project);
 if not private.site_is_manager(p_org,p_project) then$new$;
 result_marker text=$old$ return jsonb_build_object('saved',true);$old$;
 result_revision text=$new$ -- An accepted no-op is still a new reviewed delegation event. Row
 -- triggers skip unchanged assignments, so explicitly invalidate that review.
 insert into private.project_stage_lifecycle_changes(organization_id,project_id,stage_id)
 values(p_org,p_project,null);
 return jsonb_build_object('saved',true);$new$;
begin
 if position(original in definition)=0 or position(result_marker in definition)=0
 then raise exception 'Unexpected canonical ordering permission writer';end if;
 execute replace(replace(definition,original,replacement),result_marker,result_revision);
end$patch$;
do $patch$
declare definition text=pg_get_functiondef('public.project_material_homeowner_cash_paid(uuid,uuid,uuid,numeric,date,text,text,text)'::regprocedure);
 original text=$old$  v_hash text;
BEGIN
  IF NOT private.project_material_can_order(p_org, p_project) THEN$old$;
 replacement text=$new$  v_hash text;
  v_locked_order uuid;
BEGIN
  SELECT marketplace_order_id INTO v_locked_order FROM private.site_material_needs
   WHERE organization_id=p_org AND project_id=p_project AND id=p_material;
  PERFORM private.project_material_authority_lock(p_org,p_project,p_material,v_locked_order);
  IF NOT private.project_material_can_order(p_org, p_project) THEN$new$;
 marker text=$old$  IF v_material.status NOT IN ('ordered', 'received')$old$;
 check_order text=$new$  IF v_material.marketplace_order_id IS DISTINCT FROM v_locked_order THEN
    RAISE EXCEPTION 'The material supplier source changed' USING errcode='40001';
  END IF;
  IF v_material.status NOT IN ('ordered', 'received')$new$;
begin
 if position(original in definition)=0 or position(marker in definition)=0 then raise exception 'Unexpected canonical homeowner cash writer';end if;
 execute replace(replace(definition,original,replacement),marker,check_order);
end$patch$;

-- The existing material register already exposes the linked order status and
-- total. Include its exact identity so independent workspace reads can verify
-- the same supplier order before offering a retained cash command.
do $material_read$
declare definition text=pg_get_functiondef('public.project_material_access_read(uuid,uuid)'::regprocedure);
 marker text=$old$        'marketplace_total',$old$;
 replacement text=$new$        'marketplace_order_id', n.marketplace_order_id,
        'marketplace_total',$new$;
begin
 if position(replacement in definition)>0 then return;end if;
 if position(marker in definition)=0 then raise exception 'Unexpected canonical material logistics read';end if;
 execute replace(definition,marker,replacement);
end$material_read$;

-- These existing authority generations now form part of project projections.
do $feed$
declare item record;
begin
 for item in select * from (values ('private.company_settings_global'::regclass,'global'),('private.company_settings_sources'::regclass,'tenant'),
  ('private.project_material_authority_receipts'::regclass,'project')) x(tab,mode) loop
  if not exists(select 1 from private.mobile_project_feed_dependencies where relation=item.tab) then
   insert into private.mobile_project_feed_dependencies(relation,mode) values(item.tab,item.mode);
   execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(%L)',item.tab,item.mode);
   execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',item.tab);
  end if;
 end loop;
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
create trigger material_authority_reset before truncate on private.project_material_authority_receipts
 for each statement execute function private.company_settings_global_changed();

revoke all on function private.project_material_authority_receipt_immutable(),private.project_material_authority_target(uuid,uuid),
 private.project_material_authority_lock(uuid,uuid,uuid,uuid),private.project_material_order_permission_input(uuid,jsonb,jsonb,uuid),
 private.project_material_cash_source(uuid,uuid,uuid),private.project_material_cash_input(uuid,jsonb,jsonb,uuid),
 private.project_material_authority_receipt_read(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
revoke all on function public.project_material_order_permission_context(uuid,uuid),public.project_material_cash_context(uuid,uuid),
 public.project_material_order_permission_receipt_read(uuid,uuid,jsonb,jsonb,uuid),public.project_material_cash_receipt_read(uuid,uuid,jsonb,jsonb,uuid),
 public.project_material_order_permission_commit(uuid,uuid,jsonb,jsonb,uuid),public.project_material_cash_commit(uuid,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.project_material_order_permission_context(uuid,uuid),public.project_material_cash_context(uuid,uuid),
 public.project_material_order_permission_receipt_read(uuid,uuid,jsonb,jsonb,uuid),public.project_material_cash_receipt_read(uuid,uuid,jsonb,jsonb,uuid),
 public.project_material_order_permission_commit(uuid,uuid,jsonb,jsonb,uuid),public.project_material_cash_commit(uuid,uuid,jsonb,jsonb,uuid) to authenticated;
do $reset$
declare targets regclass[];entries text;
begin
 targets=private.test_reset_targets()||array['private.project_material_authority_receipts'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(targets) with ordinality t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$reset$;
commit;
