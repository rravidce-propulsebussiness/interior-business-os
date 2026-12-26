-- Preserve one exact material decision/delivery command and its original receipt.
-- Existing site procurement writers remain authoritative; related details commit
-- in their same transaction instead of following an already accepted transition.
begin;
create table private.project_material_transition_order_epochs (
 order_id uuid primary key references private.marketplace_orders(id) on delete cascade,
 generation uuid not null default gen_random_uuid(),version bigint not null default 0 check(version>=0)
);
create table private.project_material_transition_receipts (
 organization_id uuid not null,actor_id uuid not null references public.profiles(id),submission_id uuid not null,
 project_id uuid not null,request jsonb not null check(jsonb_typeof(request)='object'),receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
do $migration$
declare item text;
begin
 foreach item in array array['project_material_transition_order_epochs','project_material_transition_receipts'] loop
  execute format('alter table private.%I enable row level security',item);
  execute format('alter table private.%I force row level security',item);
  execute format('revoke all on private.%I from public,anon,authenticated',item);
  execute format('create policy deny_direct_material_transition on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',item);
 end loop;
end$migration$;
create function private.project_material_transition_order_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  insert into private.project_material_transition_order_epochs(order_id) values(new.id);
 elsif new.id is distinct from old.id then
  raise exception 'A retained supplier order identity cannot be reparented' using errcode='40001';
 elsif to_jsonb(new) is distinct from to_jsonb(old) then
  update private.project_material_transition_order_epochs set version=version+1 where order_id=new.id;
  if not found then raise exception 'Material supplier generation unavailable' using errcode='40001';end if;
 end if;
 return new;
end$$;
create trigger material_transition_order_changed after insert or update on private.marketplace_orders
 for each row execute function private.project_material_transition_order_changed();
-- This generation is part of the projected source, so its own rotations and
-- retirement must invalidate readers too, including administrative repairs.
alter table private.mobile_project_feed_dependencies drop constraint mobile_project_feed_dependencies_mode_check;
alter table private.mobile_project_feed_dependencies add constraint mobile_project_feed_dependencies_mode_check
 check(mode in ('project','projects','tenant','buyer','global','marketplace_epoch','material_order_epoch'));
do $feed_patch$
declare definition text=pg_get_functiondef('private.mobile_project_feed_changed()'::regprocedure);
 original text=$old$    elsif v_mode='marketplace_epoch' then$old$;
 replacement text=$new$    elsif v_mode='material_order_epoch' then
      select buyer_organization_id into v_org from private.marketplace_orders where id=(r->>'order_id')::uuid;
      if v_org is null then perform private.mobile_project_feed_enqueue('global');continue;end if;
    elsif v_mode='marketplace_epoch' then$new$;
begin
 if position(original in definition)=0 then raise exception 'Unexpected project feed source resolver';end if;
 execute replace(definition,original,replacement);
end$feed_patch$;
insert into private.mobile_project_feed_dependencies(relation,mode)
 values('private.project_material_transition_order_epochs'::regclass,'material_order_epoch');
create trigger mobile_project_feed_changed after insert or update or delete on private.project_material_transition_order_epochs
 for each row execute function private.mobile_project_feed_changed('material_order_epoch');
create trigger mobile_project_feed_truncated after truncate on private.project_material_transition_order_epochs
 for each statement execute function private.mobile_project_feed_truncated();
insert into private.project_material_transition_order_epochs(order_id) select id from private.marketplace_orders;
-- The projection now includes a new retained material source family, including
-- projects with no linked supplier order yet. Existing cursors must refresh.
select private.mobile_project_feed_enqueue('global');

create function private.project_material_transition_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Current project material access unavailable' using errcode='42501';end if;
end$$;
create function private.project_material_transition_state(p_org uuid,p_project uuid,p_material uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('status',n.status,'source',n.source,'reference',n.vendor_reference,
  'deliveryDate',to_char(n.expected_delivery_date,'YYYY-MM-DD'),'deliveryWindow',n.expected_delivery_window,
  'orderAmount',n.order_amount::text,'receivedQuantity',n.received_quantity::text,'decisionNote',n.decision_note,
  'marketplaceOrderId',n.marketplace_order_id,'marketplaceStatus',o.status)
 from private.site_material_needs n left join private.marketplace_orders o on o.id=n.marketplace_order_id and o.buyer_organization_id=p_org
 where n.organization_id=p_org and n.project_id=p_project and n.id=p_material
$$;
create function private.project_material_transition_source(p_org uuid,p_project uuid,p_material uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare n private.site_material_needs;state jsonb;target jsonb;seed jsonb;actions jsonb='[]';blocks jsonb='[]';
 phase text;can_approve boolean;can_order boolean;can_receive boolean;context text;revision bigint;
begin
 select * into n from private.site_material_needs where organization_id=p_org and project_id=p_project and id=p_material;
 if not found then return null;end if;
 state=private.project_material_transition_state(p_org,p_project,p_material);
 select m.generation::text||':'||md5(jsonb_build_array(p.generation,p.version,s.generation,s.version,b.generation,b.version,o.generation,o.version)::text),m.version into context,revision
  from private.project_marketplace_request_epochs m
  join private.project_marketplace_request_epochs p on p.kind='project' and p.entity_id=p_project
  join private.project_marketplace_request_epochs s on s.kind='site' and s.entity_id=p_project
  join private.project_marketplace_request_epochs b on b.kind='organization' and b.entity_id=p_org
  left join private.project_material_transition_order_epochs o on o.order_id=n.marketplace_order_id
  where m.kind='material' and m.entity_id=p_material;
 if context is null or revision>2147483647 or (n.marketplace_order_id is not null and (not exists(select 1 from private.project_material_transition_order_epochs where order_id=n.marketplace_order_id) or not exists(select 1 from private.marketplace_orders where id=n.marketplace_order_id and buyer_organization_id=p_org)))
 then raise exception 'Current material generation unavailable' using errcode='40001';end if;
 select stage into phase from private.site_state where organization_id=p_org and project_id=p_project;
 can_approve=coalesce(private.site_allowed(p_org,p_project,array['manager','procurement']),false);
 can_order=coalesce(private.project_material_can_order(p_org,p_project),false);
 can_receive=coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer','procurement']),false) or can_order;
 if revision>2147483600 then blocks=jsonb_build_array('This material source cannot accept another revision.');
 else
  if phase='execution' then
   if n.status='requested' and can_approve then actions=actions||'["approve","reject"]'::jsonb;end if;
   if n.status='approved' and can_order and not (n.marketplace_order_id is not null and state->>'marketplaceStatus' in ('requested','accepted')) then actions=actions||'"place_outside_order"'::jsonb;end if;
   if n.status='ordered' and can_order then actions=actions||'"update_eta"'::jsonb;end if;
   if n.status='ordered' and can_receive then actions=actions||'"confirm_received"'::jsonb;end if;
  else blocks=blocks||'"Physical project execution must be active for material decisions and delivery."'::jsonb;end if;
  -- The mounted order-amount form applies only outside the supplier price snapshot.
  if n.status in ('ordered','received') and can_receive and n.marketplace_order_id is null then actions=actions||'"order_amount"'::jsonb;end if;
 end if;
 if n.marketplace_order_id is not null and state->>'marketplaceStatus'='requested' then blocks=blocks||'"An existing supplier request awaits its own decision."'::jsonb;end if;
 target=state||jsonb_build_object('materialId',n.id,'item',n.item,'quantity',n.quantity::text,'unit',n.unit,'context',context,'version',revision);
 seed=jsonb_build_object('action','','decision_note',coalesce(n.decision_note,''),'reference',n.vendor_reference,
  'delivery_date',coalesce(to_char(n.expected_delivery_date,'YYYY-MM-DD'),''),'delivery_window',coalesce(n.expected_delivery_window,'evening'),
  'order_amount',coalesce(n.order_amount::text,''),'received_quantity','');
 return target||jsonb_build_object('actions',actions,'blockers',blocks,'currentValues',seed);
end$$;
create function public.project_material_transition_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare visible jsonb;source jsonb;sources jsonb='[]';row record;can_submit boolean;today date=(now() at time zone 'Asia/Kolkata')::date;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 can_submit=coalesce(private.site_allowed(p_org,p_project,array['manager','site_engineer','procurement']),false) or coalesce(private.project_material_can_order(p_org,p_project),false);
 if can_submit then
  visible=public.project_site_read(p_org,p_project)->'materials';
  if jsonb_typeof(visible) is distinct from 'array' or jsonb_array_length(visible)>250 or (select count(distinct x->>'id') from jsonb_array_elements(visible) x)<>jsonb_array_length(visible)
  then return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,'sources','[]'::jsonb,'policy',null,'reason','The complete visible material inventory could not be confirmed.');end if;
  for row in select n.id from private.site_material_needs n where n.organization_id=p_org and n.project_id=p_project and exists(select 1 from jsonb_array_elements(visible) x where x->>'id'=n.id::text) order by n.id loop
   source=private.project_material_transition_source(p_org,p_project,row.id);if source is null then raise exception 'Current material source unavailable' using errcode='40001';end if;
   sources=sources||jsonb_build_array(source);
  end loop;
  if jsonb_array_length(sources)<>jsonb_array_length(visible) then raise exception 'Current material source inventory changed' using errcode='40001';end if;
 end if;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,'can_submit',can_submit,'sources',sources,
  'policy',jsonb_build_object('today',to_char(today,'YYYY-MM-DD'),'minDate',to_char(today,'YYYY-MM-DD'),'maxDate',to_char(today+365,'YYYY-MM-DD')),'reason',null);
end$$;

create function private.project_material_transition_number(p_raw text,p_places integer,p_zero boolean)
returns numeric language plpgsql immutable security definer set search_path='' as $$
declare value text=private.project_stage_field_trim(p_raw);number numeric;
begin
 if p_places not in (2,3) or value !~ ('^[0-9]+(\.[0-9]{1,'||p_places||'})?$') then raise exception 'Enter an exact material amount or quantity' using errcode='22023';end if;
 number=value::numeric;
 if number>100000000 or number<0 or (not p_zero and number=0) then raise exception 'Material amount or quantity is out of range' using errcode='22023';end if;
 return number;
end$$;
create function private.project_material_transition_payload(p_target jsonb,p_values jsonb)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare action text=p_values->>'action';note text=private.project_stage_field_trim(p_values->>'decision_note');
 reference text=private.project_stage_field_trim(p_values->>'reference');value text;day date;result jsonb='{}';
begin
 if action in ('approve','reject') then
  if p_target->>'status'<>'requested' or (note<>'' and private.project_stage_field_utf16(note) not between 3 and 1000) then raise exception 'Review the material decision and its reason' using errcode='22023';end if;
  return jsonb_build_object('status',case action when 'approve' then 'approved' else 'rejected' end,'decisionNote',nullif(note,''));
 elsif action='place_outside_order' then
  if p_target->>'status'<>'approved' or (p_target->'marketplaceOrderId'<>'null'::jsonb and p_target->>'marketplaceStatus' in ('requested','accepted'))
   or private.project_stage_field_utf16(reference) not between 3 and 500 then raise exception 'Approve material and record the original outside supplier reference' using errcode='22023';end if;
  result=jsonb_build_object('reference',reference);
  value=private.project_stage_field_trim(p_values->>'order_amount');
  if value<>'' then result=result||jsonb_build_object('orderAmount',private.project_material_transition_number(value,2,true)::numeric(14,2)::text);end if;
 elsif action='update_eta' then
  if p_target->>'status'<>'ordered' then raise exception 'Only ordered materials have an ETA' using errcode='22023';end if;
 elsif action='confirm_received' then
  if p_target->>'status'<>'ordered' then raise exception 'Only ordered material can be received' using errcode='22023';end if;
  value=private.project_stage_field_trim(p_values->>'received_quantity');
  return case when value='' then '{}'::jsonb else jsonb_build_object('receivedQuantity',private.project_material_transition_number(value,3,false)::numeric(14,3)::text) end;
 elsif action='order_amount' then
  if p_target->>'status' not in ('ordered','received') or p_target->'marketplaceOrderId'<>'null'::jsonb then raise exception 'Outside order amount follows ordering or receipt' using errcode='22023';end if;
  return jsonb_build_object('orderAmount',private.project_material_transition_number(p_values->>'order_amount',2,true)::numeric(14,2)::text);
 else raise exception 'Choose a current material action' using errcode='22023';end if;
 if action in ('place_outside_order','update_eta') then
  value=p_values->>'delivery_date';
  if value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(value,4)='0000' or p_values->>'delivery_window' not in ('morning','afternoon','evening','anytime')
  then raise exception 'Choose an exact expected delivery date and window' using errcode='22023';end if;
  begin day=value::date;exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid expected delivery date' using errcode='22023';end;
  if not isfinite(day) or to_char(day,'YYYY-MM-DD')<>value then raise exception 'Invalid expected delivery date' using errcode='22023';end if;
  result=result||jsonb_build_object('deliveryDate',value,'deliveryWindow',p_values->>'delivery_window');
 end if;
 return result;
end$$;
create function private.project_material_transition_input(p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare key text;value text;day date;pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
 if p_project is null or p_submission is null or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_values) is distinct from 'object'
  or octet_length(p_target::text)>20000 or octet_length(p_values::text)>131072
  or not(p_target ?& array['materialId','item','quantity','unit','context','version','status','source','reference','deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus'])
  or p_target-array['materialId','item','quantity','unit','context','version','status','source','reference','deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus']<>'{}'::jsonb
  or not(p_values ?& array['action','decision_note','reference','delivery_date','delivery_window','order_amount','received_quantity'])
  or p_values-array['action','decision_note','reference','delivery_date','delivery_window','order_amount','received_quantity']<>'{}'::jsonb
 then raise exception 'Invalid original material source or raw form' using errcode='22023';end if;
 foreach key in array array['materialId','item','quantity','unit','context','status','source','reference'] loop
  if jsonb_typeof(p_target->key)<>'string' then raise exception 'Invalid material source text' using errcode='22023';end if;
 end loop;
 if (p_target->>'materialId')!~pattern or private.project_stage_field_utf16(p_target->>'item')>2000 or length(trim(p_target->>'item')) not between 2 and 200
  or (p_target->>'quantity')!~'^(0|[1-9][0-9]*)\.[0-9]{3}$' or (p_target->>'quantity')::numeric<=0 or (p_target->>'quantity')::numeric>100000000
  or p_target->>'unit' not in ('bags','kg','tonnes','litres','nos','sqft','sqm','cft','cum','yards','metres','feet')
  or (p_target->>'context')!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(p_target->'version')<>'number' or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$' or (p_target->>'version')::bigint>2147483600
  or p_target->>'status' not in ('requested','approved','ordered','received','rejected') or p_target->>'source' not in ('undecided','marketplace','outside')
  or length(p_target->>'reference')>500 then raise exception 'Invalid exact material identity' using errcode='22023';end if;
 foreach key in array array['deliveryDate','deliveryWindow','orderAmount','receivedQuantity','decisionNote','marketplaceOrderId','marketplaceStatus'] loop
  if jsonb_typeof(p_target->key) not in ('null','string') then raise exception 'Invalid material state value' using errcode='22023';end if;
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
 then raise exception 'Invalid original material state' using errcode='22023';end if;
 foreach key in array array['action','decision_note','reference','delivery_date','delivery_window','order_amount','received_quantity'] loop
  if jsonb_typeof(p_values->key)<>'string' or private.project_stage_field_utf16(p_values->>key)>(case when key in ('decision_note','reference') then 16000 else 128 end)
  then raise exception 'Invalid original material form text' using errcode='22023';end if;
 end loop;
 perform private.project_material_transition_payload(p_target,p_values);
 return jsonb_build_object('projectId',p_project,'target',p_target,'values',p_values,'submissionId',p_submission);
end$$;

create function private.project_material_transition_receipt_complete_once()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receipt is not null or new.receipt is null or new.completed_at is null
  or (new.organization_id,new.actor_id,new.submission_id,new.project_id,new.request,new.created_at)
   is distinct from (old.organization_id,old.actor_id,old.submission_id,old.project_id,old.request,old.created_at)
 then raise exception 'The original material receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger material_transition_receipt_complete_once before update on private.project_material_transition_receipts
 for each row execute function private.project_material_transition_receipt_complete_once();
create function public.project_material_transition_receipt_read(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_material_transition_receipts;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 wanted=private.project_material_transition_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_material_transition_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted then raise exception 'This submission belongs to another original material command' using errcode='40001';end if;
 return stored.receipt;
end$$;
create function public.project_material_transition_commit(p_org uuid,p_project uuid,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
<<material_commit>>
declare actor uuid=auth.uid();wanted jsonb;stored private.project_material_transition_receipts;context jsonb;source jsonb;
 material_id uuid;action text;payload jsonb;result jsonb;expected jsonb;receipt jsonb;
begin
 perform private.project_material_transition_scope(p_org,p_project);
 wanted=private.project_material_transition_input(p_project,p_target,p_values,p_submission);
 select * into stored from private.project_material_transition_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if found then
  if stored.project_id is distinct from p_project or stored.request is distinct from wanted then raise exception 'This submission belongs to another original material command' using errcode='40001';end if;
  if stored.receipt is not null then return stored.receipt;end if;
 end if;
 material_id=(p_target->>'materialId')::uuid;action=p_values->>'action';payload=private.project_material_transition_payload(p_target,p_values);
 -- Seller decisions lock order then material. Pin a linked order in that same
 -- order before project/source locks. The project still precedes receipt FK locks.
 if p_target->'marketplaceOrderId'<>'null'::jsonb then
  perform 1 from private.marketplace_orders o where o.id=(p_target->>'marketplaceOrderId')::uuid and o.buyer_organization_id=p_org
   and exists(select 1 from private.site_material_needs n where n.organization_id=p_org and n.project_id=p_project and n.id=material_id and n.marketplace_order_id=o.id) for share;
 end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project material access unavailable' using errcode='42501';end if;
 perform private.project_material_transition_scope(p_org,p_project);
 insert into private.project_material_transition_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict do nothing;
 select * into strict stored from private.project_material_transition_receipts where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id is distinct from p_project or stored.request is distinct from wanted then raise exception 'This submission belongs to another original material command' using errcode='40001';end if;
 if stored.receipt is not null then return stored.receipt;end if;
 perform 1 from public.organizations where id=p_org for share;
 perform 1 from private.site_state where organization_id=p_org and project_id=p_project for share;
 perform 1 from private.site_material_needs where organization_id=p_org and project_id=p_project and id=material_id for update;
 if not found then raise exception 'The original material source is unavailable' using errcode='40001';end if;
 context=public.project_material_transition_context(p_org,p_project);
 select x into source from jsonb_array_elements(context->'sources') x where (x-array['actions','blockers','currentValues'])=p_target;
 if context->'complete'<>'true'::jsonb or context->'can_submit'<>'true'::jsonb or source is null or not(source->'actions' ? action)
 then raise exception 'The material source or allowed action changed. Review the original saved command' using errcode='40001';end if;
 expected=p_target-array['materialId','item','quantity','unit','context','version'];
 if action in ('approve','reject') then
  perform public.project_site_command(p_org,p_project,'material_update',jsonb_build_object('id',material_id,'status',payload->>'status','source','undecided','vendor_reference',''));
  expected=expected||jsonb_build_object('status',payload->>'status','source','undecided','reference','');
  if payload->'decisionNote'<>'null'::jsonb then
   perform public.project_material_details_set(p_org,p_project,material_id,null,null,payload->>'decisionNote');
   expected=expected||jsonb_build_object('decisionNote',payload->>'decisionNote');
  end if;
 elsif action in ('place_outside_order','update_eta','confirm_received') then
  perform public.project_material_delivery_command(p_org,p_project,material_id,action,payload->>'reference',(payload->>'deliveryDate')::date,payload->>'deliveryWindow');
  if action='place_outside_order' then expected=expected||jsonb_build_object('status','ordered','source','outside','reference',payload->>'reference','deliveryDate',payload->>'deliveryDate','deliveryWindow',payload->>'deliveryWindow');
  elsif action='update_eta' then expected=expected||jsonb_build_object('deliveryDate',payload->>'deliveryDate','deliveryWindow',payload->>'deliveryWindow');
  else expected=expected||jsonb_build_object('status','received');end if;
  if payload ? 'orderAmount' or payload ? 'receivedQuantity' then
   perform public.project_material_details_set(p_org,p_project,material_id,(payload->>'orderAmount')::numeric,(payload->>'receivedQuantity')::numeric,null);
   expected=expected||(payload-array['reference','deliveryDate','deliveryWindow']);
  end if;
 else
  perform public.project_material_details_set(p_org,p_project,material_id,(payload->>'orderAmount')::numeric,null,null);
  expected=expected||payload;
 end if;
 result=private.project_material_transition_state(p_org,p_project,material_id);
 if result is distinct from expected then raise exception 'The original material result did not match its exact accepted command' using errcode='40001';end if;
 receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'material_id',material_id,'submission_id',p_submission,'target',p_target,'values',p_values,'result',result);
 update private.project_material_transition_receipts r set receipt=material_commit.receipt,completed_at=now()
  where r.organization_id=p_org and r.actor_id=actor and r.submission_id=p_submission;
 return receipt;
end$$;

-- Direct canonical detail callers must acquire the same project-before-material
-- order; otherwise their site-event FK lock can deadlock a retained transaction.
do $patch$
declare definition text=pg_get_functiondef('public.project_material_details_set(uuid,uuid,uuid,numeric,numeric,text)'::regprocedure);
 original text=$old$  SELECT * INTO v_item FROM private.site_material_needs$old$;
 replacement text=$new$  PERFORM 1 FROM public.projects WHERE organization_id=p_org AND id=p_project FOR UPDATE;
  SELECT * INTO v_item FROM private.site_material_needs$new$;
begin
 if position(original in definition)=0 then raise exception 'Unexpected material details writer';end if;
 execute replace(definition,original,replacement);
end$patch$;

-- Delivery policy uses India site dates even when the project's configured
-- timezone differs. Expire only projection completeness at this next boundary;
-- entitlement grants still have their independent deadline.
do $patch$
declare definition text=pg_get_functiondef('private.mobile_project_feed_deadlines(uuid,uuid)'::regprocedure);
 original text=$old$    union all select ((current_date+1)::timestamp at time zone current_setting('TimeZone'))$old$;
 replacement text=$new$    union all select ((current_date+1)::timestamp at time zone current_setting('TimeZone'))
    union all select ((((now() at time zone 'Asia/Kolkata')::date+1)::timestamp) at time zone 'Asia/Kolkata')$new$;
begin
 if position(original in definition)=0 then raise exception 'Unexpected project feed clock boundary';end if;
 execute replace(definition,original,replacement);
end$patch$;

revoke all on function private.project_material_transition_order_changed(),private.project_material_transition_scope(uuid,uuid),
 private.project_material_transition_state(uuid,uuid,uuid),private.project_material_transition_source(uuid,uuid,uuid),
 private.project_material_transition_number(text,integer,boolean),private.project_material_transition_payload(jsonb,jsonb),
 private.project_material_transition_input(uuid,jsonb,jsonb,uuid),private.project_material_transition_receipt_complete_once() from public,anon,authenticated;
revoke all on function public.project_material_transition_context(uuid,uuid),
 public.project_material_transition_receipt_read(uuid,uuid,jsonb,jsonb,uuid),public.project_material_transition_commit(uuid,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.project_material_transition_context(uuid,uuid),
 public.project_material_transition_receipt_read(uuid,uuid,jsonb,jsonb,uuid),public.project_material_transition_commit(uuid,uuid,jsonb,jsonb,uuid) to authenticated;

do $migration$
declare targets regclass[];entries text;
begin
 targets=private.test_reset_targets()||array['private.project_material_transition_receipts'::regclass];
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
 into entries from unnest(targets) with ordinality t(target,ord)
 join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$migration$;
commit;
