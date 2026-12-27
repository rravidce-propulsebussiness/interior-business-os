-- Retained inventory commands append through the existing canonical writer.
-- Scope NULL is real company scope. Selected sparse balance proofs distinguish
-- an observed zero balance from a pair that has never had a movement.
begin;

create table private.operation_stock_global(id boolean primary key default true check(id),marker uuid not null default gen_random_uuid());
insert into private.operation_stock_global(id) values(true);
create table private.operation_stock_company_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,
 kind text not null check(kind in ('authority','actor','document')),id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 nonce text not null default encode(extensions.gen_random_bytes(32),'hex'),
 primary key(organization_id,kind,id)
);
create table private.operation_stock_sources(
 organization_id uuid not null references public.organizations(id) on delete cascade,project_id uuid,
 kind text not null check(kind not in ('authority','actor','document')),id uuid not null,
 generation uuid not null default gen_random_uuid(),version integer not null default 1 check(version>0),
 primary key(organization_id,kind,id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade
);
create table private.operation_stock_pairs(
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.organizations(id) on delete cascade,
 lot_id uuid not null,location_id uuid not null,generation uuid not null default gen_random_uuid(),
 version integer not null default 1 check(version>0),unique(organization_id,lot_id,location_id)
);
create table private.operation_stock_receipts(
 organization_id uuid not null references public.organizations(id) on delete cascade,actor_id uuid not null references public.profiles(id),
 submission_id uuid not null,project_id uuid,original jsonb not null check(jsonb_typeof(original)='object'),receipt jsonb,
 created_at timestamptz not null default now(),completed_at timestamptz,primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and completed_at is null) or (receipt is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
-- Ephemeral bounded verification rows exist only during one canonical call.
-- No user GUC grants journal authority: a private row binds transaction, actor,
-- organization and submission, and the writer creates its own random session.
create table private.operation_stock_effect_sessions(
 nonce uuid primary key default gen_random_uuid(),transaction_id bigint not null unique,organization_id uuid not null references public.organizations(id),
 actor_id uuid not null,submission_id uuid not null,effects integer not null default 0 check(effects between 0 and 520),
 bytes bigint not null default 0 check(bytes between 0 and 8388608)
);
create table private.operation_stock_effects(
 id uuid primary key default gen_random_uuid(),nonce uuid not null references private.operation_stock_effect_sessions(nonce) on delete cascade,
 organization_id uuid not null references public.organizations(id),effect jsonb not null
);
-- The reset deletes counts before transactions. Preserve exact physical proof
-- only for its confirmed transaction, including zero-count reversal ancestry.
create table private.operation_stock_reset_sessions(
 transaction_id bigint primary key,organization_id uuid not null references public.organizations(id),actor_id uuid not null
);
create table private.operation_stock_reset_rows(
 transaction_id bigint not null references private.operation_stock_reset_sessions(transaction_id) on delete cascade,
 organization_id uuid not null,actor_id uuid not null,table_name text not null,id uuid not null,original jsonb not null,
 primary key(transaction_id,table_name,id),check(table_name in ('inventory_transactions','inventory_movements','inventory_lots','inventory_lot_costs','inventory_counts'))
);
create index operation_stock_effects_session on private.operation_stock_effects(nonce);
create index operation_stock_sources_project on private.operation_stock_sources(organization_id,project_id,kind);
create index operation_stock_receipts_project on private.operation_stock_receipts(organization_id,project_id,completed_at);
do $tables$ declare tab text;begin
 foreach tab in array array['operation_stock_global','operation_stock_company_sources','operation_stock_sources','operation_stock_pairs','operation_stock_receipts','operation_stock_effect_sessions','operation_stock_effects','operation_stock_reset_sessions','operation_stock_reset_rows'] loop
  execute format('alter table private.%I enable row level security',tab);
  execute format('alter table private.%I force row level security',tab);
  execute format('revoke all on private.%I from public,anon,authenticated',tab);
  execute format('create policy stock_private on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',tab);
 end loop;
end$tables$;
create function private.operation_stock_test_lineage(p_org uuid,p_table text,p_row jsonb) returns boolean language plpgsql stable security definer set search_path='' as $$
declare tx uuid;direct_lot uuid;txs uuid[]='{}';lots uuid[]='{}';project uuid;begin
 if (p_row->>'organization_id')::uuid is distinct from p_org then return false;end if;
 if p_table='inventory_transactions' then tx=(p_row->>'id')::uuid;
 elsif p_table='inventory_movements' or p_table='inventory_counts' then tx=(p_row->>'transaction_id')::uuid;direct_lot=(p_row->>'lot_id')::uuid;
 elsif p_table='inventory_lots' then direct_lot=(p_row->>'id')::uuid;
 elsif p_table='inventory_lot_costs' then direct_lot=(p_row->>'lot_id')::uuid;
 else return false;end if;
 if tx is not null then
  with recursive chain(id,original_transaction_id) as(
   select id,original_transaction_id from public.inventory_transactions where organization_id=p_org and id=tx
   union select t.id,t.original_transaction_id from public.inventory_transactions t join chain c on c.original_transaction_id=t.id where t.organization_id=p_org
  ) select coalesce(array_agg(id),'{}') into txs from(select id from chain limit 501)x;
  if cardinality(txs)=0 or cardinality(txs)>500 or exists(select 1 from public.inventory_transactions t where t.id=any(txs) and t.original_transaction_id is not null and not t.original_transaction_id=any(txs)) then return false;end if;
 end if;
 select coalesce(array_agg(distinct lot_id),'{}') into lots from(
  select direct_lot lot_id where direct_lot is not null
  union select lot_id from public.inventory_movements where organization_id=p_org and transaction_id=any(txs)
  union select lot_id from public.inventory_counts where organization_id=p_org and transaction_id=any(txs)
 )x;
 -- NULL scope is never proof. Every lot must resolve to its physical accepted
 -- receipt project, and every associated project/site must be TEST ONLY too.
 if cardinality(lots)=0 or (select count(*) from public.inventory_lots l join public.goods_receipt_items i on i.organization_id=l.organization_id and i.id=l.receipt_item_id
  join public.goods_receipts g on g.organization_id=i.organization_id and g.id=i.receipt_id where l.organization_id=p_org and l.id=any(lots)
  and private.test_fixture_cleanup_allowed(p_org,g.project_id))<>cardinality(lots) then return false;end if;
 for project in
  select distinct p from(
   select (p_row->>'project_id')::uuid p
   union select l.site_project_id from public.inventory_locations l where l.organization_id=p_org and l.id=(p_row->>'location_id')::uuid
   union select t.project_id from public.inventory_transactions t where t.organization_id=p_org and t.id=any(txs)
   union select l.site_project_id from public.inventory_transactions t join public.inventory_locations l on l.organization_id=t.organization_id and l.id in(t.source_location_id,t.destination_location_id) where t.organization_id=p_org and t.id=any(txs)
   union select a.project_id from public.inventory_transactions t join public.project_areas a on a.organization_id=t.organization_id and a.id=t.area_id where t.organization_id=p_org and t.id=any(txs)
   union select a.project_id from public.inventory_transactions t join public.project_tasks a on a.organization_id=t.organization_id and a.id=t.task_id where t.organization_id=p_org and t.id=any(txs)
   union select a.project_id from public.inventory_transactions t join public.work_packages a on a.organization_id=t.organization_id and a.id=t.work_package_id where t.organization_id=p_org and t.id=any(txs)
   union select r.project_id from public.inventory_transactions t join public.execution_estimate_lines a on a.organization_id=t.organization_id and a.id=t.estimate_line_id join public.execution_estimate_revisions r on r.organization_id=a.organization_id and r.id=a.revision_id where t.organization_id=p_org and t.id=any(txs)
   union select r.project_id from public.inventory_transactions t join public.material_issue_request_items r on r.organization_id=t.organization_id and r.id=t.request_item_id where t.organization_id=p_org and t.id=any(txs)
   union select m.project_id from public.inventory_movements m where m.organization_id=p_org and m.lot_id=any(lots)
   union select t.project_id from public.inventory_movements m join public.inventory_transactions t on t.organization_id=m.organization_id and t.id=m.transaction_id where m.organization_id=p_org and m.lot_id=any(lots)
   union select l.site_project_id from public.inventory_movements m join public.inventory_locations l on l.organization_id=m.organization_id and l.id=m.location_id where m.organization_id=p_org and m.lot_id=any(lots)
   union select t.project_id from public.inventory_counts c join public.inventory_transactions t on t.organization_id=c.organization_id and t.id=c.transaction_id where c.organization_id=p_org and c.lot_id=any(lots)
   union select l.site_project_id from public.inventory_counts c join public.inventory_locations l on l.organization_id=c.organization_id and l.id=c.location_id where c.organization_id=p_org and c.lot_id=any(lots)
  )q where p is not null
 loop if not private.test_fixture_cleanup_allowed(p_org,project) then return false;end if;end loop;
 return true;
end$$;
create function private.operation_stock_reset_prepare(p_org uuid) returns void language plpgsql security definer set search_path='' as $$
declare tab text;r jsonb;begin
 if not private.owner_test_reset_allowed(p_org) then raise exception 'Owner-only stock reset proof' using errcode='42501';end if;
 perform 1 from public.organizations where id=p_org for update;
 if exists(select 1 from private.operation_stock_reset_sessions where transaction_id=txid_current()) then raise exception 'Nested stock reset proof is unavailable' using errcode='40001';end if;
 insert into private.operation_stock_reset_sessions(transaction_id,organization_id,actor_id) values(txid_current(),p_org,auth.uid());
 foreach tab in array array['inventory_transactions','inventory_movements','inventory_lots','inventory_lot_costs','inventory_counts'] loop
  for r in execute format('select to_jsonb(x) from public.%I x where organization_id=$1 order by id for update',tab) using p_org loop
   if not private.operation_stock_test_lineage(p_org,tab,r) then raise exception 'Stock reset requires physical TEST ONLY lineage for every record' using errcode='23514';end if;
   insert into private.operation_stock_reset_rows(transaction_id,organization_id,actor_id,table_name,id,original) values(txid_current(),p_org,auth.uid(),tab,(r->>'id')::uuid,r);
  end loop;
 end loop;
end$$;
create function private.operation_stock_history_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb=to_jsonb(old);org uuid=(r->>'organization_id')::uuid;begin
 if tg_op='DELETE' and tg_table_schema='public' and coalesce(current_setting('business_os.test_reset_org',true),'')=org::text and private.owner_test_reset_allowed(org) then
  -- Preserve the prior explicit-project TEST ONLY cleanup permission exactly.
  if tg_table_name in ('inventory_transactions','inventory_movements') and r->>'project_id' is not null and private.test_fixture_cleanup_allowed(org,(r->>'project_id')::uuid) then return old;end if;
  if exists(select 1 from private.operation_stock_reset_sessions s join private.operation_stock_reset_rows p using(transaction_id)
   where s.transaction_id=txid_current() and s.organization_id=org and s.actor_id=auth.uid() and p.organization_id=org and p.actor_id=auth.uid()
   and p.table_name=tg_table_name and p.id=(r->>'id')::uuid and p.original=r) then return old;end if;
 end if;
 raise exception 'Historical stock records are immutable; append a correction' using errcode='23514';
end$$;
do $stock_history$ declare tab text;begin
 foreach tab in array array['inventory_transactions','inventory_movements','inventory_lots','inventory_lot_costs','inventory_counts'] loop
  execute format('drop trigger preserve_history on public.%I',tab);
  execute format('create trigger preserve_history before update or delete on public.%I for each row execute function private.operation_stock_history_guard()',tab);
 end loop;
end$stock_history$;
create function private.operation_stock_effect_capture() returns trigger language plpgsql security definer set search_path='' as $$
declare capture private.operation_stock_effect_sessions;r jsonb;before_value jsonb;after_value jsonb;effect jsonb;begin
 select * into capture from private.operation_stock_effect_sessions where transaction_id=txid_current() and
  nonce::text=coalesce(current_setting('business_os.operation_stock_effect',true),'');
 if not found then
  if exists(select 1 from private.operation_stock_effect_sessions where transaction_id=txid_current()) then raise exception 'The canonical stock effect session changed' using errcode='40001';end if;
  if tg_op='DELETE' then return old;else return new;end if;
 end if;
 if tg_table_schema<>'public' or tg_table_name not in ('inventory_transactions','inventory_movements','inventory_lots','inventory_lot_costs','inventory_counts','material_issue_requests','material_issue_request_items')
  or capture.actor_id is distinct from auth.uid() then raise exception 'Unexpected stock effect authority' using errcode='40001';end if;
 if tg_op<>'INSERT' then before_value=to_jsonb(old);end if;if tg_op<>'DELETE' then after_value=to_jsonb(new);end if;
 r=coalesce(after_value,before_value);
 if (r->>'organization_id')::uuid is distinct from capture.organization_id or
  before_value is not null and (before_value->>'organization_id')::uuid is distinct from capture.organization_id then raise exception 'Unexpected cross-company stock effect' using errcode='40001';end if;
 effect=jsonb_build_object('table',tg_table_name,'operation',tg_op,'id',r->'id','before',before_value,'after',after_value);
 if capture.effects>=520 or capture.bytes+octet_length(effect::text)>8388608 then raise exception 'The complete stock effects exceed the bounded verification journal' using errcode='40001';end if;
 update private.operation_stock_effect_sessions set effects=effects+1,bytes=bytes+octet_length(effect::text) where nonce=capture.nonce;
 insert into private.operation_stock_effects(nonce,organization_id,effect) values(capture.nonce,capture.organization_id,effect);
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
do $effects$ declare tab text;begin
 foreach tab in array array['inventory_transactions','inventory_movements','inventory_lots','inventory_lot_costs','inventory_counts','material_issue_requests','material_issue_request_items'] loop
  execute format('create trigger zz_operation_stock_effect after insert or update or delete on public.%I for each row execute function private.operation_stock_effect_capture()',tab);
 end loop;
end$effects$;
create function private.operation_stock_bump(p_org uuid,p_project uuid,p_kind text,p_id uuid) returns void language plpgsql security definer set search_path='' as $$begin
 if p_id is null or not exists(select 1 from public.organizations where id=p_org) or
  p_project is not null and not exists(select 1 from public.projects where organization_id=p_org and id=p_project) then return;end if;
 if p_kind in ('authority','actor','document') then
  insert into private.operation_stock_company_sources(organization_id,kind,id) values(p_org,p_kind,p_id)
  on conflict(organization_id,kind,id) do update set
   generation=case when operation_stock_company_sources.version=2147483647 then gen_random_uuid() else operation_stock_company_sources.generation end,
   version=case when operation_stock_company_sources.version=2147483647 then 1 else operation_stock_company_sources.version+1 end;
 else
  insert into private.operation_stock_sources(organization_id,project_id,kind,id) values(p_org,p_project,p_kind,p_id)
  on conflict(organization_id,kind,id) do update set project_id=excluded.project_id,
   generation=case when operation_stock_sources.version=2147483647 then gen_random_uuid() else operation_stock_sources.generation end,
   version=case when operation_stock_sources.version=2147483647 then 1 else operation_stock_sources.version+1 end;
 end if;
end$$;
create function private.operation_stock_epoch(p_org uuid,p_kind text,p_id uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_array(generation,version) from private.operation_stock_company_sources where organization_id=p_org and kind=p_kind and id=p_id
 union all select jsonb_build_array(generation,version) from private.operation_stock_sources where organization_id=p_org and kind=p_kind and id=p_id;
$$;
create function private.operation_stock_global_changed() returns trigger language plpgsql security definer set search_path='' as $$begin
 update private.operation_stock_global set marker=gen_random_uuid() where id;return null;
end$$;
create function private.operation_stock_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare r jsonb;prior jsonb;following jsonb;org uuid;project uuid;person uuid;entry record;pair_added boolean;parent uuid;
begin
 if tg_op<>'INSERT' then prior=to_jsonb(old);end if;if tg_op<>'DELETE' then following=to_jsonb(new);end if;
 for r in select distinct x from unnest(array[prior,following])x where x is not null order by x loop
  org=(r->>'organization_id')::uuid;project=(r->>'project_id')::uuid;
  if tg_table_name='profiles' then
   for entry in select organization_id from public.organization_memberships where user_id=(r->>'id')::uuid order by organization_id loop
    if tg_op<>'UPDATE' or prior->'status' is distinct from following->'status' then perform private.operation_stock_bump(entry.organization_id,null,'actor',(r->>'id')::uuid);end if;
    if tg_op<>'UPDATE' or prior->'full_name' is distinct from following->'full_name' then perform private.operation_stock_bump(entry.organization_id,null,'document',(r->>'id')::uuid);end if;
   end loop;
  elsif tg_table_name='organizations' then
   org=(r->>'id')::uuid;perform private.operation_stock_bump(org,null,'authority',org);perform private.operation_stock_bump(org,null,'document',org);
  elsif tg_table_name in ('organization_memberships','membership_roles') then
   person=(r->>'user_id')::uuid;
   if tg_table_name='membership_roles' then select user_id into person from public.organization_memberships where organization_id=org and id=(r->>'membership_id')::uuid;end if;
   perform private.operation_stock_bump(org,null,'actor',person);
   if tg_table_name='organization_memberships' and tg_op='INSERT' then perform private.operation_stock_bump(org,null,'document',person);end if;
  elsif tg_table_name='organization_quotation_settings' then perform private.operation_stock_bump(org,null,'document',org);
  elsif tg_table_name in ('roles','role_permissions','branches','organization_entitlements') then perform private.operation_stock_bump(org,null,'authority',org);
  else
   if tg_table_name='projects' then project=(r->>'id')::uuid;end if;
   perform private.operation_stock_bump(org,project,tg_table_name,(r->>'id')::uuid);
   if tg_table_name='inventory_lots' and tg_op='INSERT' then perform private.operation_stock_bump(org,null,'balance_inventory',(r->>'id')::uuid);end if;
   if tg_table_name='inventory_movements' then
    insert into private.operation_stock_pairs(organization_id,lot_id,location_id) values(org,(r->>'lot_id')::uuid,(r->>'location_id')::uuid)
     on conflict(organization_id,lot_id,location_id) do nothing;
    pair_added=found;
    if pair_added then perform private.operation_stock_bump(org,null,'balance_inventory',(r->>'lot_id')::uuid);
    else update private.operation_stock_pairs set
     generation=case when version=2147483647 then gen_random_uuid() else generation end,version=case when version=2147483647 then 1 else version+1 end
     where organization_id=org and lot_id=(r->>'lot_id')::uuid and location_id=(r->>'location_id')::uuid;end if;
    perform private.operation_stock_bump(org,project,'ledger',(r->>'transaction_id')::uuid);
    select request_item_id into parent from public.inventory_transactions where organization_id=org and id=(r->>'transaction_id')::uuid;
    perform private.operation_stock_bump(org,project,'request_ledger',parent);
   elsif tg_table_name='inventory_transactions' then
    if r->>'original_transaction_id' is not null then
     parent=(r->>'original_transaction_id')::uuid;perform private.operation_stock_bump(org,project,'chain',parent);
     perform private.operation_stock_bump(org,project,'request_ledger',(select request_item_id from public.inventory_transactions where organization_id=org and id=parent));
     select original_transaction_id into parent from public.inventory_transactions where organization_id=org and id=parent;
     perform private.operation_stock_bump(org,project,'chain',parent);
    end if;
    if r->>'request_item_id' is not null then perform private.operation_stock_bump(org,project,'request_ledger',(r->>'request_item_id')::uuid);end if;
    if tg_op='INSERT' then perform private.operation_stock_bump(org,project,'chain',(r->>'id')::uuid);perform private.operation_stock_bump(org,project,'ledger',(r->>'id')::uuid);end if;
   elsif tg_table_name='material_issue_request_items' and tg_op='INSERT' then perform private.operation_stock_bump(org,project,'request_ledger',(r->>'id')::uuid);
   end if;
  end if;
 end loop;
 if tg_op='DELETE' then return old;else return new;end if;
end$$;
insert into private.operation_stock_company_sources(organization_id,kind,id)
 select o.id,k,o.id from public.organizations o cross join unnest(array['authority','document'])k;
insert into private.operation_stock_company_sources(organization_id,kind,id)
 select m.organization_id,k,m.user_id from public.organization_memberships m cross join unnest(array['actor','document'])k;
do $backfill$ declare tab text;project_expression text;begin
 foreach tab in array array['projects','project_execution_members','inventory_locations','inventory_lots','inventory_movements','inventory_transactions',
  'material_issue_requests','material_issue_request_items','goods_receipts','goods_receipt_items','purchase_orders','purchase_order_items','purchase_order_item_costs',
  'contracts','project_areas','project_tasks','work_packages','execution_estimate_revisions','execution_estimate_lines'] loop
  project_expression=case when tab='projects' then 'id' when tab in ('project_execution_members','inventory_movements','inventory_transactions','material_issue_requests','material_issue_request_items',
   'goods_receipts','purchase_orders','contracts','project_areas','project_tasks','work_packages','execution_estimate_revisions') then 'project_id' else 'null::uuid' end;
  execute format('insert into private.operation_stock_sources(organization_id,project_id,kind,id) select organization_id,%s,%L,id from public.%I',project_expression,tab,tab);
 end loop;
end$backfill$;
insert into private.operation_stock_sources(organization_id,kind,id) select organization_id,'balance_inventory',id from public.inventory_lots;
insert into private.operation_stock_sources(organization_id,project_id,kind,id) select t.organization_id,t.project_id,k,t.id from public.inventory_transactions t cross join unnest(array['chain','ledger'])k;
insert into private.operation_stock_sources(organization_id,project_id,kind,id) select organization_id,project_id,'request_ledger',id from public.material_issue_request_items;
insert into private.operation_stock_pairs(organization_id,lot_id,location_id) select distinct organization_id,lot_id,location_id from public.inventory_movements;
do $dependencies$ declare tab text;begin
 foreach tab in array array['organizations','profiles','organization_memberships','membership_roles','roles','role_permissions','branches','organization_entitlements','organization_quotation_settings',
  'projects','project_execution_members','inventory_locations','inventory_lots','inventory_movements','inventory_transactions','material_issue_requests','material_issue_request_items',
  'goods_receipts','goods_receipt_items','purchase_orders','purchase_order_items','purchase_order_item_costs','contracts','project_areas','project_tasks','work_packages',
  'execution_estimate_revisions','execution_estimate_lines'] loop
  execute format('create trigger operation_stock_changed after insert or update or delete on public.%I for each row execute function private.operation_stock_changed()',tab);
  execute format('create trigger operation_stock_truncated before truncate on public.%I for each statement execute function private.operation_stock_global_changed()',tab);
 end loop;
 foreach tab in array array['inventory_locations','inventory_lots','inventory_movements','inventory_transactions','material_issue_requests','material_issue_request_items',
  'goods_receipts','goods_receipt_items','purchase_orders','purchase_order_items','purchase_order_item_costs','execution_estimate_revisions','execution_estimate_lines'] loop
  execute format('create trigger operation_stock_insert_lock before insert on public.%I for each row execute function private.operation_plan_insert_lock()',tab);
 end loop;
 foreach tab in array array['permissions','modules','plans','plan_modules'] loop
  execute format('create trigger operation_stock_catalog before insert or update or delete or truncate on public.%I for each statement execute function private.operation_stock_global_changed()',tab);
 end loop;
 foreach tab in array array['operation_stock_company_sources','operation_stock_sources','operation_stock_pairs','operation_stock_receipts'] loop
  execute format('create trigger operation_stock_reset before truncate on private.%I for each statement execute function private.operation_stock_global_changed()',tab);
 end loop;
end$dependencies$;
create function private.operation_stock_receipt_immutable() returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_op='DELETE' then
  if coalesce(current_setting('business_os.test_reset_org',true),'')=old.organization_id::text and private.owner_test_reset_allowed(old.organization_id) then return old;end if;
  if exists(select 1 from public.organizations where id=old.organization_id) and
    (old.project_id is null or exists(select 1 from public.projects where organization_id=old.organization_id and id=old.project_id))
   then raise exception 'The original stock receipt is retained' using errcode='40001';end if;return old;
 end if;
 if old.receipt is not null or new.receipt is null or new.completed_at is null or to_jsonb(new)-array['receipt','completed_at'] is distinct from to_jsonb(old)-array['receipt','completed_at']
 then raise exception 'The original stock receipt is immutable' using errcode='40001';end if;return new;
end$$;
create trigger operation_stock_receipt_immutable before update or delete on private.operation_stock_receipts for each row execute function private.operation_stock_receipt_immutable();
create function private.operation_stock_scope(p_org uuid,p_project uuid) returns void language plpgsql stable security definer set search_path='' as $$begin
 if auth.uid() is null or not coalesce(private.ops_access(p_org,'inventory.view') and
  (private.has_permission(p_org,'inventory.view_all') or private.ops_project(p_org,p_project)),false) or
  p_project is not null and not exists(select 1 from public.projects where organization_id=p_org and id=p_project)
 then raise exception 'Inventory scope unavailable' using errcode='42501';end if;
end$$;
create function private.operation_stock_policy() returns jsonb language sql immutable set search_path='' as $$
 select '{"blankMovementDate":"server_current_date","futureMovementDate":false,"reason":"trim_ascii_spaces","blankReceivedBy":"empty","issueReceivedByRequiredInForm":true,"canonicalIssueReceivedByRequired":false,"countZeroDelta":"record_without_movements","existingTransactions":"immutable"}'::jsonb;
$$;
create function private.operation_stock_empty_choices() returns jsonb language sql immutable set search_path='' as $$
 select '{"receipts":null,"lots":null,"locations":null,"requestItems":null,"issues":null,"reversals":null,"areas":null,"tasks":null,"packages":null,"estimateLines":null,"balances":null,"balanceInventories":null}'::jsonb;
$$;
create function private.operation_stock_permission(p_operation text) returns text language sql immutable set search_path='' as $$
 select case p_operation when 'stock_purchase_receipt' then 'inventory.receive' when 'stock_transfer' then 'inventory.issue' when 'stock_issue_to_site' then 'inventory.issue'
 when 'stock_return_from_site' then 'inventory.issue' when 'stock_consumption' then 'inventory.consume' when 'stock_scrap' then 'inventory.consume' when 'stock_damage' then 'inventory.consume'
 when 'stock_adjustment' then 'inventory.adjust' when 'stock_count' then 'inventory.count' when 'stock_reversal' then 'inventory.reverse' end;
$$;
create function private.operation_stock_authority(p_org uuid,p_project uuid) returns text language sql stable security definer set search_path='' as $$
 select g.marker::text||':'||md5(jsonb_build_array(p_org,p_project,auth.uid(),g.marker,
  private.operation_stock_epoch(p_org,'authority',p_org),private.operation_stock_epoch(p_org,'actor',auth.uid()),
  private.operation_stock_epoch(p_org,'projects',p_project),
  (select coalesce(jsonb_agg(jsonb_build_array(m.id,m.active,private.operation_stock_epoch(p_org,'project_execution_members',m.id)) order by m.id),'[]')
   from public.project_execution_members m where organization_id=p_org and project_id=p_project and user_id=auth.uid()),
  private.has_permission(p_org,'inventory.view_all'),private.ops_project(p_org,p_project),private.ops_access(p_org,'inventory.view'))::text)
 from private.operation_stock_global g where g.id and private.operation_stock_epoch(p_org,'authority',p_org) is not null and
 private.operation_stock_epoch(p_org,'actor',auth.uid()) is not null and (p_project is null or private.operation_stock_epoch(p_org,'projects',p_project) is not null);
$$;
create function private.operation_stock_document_inputs(p_org uuid,p_project uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('header',coalesce(private.execution_document_header(p_org,p_project),jsonb_build_object('business',jsonb_build_object('name',(select name from public.organizations where id=p_org)))),
 'issuedBy',(select full_name from public.profiles where id=auth.uid()));
$$;
create function private.operation_stock_document_commitment(p_nonce text,p_inputs text) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('version',1,'sha256',encode(extensions.digest(convert_to(E'operation-stock-document-v1\n'||p_nonce||E'\n'||p_inputs,'UTF8'),'sha256'),'hex'));
$$;
create function private.operation_stock_base(p_org uuid,p_project uuid,p_operation text) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare authority text=private.operation_stock_authority(p_org,p_project);allowed boolean;inputs jsonb;nonce text;commitment jsonb;seal jsonb;begin
 if authority is null or private.operation_stock_permission(p_operation) is null or p_project is null and p_operation not in ('stock_transfer','stock_adjustment','stock_count','stock_reversal') then return null;end if;
 allowed=private.ops_access(p_org,private.operation_stock_permission(p_operation),p_project) and (p_operation<>'stock_count' or private.ops_access(p_org,'inventory.adjust',p_project));
 if p_operation<>'stock_reversal' then
  inputs=private.operation_stock_document_inputs(p_org,p_project);
  select s.nonce into nonce from private.operation_stock_company_sources s where organization_id=p_org and kind='document' and id=auth.uid();
  if nonce is null or octet_length(inputs::text)>1048576 then return null;end if;
  commitment=private.operation_stock_document_commitment(nonce,inputs::text);
  seal=jsonb_build_array(private.operation_stock_epoch(p_org,'document',p_org),private.operation_stock_epoch(p_org,'document',auth.uid()),commitment);
 end if;
 return jsonb_build_object('operation',p_operation,'context',split_part(authority,':',1)||':'||md5(jsonb_build_array(authority,p_operation,allowed,seal)::text),
  'fragmentContext',authority,'canCreate',allowed,'blockers',case when allowed then '[]'::jsonb else '["Current inventory action permission is required."]'::jsonb end,'documentCommitment',commitment);
end$$;

create function private.operation_stock_location_read(p_org uuid,p_id uuid) returns boolean language sql stable security definer set search_path='' as $$
 select private.ops_access(p_org,'inventory.view') and exists(select 1 from public.inventory_locations l where organization_id=p_org and id=p_id and
  (private.has_permission(p_org,'inventory.view_all') or private.ops_project(p_org,l.site_project_id)));
$$;
create function private.operation_stock_fragment(p_org uuid,p_project uuid,p_base text,p_kind text,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare body jsonb;row_value jsonb;seal jsonb;epoch jsonb;proof jsonb;result jsonb;tab text;ver integer;parent jsonb;
 receipt public.goods_receipt_items;po_line public.purchase_order_items;receipt_header public.goods_receipts;po public.purchase_orders;
 cost public.purchase_order_item_costs;contract public.contracts;request public.material_issue_requests;request_item public.material_issue_request_items;
 tx public.inventory_transactions;pair private.operation_stock_pairs;movement public.inventory_movements;loc jsonb;balance jsonb;
 movements jsonb;locations jsonb='[]';withdrawals jsonb='[]';done numeric;remaining numeric;known jsonb;
begin
 if p_id is null or p_base is null or p_base is distinct from private.operation_stock_authority(p_org,p_project) then return null;end if;
 if p_kind='receipt' then
  if not private.execution_access(p_org,'goods_receipt.view') or not private.execution_access(p_org,'purchase_order.view') or p_project is null then return null;end if;
  select * into receipt from public.goods_receipt_items where organization_id=p_org and id=p_id;
  select * into receipt_header from public.goods_receipts where organization_id=p_org and id=receipt.receipt_id and project_id=p_project;
  select * into po_line from public.purchase_order_items where organization_id=p_org and id=receipt.po_item_id;
  if receipt.id is null or receipt_header.id is null or po_line.id is null or po_line.cost_kind<>'material' or po_line.variant_id is null or receipt.accepted_quantity::numeric<=0 or
   exists(select 1 from public.inventory_lots where receipt_item_id=p_id) then return null;end if;
  select * into po from public.purchase_orders where organization_id=p_org and id=po_line.po_id;
  select * into contract from public.contracts where organization_id=p_org and id=po.contract_id;
  select * into cost from public.purchase_order_item_costs where organization_id=p_org and item_id=po_line.id;
  if cost.id is null or contract.id is null then return null;end if;
  body=jsonb_build_object('receiptId',receipt.receipt_id,'receiptNumber',receipt_header.receipt_number,'projectId',p_project,
   'poId',po_line.po_id,'poItemId',po_line.id,'variantId',po_line.variant_id,'unit',po_line.unit,'label',po_line.description,
   'acceptedQuantity',receipt.accepted_quantity,'unposted',true);
  epoch=private.operation_stock_epoch(p_org,'goods_receipt_items',p_id);
  -- Private cost and contract epochs bind the basis without disclosing prices.
  seal=jsonb_build_array(epoch,private.operation_stock_epoch(p_org,'goods_receipts',receipt_header.id),
   private.operation_stock_epoch(p_org,'purchase_order_items',po_line.id),private.operation_stock_epoch(p_org,'purchase_orders',po.id),
   private.operation_stock_epoch(p_org,'purchase_order_item_costs',cost.id),private.operation_stock_epoch(p_org,'contracts',contract.id));
 elsif p_kind in ('lot','location','area','task','package','estimate_line') then
  tab=case p_kind when 'lot' then 'inventory_lots' when 'location' then 'inventory_locations' when 'area' then 'project_areas'
   when 'task' then 'project_tasks' when 'package' then 'work_packages' else 'execution_estimate_lines' end;
  if p_kind='lot' and not private.ops_lot_visible(p_org,p_id) or p_kind='location' and not private.operation_stock_location_read(p_org,p_id)
   or p_kind='area' and not private.commercial_access(p_org,'project.view','projects')
   or p_kind='task' and not private.ops_access(p_org,'task.view',p_project)
   or p_kind='package' and not private.ops_access(p_org,'execution.view',p_project)
   or p_kind='estimate_line' and not private.execution_access(p_org,'estimate.view') then return null;end if;
  execute format('select to_jsonb(x) from public.%I x where organization_id=$1 and id=$2',tab) into row_value using p_org,p_id;
  if row_value is null then return null;end if;
  if p_kind in ('area','task','package') and (p_project is null or (row_value->>'project_id')::uuid is distinct from p_project) then return null;end if;
  if p_kind='location' and (row_value->'active'<>'true'::jsonb or row_value->>'site_project_id' is not null and (row_value->>'site_project_id')::uuid is distinct from p_project) then return null;end if;
  if p_kind='estimate_line' then
   select to_jsonb(r) into parent from public.execution_estimate_revisions r where organization_id=p_org and id=(row_value->>'revision_id')::uuid and project_id=p_project;
   if p_project is null or parent is null then return null;end if;
   body=jsonb_build_object('description',row_value->'description','projectId',p_project,'variantId',row_value->'variant_id','purchaseUnit',row_value->'purchase_unit');
  elsif p_kind in ('lot','location') then body=jsonb_build_object('record',row_value);
  else body=jsonb_build_object(case when p_kind='task' then 'title' else 'name' end,row_value->case when p_kind='task' then 'title' else 'name' end);end if;
  ver=(row_value->>'version')::integer;epoch=private.operation_stock_epoch(p_org,tab,p_id);
  seal=jsonb_build_array(epoch,case when parent is not null then private.operation_stock_epoch(p_org,'execution_estimate_revisions',(parent->>'id')::uuid) end);
 elsif p_kind='request_item' then
  if p_project is null or not private.ops_access(p_org,'material_issue.view',p_project) then return null;end if;
  select * into request_item from public.material_issue_request_items where organization_id=p_org and id=p_id and project_id=p_project;
  select * into request from public.material_issue_requests where organization_id=p_org and id=request_item.request_id and project_id=p_project;
  if request.id is null or request.status not in ('approved','partially_issued') or request_item.approved_quantity is null then return null;end if;
  select coalesce(sum(-m.quantity::numeric),0) into done from public.inventory_transactions t join public.inventory_movements m on m.transaction_id=t.id and m.location_id=t.source_location_id
   where t.request_item_id=p_id and not exists(select 1 from public.inventory_transactions r where r.kind='reversal' and r.original_transaction_id=t.id);
  remaining=request_item.approved_quantity::numeric-done;if remaining<0 then return null;end if;
  body=jsonb_build_object('requestId',request.id,'requestNumber',request.request_number,'requestVersion',request.version,'status',request.status,
   'projectId',p_project,'sourceLocationId',request.source_location_id,'destinationLocationId',request.destination_location_id,
   'variantId',request_item.variant_id,'unit',request_item.unit,'quantity',request_item.quantity,'approvedQuantity',request_item.approved_quantity,
   'issuedQuantity',trim_scale(done)::text,'remainingQuantity',trim_scale(remaining)::text);
  ver=request_item.version;epoch=private.operation_stock_epoch(p_org,'material_issue_request_items',p_id);
  seal=jsonb_build_array(epoch,private.operation_stock_epoch(p_org,'material_issue_requests',request.id),private.operation_stock_epoch(p_org,'request_ledger',p_id));
 elsif p_kind='balance' then
  select * into pair from private.operation_stock_pairs where organization_id=p_org and id=p_id;
  if pair.id is null or not private.ops_lot_visible(p_org,pair.lot_id) or not private.operation_stock_location_read(p_org,pair.location_id) then return null;end if;
  body=jsonb_build_object('lotId',pair.lot_id,'locationId',pair.location_id,'quantity',trim_scale(private.ops_balance(p_org,pair.location_id,pair.lot_id))::text);
  epoch=jsonb_build_array(pair.generation,pair.version);seal=epoch;
 elsif p_kind='balance_inventory' then
  if not private.ops_lot_visible(p_org,p_id) or not exists(select 1 from public.inventory_lots where organization_id=p_org and id=p_id) then return null;end if;
  select coalesce(jsonb_agg(location_id order by location_id),'[]') into known from(select location_id from private.operation_stock_pairs
   where organization_id=p_org and lot_id=p_id and private.operation_stock_location_read(p_org,location_id) order by location_id limit 501)x;
  if jsonb_array_length(known)>500 then return null;end if;
  body=jsonb_build_object('lotId',p_id,'complete',true,'knownLocationIds',known);
  epoch=private.operation_stock_epoch(p_org,'balance_inventory',p_id);seal=epoch;
 elsif p_kind in ('original_issue','reversal') then
  select * into tx from public.inventory_transactions where organization_id=p_org and id=p_id and project_id is not distinct from p_project;
  if tx.id is null or tx.kind='reversal' or p_kind='original_issue' and tx.kind<>'issue_to_site' or
   exists(select 1 from public.inventory_transactions where original_transaction_id=p_id and kind='reversal') then return null;end if;
  if p_kind='reversal' and exists(select 1 from public.inventory_transactions t where original_transaction_id=p_id and kind='return_from_site' and
   not exists(select 1 from public.inventory_transactions r where r.kind='reversal' and r.original_transaction_id=t.id)) then return null;end if;
  select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into movements from
   (select * from public.inventory_movements where organization_id=p_org and transaction_id=p_id order by id limit 501)m;
  if jsonb_array_length(movements)>500 then raise exception 'The complete original stock movement set exceeds its review capacity' using errcode='54000';end if;
  body=jsonb_build_object('record',to_jsonb(tx),'movements',movements,'unreversed',true);
  if p_kind='original_issue' then
   select coalesce(jsonb_agg(jsonb_build_object('lotId',lot_id,'quantity',trim_scale(q)::text) order by lot_id),'[]') into known
    from(select m.lot_id,sum(m.quantity::numeric)q from public.inventory_transactions t join public.inventory_movements m on m.transaction_id=t.id and m.location_id=tx.source_location_id
     where t.organization_id=p_org and t.kind='return_from_site' and t.original_transaction_id=tx.id and
     not exists(select 1 from public.inventory_transactions r where r.kind='reversal' and r.original_transaction_id=t.id) group by m.lot_id)x;
   body=body||jsonb_build_object('returns',known);
  else
   for movement in select * from public.inventory_movements where organization_id=p_org and transaction_id=p_id order by location_id,lot_id loop
    loc=private.operation_stock_fragment(p_org,p_project,p_base,'location',movement.location_id);
    if loc is null then return null;end if;
    if not exists(select 1 from jsonb_array_elements(locations)x where x->'proof'->>'id'=movement.location_id::text) then locations=locations||jsonb_build_array(loc);end if;
    if movement.quantity::numeric>0 then
     select id into pair.id from private.operation_stock_pairs where organization_id=p_org and lot_id=movement.lot_id and location_id=movement.location_id;
     balance=private.operation_stock_fragment(p_org,p_project,p_base,'balance',pair.id);
     if balance is null or (balance->'body'->>'quantity')::numeric<movement.quantity::numeric then return null;end if;
     withdrawals=withdrawals||jsonb_build_array(balance);
    end if;
   end loop;
   body=body||jsonb_build_object('noUnreversedReturns',true,'locations',locations,'withdrawals',withdrawals);
  end if;
  ver=tx.version;epoch=private.operation_stock_epoch(p_org,'inventory_transactions',p_id);
  seal=jsonb_build_array(epoch,private.operation_stock_epoch(p_org,'ledger',p_id),private.operation_stock_epoch(p_org,'chain',p_id));
 else return null;
 end if;
 if epoch is null or body is null then return null;end if;
 if octet_length(body::text)>1048576 then raise exception 'A complete stock reference exceeds one MiB' using errcode='54000';end if;
 proof=jsonb_build_object('kind',p_kind,'id',p_id,'version',ver,'context',(epoch->>0)||':'||md5(jsonb_build_array(p_base,p_kind,p_id,seal,body)::text));
 if p_kind='balance' then proof=proof||jsonb_build_object('lotId',pair.lot_id,'locationId',pair.location_id);end if;
 result=jsonb_build_object('baseContext',p_base,'proof',proof,'eligible',true,'body',body);
 if octet_length(result::text)>1048576 then raise exception 'A complete stock reference exceeds one MiB' using errcode='54000';end if;return result;
end$$;

create function public.operation_stock_context(p_org uuid,p_project uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare authority text;choices jsonb=private.operation_stock_empty_choices();bases jsonb='[]';base jsonb;fragment jsonb;result jsonb;problem text;
 v_kind text;category text;operation text;tab text;ids uuid[];record_id uuid;used_bytes bigint=2048;used_entries integer=1;count_rows integer;scope jsonb;
begin
 perform private.operation_stock_scope(p_org,p_project);authority=private.operation_stock_authority(p_org,p_project);
 scope=jsonb_build_object('kind',case when p_project is null then 'company' else 'project' end,'projectId',p_project);
 if authority is null then problem='Current inventory scope authority could not be confirmed.';end if;
 foreach operation in array case when p_project is null then array['stock_transfer','stock_adjustment','stock_count','stock_reversal']
  else array['stock_purchase_receipt','stock_transfer','stock_issue_to_site','stock_return_from_site','stock_consumption','stock_scrap','stock_damage','stock_adjustment','stock_count','stock_reversal'] end loop
  base=private.operation_stock_base(p_org,p_project,operation);
  if base is null then problem='Current inventory action or document authority could not be confirmed.';exit;end if;
  bases=bases||jsonb_build_array(base);used_bytes=used_bytes+octet_length(base::text)+2;used_entries=used_entries+1;
 end loop;
 if problem is null then
  foreach v_kind in array array['receipt','lot','location','request_item','original_issue','reversal','area','task','package','estimate_line','balance','balance_inventory'] loop
   category=case v_kind when 'receipt' then 'receipts' when 'lot' then 'lots' when 'location' then 'locations' when 'request_item' then 'requestItems'
    when 'original_issue' then 'issues' when 'reversal' then 'reversals' when 'area' then 'areas' when 'task' then 'tasks'
    when 'package' then 'packages' when 'estimate_line' then 'estimateLines' when 'balance' then 'balances' else 'balanceInventories' end;
   if v_kind='receipt' and (p_project is null or not private.execution_access(p_org,'goods_receipt.view') or not private.execution_access(p_org,'purchase_order.view'))
    or v_kind='request_item' and (p_project is null or not private.ops_access(p_org,'material_issue.view',p_project))
    or v_kind='original_issue' and p_project is null or v_kind='area' and (p_project is null or not private.commercial_access(p_org,'project.view','projects'))
    or v_kind='task' and (p_project is null or not private.ops_access(p_org,'task.view',p_project))
    or v_kind='package' and (p_project is null or not private.ops_access(p_org,'execution.view',p_project))
    or v_kind='estimate_line' and (p_project is null or not private.execution_access(p_org,'estimate.view')) then continue;end if;
   tab=case v_kind when 'receipt' then 'goods_receipt_items' when 'lot' then 'inventory_lots' when 'location' then 'inventory_locations'
    when 'request_item' then 'material_issue_request_items' when 'original_issue' then 'inventory_transactions' when 'reversal' then 'inventory_transactions'
    when 'area' then 'project_areas' when 'task' then 'project_tasks' when 'package' then 'work_packages'
    when 'estimate_line' then 'execution_estimate_lines' when 'balance_inventory' then 'inventory_lots' else 'operation_stock_pairs' end;
   -- Read at most 501 independently visible candidates per category. A larger
   -- inventory returns an incomplete source; it is never truncated into grants.
   if v_kind='receipt' then
    select coalesce(array_agg(id order by id),'{}') into ids from(select i.id from public.goods_receipt_items i join public.goods_receipts g on g.id=i.receipt_id
     join public.purchase_order_items l on l.id=i.po_item_id where i.organization_id=p_org and g.project_id=p_project and i.accepted_quantity::numeric>0
     and l.cost_kind='material' and l.variant_id is not null and not exists(select 1 from public.inventory_lots v where receipt_item_id=i.id) order by i.id limit 501)x;
   elsif v_kind in ('lot','balance_inventory') then
    select coalesce(array_agg(id order by id),'{}') into ids from(select id from public.inventory_lots where organization_id=p_org and private.ops_lot_visible(p_org,id) order by id limit 501)x;
   elsif v_kind='location' then
    select coalesce(array_agg(id order by id),'{}') into ids from(select id from public.inventory_locations where organization_id=p_org and active
     and (site_project_id is null or site_project_id=p_project) and private.operation_stock_location_read(p_org,id) order by id limit 501)x;
   elsif v_kind='request_item' then
    select coalesce(array_agg(id order by id),'{}') into ids from(select i.id from public.material_issue_request_items i join public.material_issue_requests r on r.id=i.request_id
     where i.organization_id=p_org and i.project_id=p_project and r.status in ('approved','partially_issued') and i.approved_quantity is not null order by i.id limit 501)x;
   elsif v_kind in ('original_issue','reversal') then
    select coalesce(array_agg(id order by id),'{}') into ids from(select t.id from public.inventory_transactions t where organization_id=p_org and project_id is not distinct from p_project
     and (case when v_kind='original_issue' then t.kind='issue_to_site' else t.kind<>'reversal' end)
     and not exists(select 1 from public.inventory_transactions r where r.kind='reversal' and r.original_transaction_id=t.id) order by id limit 501)x;
   elsif v_kind='estimate_line' then
    select coalesce(array_agg(id order by id),'{}') into ids from(select l.id from public.execution_estimate_lines l join public.execution_estimate_revisions r on r.id=l.revision_id
     where l.organization_id=p_org and r.project_id=p_project order by l.id limit 501)x;
   elsif v_kind='balance' then
    select coalesce(array_agg(id order by id),'{}') into ids from(select id from private.operation_stock_pairs where organization_id=p_org and
     private.ops_lot_visible(p_org,lot_id) and private.operation_stock_location_read(p_org,location_id) order by id limit 501)x;
   else execute format('select coalesce(array_agg(id order by id),''{}''::uuid[]) from (select id from public.%I where organization_id=$1 and project_id=$2 order by id limit 501)x',tab) into ids using p_org,p_project;
   end if;
   if cardinality(ids)>500 then problem='The complete stock reference inventory exceeds its review capacity.';exit;end if;
   choices=jsonb_set(choices,array[category],'[]'::jsonb);count_rows=0;
   foreach record_id in array ids loop
    begin fragment=private.operation_stock_fragment(p_org,p_project,authority,v_kind,record_id);
    exception when program_limit_exceeded then problem='The complete stock reference exceeds its review capacity.';exit;end;
    if fragment is null then
     -- An eligible lot whose complete sparse inventory is too large must never
     -- become an authorized empty or absent pair inventory.
     if v_kind='balance_inventory' and private.ops_lot_visible(p_org,record_id) then problem='The complete sparse stock inventory exceeds its review capacity.';exit;end if;
     continue;
    end if;
    count_rows=count_rows+1;used_entries=used_entries+1;used_bytes=used_bytes+octet_length(fragment::text)+2;
    if count_rows>500 or used_entries>4001 or used_bytes>1048576 then problem='The complete stock source exceeds its review capacity.';exit;end if;
    choices=jsonb_set(choices,array[category],choices->category||jsonb_build_array(fragment));
   end loop;
   if problem is not null then exit;end if;
  end loop;
 end if;
 if problem is null then
  result=jsonb_build_object('organization_id',p_org,'actor_id',auth.uid(),'project_id',p_project,'scope',scope,
   'access',jsonb_build_object('schemaVersion',1,'complete',true,'view',true,'submit',exists(select 1 from jsonb_array_elements(bases)x where x->'canCreate'='true'::jsonb)),
   'fieldPolicy',private.operation_stock_policy(),'authorityContext',authority,'bases',bases,'choices',choices,'reason',null);
  if octet_length(result::text)<=1048576 then return result;end if;problem='The complete stock source exceeds one MiB.';
 end if;
 return jsonb_build_object('organization_id',p_org,'actor_id',auth.uid(),'project_id',p_project,'scope',scope,
  'access',jsonb_build_object('schemaVersion',1,'complete',false,'view',true,'submit',false),'fieldPolicy',private.operation_stock_policy(),
  'authorityContext',null,'bases','[]'::jsonb,'choices',private.operation_stock_empty_choices(),'reason',problem);
end$$;

create function private.operation_stock_proof_valid(p_value jsonb,p_kind text) returns boolean language plpgsql immutable set search_path='' as $$
declare value jsonb=p_value;begin
 if value->>'kind' is distinct from p_kind then return false;end if;
 if p_kind='balance' then
  if jsonb_typeof(value->'lotId') is distinct from 'string' or value->>'lotId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   or jsonb_typeof(value->'locationId') is distinct from 'string' or value->>'locationId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false;end if;
  value=value-array['lotId','locationId'];
 end if;
 if p_kind in ('receipt','estimate_line','balance','balance_inventory') then
  return value->'version'='null'::jsonb and private.operation_inspection_proof_valid(value||jsonb_build_object('kind','inspector'),'inspector');
 end if;
 return private.operation_inspection_proof_valid(value,p_kind);
end$$;
create function private.operation_stock_fields(p_operation text) returns text[] language sql immutable set search_path='' as $$
 select array['project_id','reason']||case when p_operation='stock_reversal' then array['original_transaction_id']
 else array['area_id','task_id','work_package_id','estimate_line_id','movement_date']||
 case p_operation when 'stock_purchase_receipt' then array['receipt_item_id','destination_location_id']
 when 'stock_count' then array['lot_id','source_location_id','physical_quantity']
 else array['lot_id','source_location_id','quantity']||
 case when p_operation in ('stock_transfer','stock_issue_to_site','stock_return_from_site') then array['destination_location_id'] else '{}'::text[] end||
 case p_operation when 'stock_issue_to_site' then array['request_item_id','received_by'] when 'stock_return_from_site' then array['original_transaction_id'] else '{}'::text[] end end end;
$$;
create function private.operation_stock_original(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare original jsonb;selection jsonb=p_target->'selection';key text;kind text;keys text[];fields text[];balance jsonb;
 pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
begin
 if p_submission is null or p_submission::text!~pattern or p_project is not null and p_project::text!~pattern or
  private.operation_stock_permission(p_operation) is null or p_project is null and p_operation not in ('stock_transfer','stock_adjustment','stock_count','stock_reversal') or
  jsonb_typeof(p_target) is distinct from 'object' or not(p_target ?& array['transactionId','context','selection']) or p_target-array['transactionId','context','selection']<>'{}'
  or p_target->'transactionId' is distinct from 'null'::jsonb or jsonb_typeof(p_target->'context') is distinct from 'string' or
  p_target->>'context'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}$'
  or jsonb_typeof(selection) is distinct from 'object' or selection->>'operation' is distinct from p_operation
 then raise exception 'Invalid original stock identity' using errcode='22023';end if;
 keys=case when p_operation='stock_reversal' then array['operation','original'] else array['operation','area','task','package','estimateLine']||
  case when p_operation='stock_purchase_receipt' then array['receipt','destination'] else array['lot','source','sourceBalance']||
   case when p_operation in ('stock_transfer','stock_issue_to_site','stock_return_from_site') then array['destination'] else '{}'::text[] end||
   case p_operation when 'stock_issue_to_site' then array['requestItem'] when 'stock_return_from_site' then array['originalIssue'] else '{}'::text[] end end end;
 if not(selection ?& keys) or selection-keys<>'{}' then raise exception 'Invalid original stock selection' using errcode='22023';end if;
 foreach key in array keys loop
  if key='operation' then continue;end if;
  if key='sourceBalance' then
   balance=selection->key;
   if balance->>'kind'='known' and balance ?& array['kind','proof'] and balance-array['kind','proof']='{}' then
    if not private.operation_stock_proof_valid(balance->'proof','balance') or balance->'proof'->'lotId' is distinct from selection->'lot'->'id' or
     balance->'proof'->'locationId' is distinct from selection->'source'->'id' then raise exception 'Invalid original stock balance proof' using errcode='22023';end if;
   elsif balance->>'kind'='absent' and balance ?& array['kind','lotId','locationId','inventory'] and balance-array['kind','lotId','locationId','inventory']='{}' then
    if not private.operation_stock_proof_valid(balance->'inventory','balance_inventory') or balance->'lotId' is distinct from selection->'lot'->'id' or
     balance->'locationId' is distinct from selection->'source'->'id' or balance->'inventory'->'id' is distinct from balance->'lotId'
     then raise exception 'Invalid original sparse stock seal' using errcode='22023';end if;
   else raise exception 'Invalid original stock balance selection' using errcode='22023';end if;
   continue;
  end if;
  if key in ('area','task','package','estimateLine') and selection->key='null'::jsonb then continue;end if;
  kind=case key when 'source' then 'location' when 'destination' then 'location' when 'requestItem' then 'request_item'
   when 'originalIssue' then 'original_issue' when 'original' then 'reversal' when 'estimateLine' then 'estimate_line' else key end;
  if not private.operation_stock_proof_valid(selection->key,kind) then raise exception 'Invalid original stock reference proof' using errcode='22023';end if;
 end loop;
 fields=private.operation_stock_fields(p_operation);
 if jsonb_typeof(p_values) is distinct from 'object' or not(p_values ?& fields) or p_values-fields<>'{}' then raise exception 'Invalid original raw stock fields' using errcode='22023';end if;
 foreach key in array fields loop
  if jsonb_typeof(p_values->key) is distinct from 'string' or private.project_stage_field_utf16(p_values->>key)>(case when key in ('reason','received_by') then 32768 else 128 end)
   then raise exception 'Invalid original raw stock text' using errcode='22023';end if;
 end loop;
 original=jsonb_build_object('operation',p_operation,'projectId',p_project,'target',p_target,'values',p_values);
 if octet_length(original::text)-private.operation_inspection_json_spaces(original)>131072 then raise exception 'The original stock command exceeds its retention budget' using errcode='22023';end if;
 return original||jsonb_build_object('submissionId',p_submission);
end$$;
create function private.operation_stock_input(p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare result jsonb=jsonb_build_object('idempotency_key',p_submission,'reason',p_values->'reason');selection jsonb=p_target->'selection';key text;part text;raw text;q numeric;
 pattern text='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$';
begin
 if length(btrim(p_values->>'reason')) not between 3 and 3000 then raise exception 'Keep stock reasons between 3 and 3000 characters after ordinary spaces are trimmed' using errcode='22023';end if;
 if p_project is null then
  if p_values->>'project_id'<>'' then raise exception 'Use explicit company stock scope' using errcode='22023';end if;
 else
  if p_values->>'project_id'!~pattern or lower(p_values->>'project_id') is distinct from p_project::text then raise exception 'Use the original stock project' using errcode='22023';end if;
  result=result||jsonb_build_object('project_id',p_values->'project_id');
 end if;
 foreach key in array array['receipt_item_id','lot_id','source_location_id','destination_location_id','request_item_id','original_transaction_id','area_id','task_id','work_package_id','estimate_line_id'] loop
  if not p_values ? key then continue;end if;
  part=case key when 'receipt_item_id' then 'receipt' when 'lot_id' then 'lot' when 'source_location_id' then 'source' when 'destination_location_id' then 'destination'
   when 'request_item_id' then 'requestItem' when 'original_transaction_id' then case when p_operation='stock_reversal' then 'original' else 'originalIssue' end
   when 'area_id' then 'area' when 'task_id' then 'task' when 'work_package_id' then 'package' else 'estimateLine' end;
  raw=p_values->>key;
  if raw='' then
   if key not in ('area_id','task_id','work_package_id','estimate_line_id') or selection->part is distinct from 'null'::jsonb then raise exception 'Review every required and optional stock reference' using errcode='22023';end if;
  else
   if raw!~pattern or selection->part->>'id' is distinct from lower(raw) or p_project is null and key in ('area_id','task_id','work_package_id','estimate_line_id')
    then raise exception 'Review the exact selected stock references' using errcode='22023';end if;
   result=result||jsonb_build_object(key,p_values->key);
  end if;
 end loop;
 if p_values ? 'movement_date' and p_values->>'movement_date'<>'' then perform private.operation_plan_date(p_values->>'movement_date');result=result||jsonb_build_object('movement_date',p_values->'movement_date');end if;
 if p_values ? 'quantity' then
  q=private.finance_decimal(p_values->>'quantity',p_operation='stock_adjustment');
  if q=0 then raise exception 'Use a nonzero stock quantity' using errcode='22023';end if;result=result||jsonb_build_object('quantity',p_values->'quantity');
 end if;
 if p_values ? 'physical_quantity' then perform private.execution_decimal(p_values->>'physical_quantity');result=result||jsonb_build_object('physical_quantity',p_values->'physical_quantity');end if;
 if p_values ? 'received_by' and p_values->>'received_by'<>'' then result=result||jsonb_build_object('received_by',p_values->'received_by');end if;
 if octet_length(result::text)>20000 then raise exception 'Keep canonical stock input within 20000 JSONB bytes' using errcode='22023';end if;return result;
end$$;
create function public.operation_stock_receipt_read(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare original jsonb;stored private.operation_stock_receipts;begin
 original=private.operation_stock_original(p_project,p_operation,p_target,p_values,p_submission);perform private.operation_stock_scope(p_org,p_project);
 select * into stored from private.operation_stock_receipts where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id is distinct from p_project or stored.original is distinct from original then raise exception 'The original stock command changed' using errcode='40001';end if;
 if stored.receipt is null then raise exception 'The original stock command is not yet confirmed' using errcode='40001';end if;return stored.receipt;
end$$;
create function public.operation_stock_commit(p_org uuid,p_project uuid,p_operation text,p_target jsonb,p_values jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare original jsonb;v_receipt jsonb;canonical jsonb;base jsonb;selection jsonb=p_target->'selection';fragments jsonb='{}';fragment jsonb;balance_fragment jsonb;
 key text;v_kind text;tab text;reference_id uuid;actor uuid=auth.uid();saved_id uuid;lot_id uuid;request_id uuid;src uuid;dst uuid;parent_id uuid;
 expected_effects jsonb='[]';actual_effects jsonb;effect_nonce uuid;previous_effect text;actual jsonb;expected jsonb;movement_rows jsonb;movement_expected jsonb='[]';entry jsonb;match jsonb;
 old_tx public.inventory_transactions;old_lot public.inventory_lots;new_lot public.inventory_lots;new_cost public.inventory_lot_costs;new_count public.inventory_counts;
 receipt public.goods_receipt_items;po_line public.purchase_order_items;po public.purchase_orders;cost public.purchase_order_item_costs;contract public.contracts;
 old_request public.material_issue_requests;new_request public.material_issue_requests;request_item public.material_issue_request_items;
 q numeric;balance numeric=0;amount numeric;done numeric;outstanding boolean;any_issue boolean;yr integer;next_number bigint;expected_number text;
 document jsonb;inputs jsonb;nonce text;commitment jsonb;witness jsonb;reason text;movement_date date;raw_kind text=replace(p_operation,'stock_','');
begin
 original=private.operation_stock_original(p_project,p_operation,p_target,p_values,p_submission);
 v_receipt=public.operation_stock_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 perform 1 from private.company_settings_global where id for share;
 if not found then raise exception 'Current company authority unavailable' using errcode='40001';end if;
 perform 1 from private.operation_stock_global where id for share;
 if not found then raise exception 'Current inventory authority unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id=p_org for update;
 if not found then raise exception 'Inventory company unavailable' using errcode='42501';end if;
 v_receipt=public.operation_stock_receipt_read(p_org,p_project,p_operation,p_target,p_values,p_submission);if v_receipt is not null then return v_receipt;end if;
 canonical=private.operation_stock_input(p_project,p_operation,p_target,p_values,p_submission);
 if exists(select 1 from public.inventory_transactions where organization_id=p_org and idempotency_key=p_submission)
  then raise exception 'This canonical stock key belongs to a different original delivery' using errcode='40001';end if;
 begin
  perform 1 from public.profiles where id=actor for share nowait;
  perform 1 from public.organization_memberships where organization_id=p_org and user_id=actor for share nowait;
  perform 1 from public.projects where organization_id=p_org and id=p_project for share nowait;
  perform 1 from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor order by id for share nowait;
  perform 1 from private.operation_stock_company_sources where organization_id=p_org and (id=p_org or id=actor) order by kind,id for share nowait;
  perform 1 from private.operation_stock_sources where organization_id=p_org and (kind='projects' and id=p_project or kind='project_execution_members' and
   id in(select id from public.project_execution_members where organization_id=p_org and project_id=p_project and user_id=actor)) order by kind,id for share nowait;
  if p_operation<>'stock_reversal' then perform 1 from public.organization_quotation_settings where organization_id=p_org for share nowait;end if;
  for key in select jsonb_object_keys(selection) order by 1 loop
   if key in ('operation','sourceBalance') or selection->key='null'::jsonb then continue;end if;
   reference_id=(selection->key->>'id')::uuid;
   tab=case key when 'receipt' then 'goods_receipt_items' when 'lot' then 'inventory_lots' when 'source' then 'inventory_locations' when 'destination' then 'inventory_locations'
    when 'requestItem' then 'material_issue_request_items' when 'originalIssue' then 'inventory_transactions' when 'original' then 'inventory_transactions'
    when 'area' then 'project_areas' when 'task' then 'project_tasks' when 'package' then 'work_packages' else 'execution_estimate_lines' end;
   execute format('select id from public.%I where organization_id=$1 and id=$2 for share nowait',tab) using p_org,reference_id;
   perform 1 from private.operation_stock_sources where organization_id=p_org and id=reference_id order by kind,id for share nowait;
   if key='receipt' then
    select * into receipt from public.goods_receipt_items where organization_id=p_org and id=reference_id;
    perform 1 from public.goods_receipts where organization_id=p_org and id=receipt.receipt_id for share nowait;
    select * into po_line from public.purchase_order_items where organization_id=p_org and id=receipt.po_item_id for share nowait;
    select * into po from public.purchase_orders where organization_id=p_org and id=po_line.po_id for share nowait;
    select * into cost from public.purchase_order_item_costs where organization_id=p_org and item_id=po_line.id for share nowait;
    select * into contract from public.contracts where organization_id=p_org and id=po.contract_id for share nowait;
    perform 1 from private.operation_stock_sources where organization_id=p_org and id in(receipt.receipt_id,po_line.id,po.id,cost.id,contract.id) order by kind,id for share nowait;
   elsif key='requestItem' then
    select * into request_item from public.material_issue_request_items where organization_id=p_org and id=reference_id;
    request_id=request_item.request_id;
   elsif key in ('original','originalIssue') then
    select * into old_tx from public.inventory_transactions where organization_id=p_org and id=reference_id;
    if (select count(*) from(select 1 from public.inventory_movements where organization_id=p_org and transaction_id=reference_id limit 501)x)>500 then
     raise exception 'The complete selected stock movement set exceeds its review capacity' using errcode='40001';end if;
    perform 1 from public.inventory_movements where organization_id=p_org and transaction_id=reference_id order by id for share nowait;
    if key='original' then
     perform 1 from public.inventory_locations l where organization_id=p_org and id in(select location_id from public.inventory_movements where transaction_id=reference_id) order by id for share nowait;
     perform 1 from private.operation_stock_pairs p where p.organization_id=p_org and exists(select 1 from public.inventory_movements m where m.transaction_id=reference_id and m.lot_id=p.lot_id and m.location_id=p.location_id) order by p.id for share nowait;
     if old_tx.request_item_id is not null then select i.request_id into request_id from public.material_issue_request_items i where id=old_tx.request_item_id;end if;
    end if;
   elsif key='estimateLine' then
    select revision_id into parent_id from public.execution_estimate_lines where organization_id=p_org and id=reference_id;
    perform 1 from public.execution_estimate_revisions where organization_id=p_org and id=parent_id for share nowait;
    perform 1 from private.operation_stock_sources where organization_id=p_org and kind='execution_estimate_revisions' and id=parent_id for share nowait;
   end if;
  end loop;
  if request_id is not null then
   select * into old_request from public.material_issue_requests r where organization_id=p_org and id=request_id for update nowait;
   if (select count(*) from(select 1 from public.material_issue_request_items i where organization_id=p_org and i.request_id=old_request.id limit 501)x)>500 then
    raise exception 'The complete linked request exceeds its review capacity' using errcode='40001';end if;
   perform 1 from public.material_issue_request_items i where organization_id=p_org and i.request_id=old_request.id order by id for share nowait;
   perform 1 from private.operation_stock_sources where organization_id=p_org and (id=old_request.id or id in(select i.id from public.material_issue_request_items i where i.request_id=old_request.id)) order by kind,id for share nowait;
  end if;
  if selection ? 'sourceBalance' then
   if selection->'sourceBalance'->>'kind'='known' then
    perform 1 from private.operation_stock_pairs where organization_id=p_org and id=(selection->'sourceBalance'->'proof'->>'id')::uuid for share nowait;
   else
    perform 1 from private.operation_stock_sources where organization_id=p_org and kind='balance_inventory' and id=(selection->'lot'->>'id')::uuid for share nowait;
   end if;
  end if;
  select extract(year from now() at time zone default_timezone)::integer into yr from public.organizations where id=p_org;
  select last_number+1 into next_number from private.finance_sequences where organization_id=p_org and kind='inventory' and year=yr for update nowait;
  next_number=coalesce(next_number,1);expected_number='MOV-'||yr||'-'||lpad(next_number::text,greatest(6,length(next_number::text)),'0');
  if exists(select 1 from public.inventory_transactions where organization_id=p_org and number=expected_number) then raise exception 'The next canonical inventory number is unavailable' using errcode='40001';end if;
 exception when lock_not_available then raise exception 'The stock reference, balance or authority is changing. Review the retained original after that change.' using errcode='40001';
 end;
 -- Revalidate only the captured base and selected fragments. Later unrelated
 -- choices or ordinary stock inserts cannot rewrite this original.
 base=private.operation_stock_base(p_org,p_project,p_operation);
 if base is null or base->>'context' is distinct from p_target->>'context' then raise exception 'The stock action authority changed. Review the retained original.' using errcode='40001';end if;
 if base->'canCreate' is distinct from 'true'::jsonb then raise exception 'Current inventory action permission is required' using errcode='42501';end if;
 for key in select jsonb_object_keys(selection) order by 1 loop
  if key in ('operation','sourceBalance') then continue;end if;fragment=null;
  if selection->key<>'null'::jsonb then
   v_kind=case key when 'source' then 'location' when 'destination' then 'location' when 'requestItem' then 'request_item'
    when 'originalIssue' then 'original_issue' when 'original' then 'reversal' when 'estimateLine' then 'estimate_line' else key end;
   fragment=private.operation_stock_fragment(p_org,p_project,base->>'fragmentContext',v_kind,(selection->key->>'id')::uuid);
   if fragment is null or fragment->'proof' is distinct from selection->key then raise exception 'A selected stock reference changed. Review the retained original.' using errcode='40001';end if;
  end if;
  fragments=fragments||jsonb_build_object(key,fragment);
 end loop;
 if selection ? 'sourceBalance' then
  if selection->'sourceBalance'->>'kind'='known' then
   balance_fragment=private.operation_stock_fragment(p_org,p_project,base->>'fragmentContext','balance',(selection->'sourceBalance'->'proof'->>'id')::uuid);
   if balance_fragment is null or balance_fragment->'proof' is distinct from selection->'sourceBalance'->'proof' then raise exception 'The reviewed stock balance changed' using errcode='40001';end if;
   balance=(balance_fragment->'body'->>'quantity')::numeric;
  else
   balance_fragment=private.operation_stock_fragment(p_org,p_project,base->>'fragmentContext','balance_inventory',(selection->'lot'->>'id')::uuid);
   if balance_fragment is null or balance_fragment->'proof' is distinct from selection->'sourceBalance'->'inventory' or
    balance_fragment->'body'->'knownLocationIds' ? (selection->'source'->>'id') or
    exists(select 1 from private.operation_stock_pairs sp where organization_id=p_org and sp.lot_id=(selection->'lot'->>'id')::uuid and location_id=(selection->'source'->>'id')::uuid)
    then raise exception 'The reviewed absent stock pair changed' using errcode='40001';end if;
   balance=private.ops_balance(p_org,(selection->'source'->>'id')::uuid,(selection->'lot'->>'id')::uuid);
   if balance<>0 then raise exception 'The absent stock pair is not empty' using errcode='40001';end if;
  end if;
 end if;
 reason=btrim(canonical->>'reason');movement_date=case when p_operation='stock_reversal' then current_date else coalesce((canonical->>'movement_date')::date,current_date) end;
 src=(canonical->>'source_location_id')::uuid;dst=(canonical->>'destination_location_id')::uuid;
 if p_operation='stock_purchase_receipt' then q=receipt.accepted_quantity::numeric;amount=round(cost.total::numeric*q/po_line.quantity::numeric,contract.precision);
 elsif p_operation<>'stock_reversal' then
  lot_id=(canonical->>'lot_id')::uuid;select * into old_lot from public.inventory_lots where organization_id=p_org and id=lot_id;
  q=case when p_operation='stock_count' then private.execution_decimal(canonical->>'physical_quantity')-balance else private.finance_decimal(canonical->>'quantity',p_operation='stock_adjustment') end;
  if q<>0 then perform private.finance_decimal(trim_scale(q)::text,true);end if;
 end if;
 if p_operation<>'stock_reversal' then
  inputs=private.operation_stock_document_inputs(p_org,p_project);
  select s.nonce into nonce from private.operation_stock_company_sources s where organization_id=p_org and kind='document' and id=actor;
  commitment=private.operation_stock_document_commitment(nonce,inputs::text);
  if commitment is distinct from base->'documentCommitment' then raise exception 'The reviewed stock document inputs changed' using errcode='40001';end if;
  witness=jsonb_build_object('nonce',nonce,'inputsText',inputs::text);
 end if;
 if exists(select 1 from private.operation_stock_effect_sessions where transaction_id=txid_current()) then raise exception 'Nested canonical stock delivery is unavailable' using errcode='40001';end if;
 -- Current canonical stock effects are immediate. A future deferred business
 -- trigger must be integrated into exact verification before it can run after
 -- this bounded journal is closed; do not alter the caller's constraint modes.
 if exists(select 1 from pg_catalog.pg_trigger where tgdeferrable and not tgisinternal and tgrelid=any(array[
  'public.inventory_transactions'::regclass,'public.inventory_movements'::regclass,'public.inventory_lots'::regclass,
  'public.inventory_lot_costs'::regclass,'public.inventory_counts'::regclass,'public.material_issue_requests'::regclass,
  'public.material_issue_request_items'::regclass])) then raise exception 'Deferred stock effects require explicit canonical verification' using errcode='40001';end if;
 previous_effect=current_setting('business_os.operation_stock_effect',true);
 insert into private.operation_stock_effect_sessions(transaction_id,organization_id,actor_id,submission_id) values(txid_current(),p_org,actor,p_submission) returning operation_stock_effect_sessions.nonce into effect_nonce;
 perform set_config('business_os.operation_stock_effect',effect_nonce::text,true);
 insert into private.operation_stock_receipts(organization_id,actor_id,submission_id,project_id,original) values(p_org,actor,p_submission,p_project,original);
 saved_id=public.operations_stock(p_org,raw_kind,canonical);
 select to_jsonb(t) into actual from public.inventory_transactions t where organization_id=p_org and id=saved_id;
 if p_operation='stock_reversal' then
  src=old_tx.destination_location_id;dst=old_tx.source_location_id;
  document=old_tx.document_snapshot||jsonb_build_object('number',expected_number,'kind','reversal','reason',reason,'date',current_date);
 else
  if p_operation='stock_purchase_receipt' then
   select * into new_lot from public.inventory_lots where organization_id=p_org and receipt_item_id=receipt.id;lot_id=new_lot.id;
   expected=jsonb_build_object('id',lot_id,'organization_id',p_org,'receipt_item_id',receipt.id,'variant_id',po_line.variant_id,'unit',po_line.unit,
    'received_quantity',receipt.accepted_quantity,'label',po_line.description,'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
   if to_jsonb(new_lot) is distinct from expected then raise exception 'The exact received inventory lot was not acknowledged' using errcode='40001';end if;
   expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','inventory_lots','operation','INSERT','id',lot_id,'before',null,'after',expected));
   select * into new_cost from public.inventory_lot_costs c where organization_id=p_org and c.lot_id=new_lot.id;
   expected=jsonb_build_object('id',new_cost.id,'organization_id',p_org,'lot_id',lot_id,'currency',contract.currency,'total_cost',trim_scale(amount)::text,
    'precision',contract.precision,'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
   if new_cost.id is null or to_jsonb(new_cost) is distinct from expected then raise exception 'The exact private inventory cost basis was not acknowledged' using errcode='40001';end if;
   expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','inventory_lot_costs','operation','INSERT','id',new_cost.id,'before',null,'after',expected));old_lot=new_lot;
  end if;
  document=inputs->'header'||jsonb_build_object('number',expected_number,'kind',raw_kind,'date',movement_date,'material',old_lot.label,'quantity',trim_scale(abs(q))::text,
   'unit',old_lot.unit,'source',fragments->'source'->'body'->'record'->'name','destination',fragments->'destination'->'body'->'record'->'name',
   'reason',reason,'issued_by',inputs->'issuedBy','received_by',coalesce(canonical->>'received_by',''));
 end if;
 expected=jsonb_build_object('id',saved_id,'organization_id',p_org,'project_id',p_project,'number',expected_number,'kind',raw_kind,
  'source_location_id',src,'destination_location_id',dst,'request_item_id',case when p_operation='stock_issue_to_site' then canonical->'request_item_id' end,
  'original_transaction_id',case when p_operation in ('stock_return_from_site','stock_reversal') then canonical->'original_transaction_id' end,
  'area_id',canonical->'area_id','task_id',canonical->'task_id','work_package_id',canonical->'work_package_id','estimate_line_id',canonical->'estimate_line_id',
  'movement_date',movement_date,'reason',reason,'received_by',coalesce(canonical->>'received_by',''),'idempotency_key',p_submission,
  'request_hash',md5(raw_kind||canonical::text),'document_snapshot',document,'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
 expected=to_jsonb(jsonb_populate_record(null::public.inventory_transactions,expected));
 if actual is distinct from expected then raise exception 'The exact canonical stock transaction was not acknowledged' using errcode='40001';end if;
 expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','inventory_transactions','operation','INSERT','id',saved_id,'before',null,'after',expected));
 if p_operation='stock_reversal' then
  select coalesce(jsonb_agg(jsonb_build_object('lot_id',m.lot_id,'location_id',m.location_id,'quantity',trim_scale(-m.quantity::numeric)::text) order by m.id),'[]') into movement_expected
   from public.inventory_movements m where transaction_id=old_tx.id;
 elsif q<>0 then
  if src is not null then movement_expected=movement_expected||jsonb_build_array(jsonb_build_object('lot_id',lot_id,'location_id',src,'quantity',trim_scale(case when p_operation in ('stock_adjustment','stock_count') then q else -q end)::text));end if;
  if dst is not null then movement_expected=movement_expected||jsonb_build_array(jsonb_build_object('lot_id',lot_id,'location_id',dst,'quantity',trim_scale(q)::text));end if;
 end if;
 select coalesce(jsonb_agg(to_jsonb(m) order by id),'[]') into movement_rows from public.inventory_movements m where organization_id=p_org and transaction_id=saved_id;
 if jsonb_array_length(movement_rows)<>jsonb_array_length(movement_expected) then raise exception 'The complete canonical stock movement set was not acknowledged' using errcode='40001';end if;
 for entry in select jsonb_array_elements(movement_rows) loop
  select x into match from jsonb_array_elements(movement_expected)x where x->'lot_id'=entry->'lot_id' and x->'location_id'=entry->'location_id';
  expected=match||jsonb_build_object('id',entry->'id','organization_id',p_org,'project_id',p_project,'transaction_id',saved_id,'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
  if match is null or entry is distinct from expected then raise exception 'The exact stock movement row was not acknowledged' using errcode='40001';end if;
  expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','inventory_movements','operation','INSERT','id',entry->'id','before',null,'after',expected));
 end loop;
 if p_operation='stock_count' then
  select * into new_count from public.inventory_counts where organization_id=p_org and transaction_id=saved_id;
  expected=jsonb_build_object('id',new_count.id,'organization_id',p_org,'location_id',src,'lot_id',lot_id,'system_quantity',trim_scale(balance)::text,
   'physical_quantity',canonical->'physical_quantity','transaction_id',saved_id,'reason',reason,'version',1,'created_by',actor,'created_at',now(),'updated_at',now());
  if new_count.id is null or to_jsonb(new_count) is distinct from expected then raise exception 'The exact private stock count was not acknowledged' using errcode='40001';end if;
  expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','inventory_counts','operation','INSERT','id',new_count.id,'before',null,'after',expected));
 end if;
 if request_id is not null then
  select bool_or(i.quantity::numeric>coalesce(x.issued,0)),bool_or(coalesce(x.issued,0)>0) into outstanding,any_issue from public.material_issue_request_items i left join lateral(
   select sum(-m.quantity::numeric) issued from public.inventory_transactions t join public.inventory_movements m on m.transaction_id=t.id and m.location_id=t.source_location_id
   where t.request_item_id=i.id and not exists(select 1 from public.inventory_transactions r where r.kind='reversal' and r.original_transaction_id=t.id))x on true where i.organization_id=p_org and i.request_id=old_request.id;
  expected=to_jsonb(old_request)||jsonb_build_object('status',case when not outstanding then 'fully_issued' when any_issue then 'partially_issued' else 'approved' end,'version',old_request.version+1,'updated_at',now());
  select * into new_request from public.material_issue_requests where organization_id=p_org and id=old_request.id;
  if to_jsonb(new_request) is distinct from expected then raise exception 'The exact linked request refresh was not acknowledged' using errcode='40001';end if;
  expected_effects=expected_effects||jsonb_build_array(jsonb_build_object('table','material_issue_requests','operation','UPDATE','id',old_request.id,'before',to_jsonb(old_request),'after',expected));
 end if;
 select coalesce(jsonb_agg(e.effect order by e.effect->>'table',e.effect->>'id',e.effect->>'operation',e.id),'[]') into actual_effects from private.operation_stock_effects e where e.nonce=effect_nonce;
 select coalesce(jsonb_agg(x order by x->>'table',x->>'id',x->>'operation'),'[]') into expected_effects from jsonb_array_elements(expected_effects)x;
 if actual_effects is distinct from expected_effects then raise exception 'The canonical inventory change produced an unexpected public or private effect' using errcode='40001';end if;
 delete from private.operation_stock_effect_sessions j where j.nonce=effect_nonce and transaction_id=txid_current() and organization_id=p_org and actor_id=actor and submission_id=p_submission;
 if not found then raise exception 'The canonical stock effect session changed' using errcode='40001';end if;
 perform set_config('business_os.operation_stock_effect',coalesce(previous_effect,''),true);
 v_receipt=jsonb_build_object('organization_id',p_org,'actor_id',actor,'project_id',p_project,'submission_id',p_submission,'operation',p_operation,'target',p_target,'values',p_values,
  'result',jsonb_build_object('entity','inventory_transactions','id',saved_id,'kind',raw_kind,'record',actual,'movements',movement_rows,
   'effects',jsonb_build_object('lotCreated',p_operation='stock_purchase_receipt','privateCostCreated',p_operation='stock_purchase_receipt','countRecorded',p_operation='stock_count','requestRefreshed',request_id is not null),
   'documentCommitment',commitment,'documentWitness',witness));
 if octet_length(v_receipt::text)>2097152 then raise exception 'The exact stock acknowledgment exceeds its retention budget' using errcode='40001';end if;
 update private.operation_stock_receipts set receipt=v_receipt,completed_at=now() where organization_id=p_org and actor_id=actor and submission_id=p_submission;return v_receipt;
end$$;

-- Existing confirmation, customer guards, deletion order and return shape are preserved.
-- Only exact stock proof preparation and transactional cleanup are added.
CREATE OR REPLACE FUNCTION public.owner_test_data_reset_execute(
 p_org uuid,p_phrase text,p_signature text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=''
AS $f$
DECLARE
 v_preview jsonb; v_company text; target regclass; removed bigint;
 step_deleted bigint; remaining bigint; pass integer;
BEGIN
 IF NOT private.owner_test_reset_allowed(p_org) THEN
  RAISE EXCEPTION 'Owner-only test data reset' USING ERRCODE='42501'; END IF;
 IF length(coalesce(p_phrase,''))>220 OR length(coalesce(p_signature,''))<>32 THEN
  RAISE EXCEPTION 'Invalid confirmation' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(
   pg_catalog.hashtext('business_os_test_reset'),pg_catalog.hashtext(p_org::text));
 SELECT name INTO v_company FROM public.organizations WHERE id=p_org FOR UPDATE;
 IF v_company IS NULL OR p_phrase IS DISTINCT FROM 'RESET '||v_company THEN
   RAISE EXCEPTION 'Type RESET followed by the exact company name'
     USING ERRCODE='22023'; END IF;
 v_preview:=public.owner_test_data_reset_preview(p_org);
 IF p_signature IS DISTINCT FROM v_preview->>'signature' THEN
   RAISE EXCEPTION 'Data changed. Refresh your reset preview before retrying'
     USING ERRCODE='40001'; END IF;
 -- All bypasses additionally verify this owner's membership and tenant.
 -- set_config(...,true) is local to this transaction (never global).
 PERFORM private.operation_stock_reset_prepare(p_org);
 PERFORM pg_catalog.set_config('business_os.test_reset_org',p_org::text,true);
 -- Break the three known circular relationships *inside this reset transaction*.
 -- Quotations -> current revision uses a deferrable FK; these two non-
 -- deferrable references are nullable and may be cleared before deletion.
 SET CONSTRAINTS ALL DEFERRED;
 UPDATE public.execution_estimates SET current_approved_revision_id=NULL
   WHERE organization_id=p_org AND current_approved_revision_id IS NOT NULL;
 UPDATE public.material_variants SET active_conversion_id=NULL
   WHERE organization_id=p_org AND active_conversion_id IS NOT NULL;
 -- Tenantless descendants: delete ONLY rows linked to this organization's parents.
 DELETE FROM private.automation_email_payloads c USING public.email_deliveries p
   WHERE c.delivery_id=p.id AND p.organization_id=p_org;
 DELETE FROM private.gst_invoice_document_layouts c USING private.gst_business_documents p
   WHERE c.document_id=p.id AND p.organization_id=p_org;
 DELETE FROM private.quotation_public_limits c USING public.quotation_share_links p
   WHERE c.share_id=p.id AND p.organization_id=p_org;
 DELETE FROM private.quotation_share_secrets c USING public.quotation_share_links p
   WHERE c.share_id=p.id AND p.organization_id=p_org;
 -- FK-aware retry. Unexpected cycles/triggers FAIL the entire transaction;
 -- never leave a partially emptied business workspace.
 FOR pass IN 1..150 LOOP
   step_deleted:=0;
   FOREACH target IN ARRAY private.test_reset_targets() LOOP
     IF target=ANY(ARRAY[
      'private.automation_email_payloads'::regclass,
      'private.gst_invoice_document_layouts'::regclass,
      'private.quotation_public_limits'::regclass,
      'private.quotation_share_secrets'::regclass]) THEN CONTINUE; END IF;
     BEGIN
       EXECUTE format('DELETE FROM %s WHERE organization_id=$1',target) USING p_org;
       GET DIAGNOSTICS removed=ROW_COUNT;
       step_deleted:=step_deleted+removed;
     EXCEPTION WHEN foreign_key_violation THEN
       NULL;
     END;
   END LOOP;
   SELECT COALESCE(sum(value::bigint),0) INTO remaining
     FROM jsonb_each_text(private.test_reset_counts(p_org));
   EXIT WHEN remaining=0;
   IF step_deleted=0 THEN
      RAISE EXCEPTION 'Deletion blocked by dependent data; entire reset rolled back'
       USING ERRCODE='23503'; END IF;
 END LOOP;
 IF remaining<>0 THEN
   RAISE EXCEPTION 'Reset incomplete; entire reset rolled back'
     USING ERRCODE='23503'; END IF;
 INSERT INTO public.audit_logs(actor_user_id,organization_id,action,entity_type,entity_id,metadata)
 VALUES(auth.uid(),p_org,'organization.test_data_reset','organization',p_org::text,
  jsonb_build_object('deleted_rows',(v_preview->>'total')::bigint));
 DELETE FROM private.operation_stock_reset_sessions WHERE transaction_id=txid_current() AND organization_id=p_org AND actor_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'The confirmed stock reset proof changed' USING ERRCODE='40001'; END IF;
 PERFORM pg_catalog.set_config('business_os.test_reset_org','',true);
 RETURN jsonb_build_object('success',true,'deleted_rows',(v_preview->>'total')::bigint);
END;$f$;

do $feed$ declare tab regclass;begin
 foreach tab in array array['private.operation_stock_company_sources'::regclass,'private.operation_stock_sources'::regclass,'private.operation_stock_pairs'::regclass,'private.operation_stock_receipts'::regclass,'private.operation_stock_effect_sessions'::regclass,'private.operation_stock_effects'::regclass,'private.operation_stock_reset_sessions'::regclass,'private.operation_stock_reset_rows'::regclass] loop
  insert into private.mobile_project_feed_dependencies(relation,mode) values(tab,'tenant');
  execute format('create trigger mobile_project_feed_changed after insert or update or delete on %s for each row execute function private.mobile_project_feed_changed(''tenant'')',tab);
  execute format('create trigger mobile_project_feed_truncated after truncate on %s for each statement execute function private.mobile_project_feed_truncated()',tab);
 end loop;
 insert into private.mobile_project_feed_dependencies(relation,mode) values('private.operation_stock_global'::regclass,'global');
 create trigger mobile_project_feed_changed after insert or update or delete on private.operation_stock_global for each row execute function private.mobile_project_feed_changed('global');
 create trigger mobile_project_feed_truncated after truncate on private.operation_stock_global for each statement execute function private.mobile_project_feed_truncated();
 perform private.mobile_project_feed_enqueue('global');
end$feed$;
do $private$ declare f record;begin
 for f in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname like 'operation_stock_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 end loop;
end$private$;
revoke all on function public.operation_stock_context(uuid,uuid),public.operation_stock_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_stock_commit(uuid,uuid,text,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.operation_stock_context(uuid,uuid),public.operation_stock_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid),public.operation_stock_commit(uuid,uuid,text,jsonb,jsonb,uuid) to authenticated;
comment on function public.operation_stock_context(uuid,uuid) is '@nullable-args: p_project';
comment on function public.operation_stock_receipt_read(uuid,uuid,text,jsonb,jsonb,uuid) is '@nullable-args: p_project';
comment on function public.operation_stock_commit(uuid,uuid,text,jsonb,jsonb,uuid) is '@nullable-args: p_project';
do $reset$ declare entries text;targets regclass[]=private.test_reset_targets()||array['private.operation_stock_sources'::regclass,'private.operation_stock_pairs'::regclass,'private.operation_stock_receipts'::regclass,'private.operation_stock_effects'::regclass,'private.operation_stock_effect_sessions'::regclass];begin
 select string_agg(quote_literal(format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord) into entries
 from unnest(targets) with ordinality t(target,ord) join pg_class c on c.oid=t.target join pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $body$ select array[%s]::regclass[] $body$$def$,entries);
end$reset$;
commit;
