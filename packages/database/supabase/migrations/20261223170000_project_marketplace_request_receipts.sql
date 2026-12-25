-- A retained material request binds the exact demand and published offer. Only
-- the existing project/canonical marketplace writers create supplier orders.
begin;

create table private.project_marketplace_request_epochs (
 kind text not null check(kind in ('material','product','seller','organization','industry','project','site')),
 entity_id uuid not null,
 generation uuid not null default gen_random_uuid(),
 version bigint not null default 0 check(version>=0),
 primary key(kind,entity_id)
);
create table private.project_marketplace_request_receipts (
 organization_id uuid not null,
 actor_id uuid not null references public.profiles(id),
 submission_id uuid not null,
 project_id uuid not null,
 request jsonb not null check(jsonb_typeof(request)='object'),
 order_id uuid references private.marketplace_orders(id),
 receipt jsonb,
 created_at timestamptz not null default now(),
 completed_at timestamptz,
 primary key(organization_id,actor_id,submission_id),
 foreign key(organization_id,project_id) references public.projects(organization_id,id) on delete cascade,
 check((receipt is null and order_id is null and completed_at is null) or
  (receipt is not null and order_id is not null and completed_at is not null and jsonb_typeof(receipt)='object'))
);
do $migration$
declare t text;
begin
 foreach t in array array['project_marketplace_request_epochs','project_marketplace_request_receipts'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated',t);
  execute format('create policy deny_direct_marketplace_request on private.%I as restrictive for all to anon,authenticated using(false) with check(false)',t);
 end loop;
end$migration$;

-- Counters change in the same transaction as each canonical row, never on a
-- read. Updates already own that row's write lock; dispatch locks the same
-- rows through receipt commit. Rollback restores the counter, while deletion
-- and reinsertion of the same ID creates a different generation.
create function private.project_marketplace_request_epoch_changed()
returns trigger language plpgsql security definer set search_path='' as $$
declare old_id uuid;new_id uuid;
begin
 if tg_op<>'INSERT' then old_id=(to_jsonb(old)->>tg_argv[1])::uuid;end if;
 if tg_op<>'DELETE' then new_id=(to_jsonb(new)->>tg_argv[1])::uuid;end if;
 if tg_op='DELETE' or (tg_op='UPDATE' and new_id<>old_id) then
  delete from private.project_marketplace_request_epochs where kind=tg_argv[0] and entity_id=old_id;
 end if;
 if tg_op='INSERT' or (tg_op='UPDATE' and new_id<>old_id) then
  insert into private.project_marketplace_request_epochs(kind,entity_id) values(tg_argv[0],new_id)
   on conflict(kind,entity_id) do update set generation=gen_random_uuid(),version=0;
 elsif tg_op='UPDATE' and to_jsonb(new) is distinct from to_jsonb(old) then
  update private.project_marketplace_request_epochs set version=version+1 where kind=tg_argv[0] and entity_id=new_id;
  if not found then raise exception 'Marketplace source generation unavailable' using errcode='40001';end if;
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end$$;
do $migration$
declare t record;
begin
 for t in select * from (values
  ('private.site_material_needs','material','id'),
  ('private.marketplace_products','product','id'),
  ('private.marketplace_sellers','seller','id'),
  ('public.organizations','organization','id'),
  ('public.industries','industry','id'),
  ('public.projects','project','id'),
  ('private.site_state','site','project_id')
 ) as x(tab,kind,id_column) loop
  -- DDL takes the table lock before seeding, closing an insert/backfill gap.
  execute format('create trigger marketplace_request_epoch after insert or update or delete on %s for each row execute function private.project_marketplace_request_epoch_changed(%L,%L)',t.tab,t.kind,t.id_column);
  execute format('insert into private.project_marketplace_request_epochs(kind,entity_id) select %L,%I from %s',t.kind,t.id_column,t.tab);
 end loop;
end$migration$;

create function private.project_marketplace_request_scope(p_org uuid,p_project uuid)
returns void language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or p_org is null or p_project is null
  or not coalesce(private.site_access(p_org,p_project),false)
 then raise exception 'Project supplier requests unavailable' using errcode='42501';end if;
end$$;

create function private.project_marketplace_request_target(p_org uuid,p_project uuid,p_material uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('materialId',n.id,'item',n.item,'quantity',n.quantity::numeric(16,3)::text,
  'unit',n.unit,'version',m.version,'context',m.generation::text||':'||md5(jsonb_build_array(
   p.generation,p.version,s.generation,s.version,b.generation,b.version)::text))
 from private.site_material_needs n
 join private.project_marketplace_request_epochs m on m.kind='material' and m.entity_id=n.id
 join private.project_marketplace_request_epochs p on p.kind='project' and p.entity_id=n.project_id
 join private.project_marketplace_request_epochs s on s.kind='site' and s.entity_id=n.project_id
 join private.project_marketplace_request_epochs b on b.kind='organization' and b.entity_id=n.organization_id
 where n.organization_id=p_org and n.project_id=p_project and n.id=p_material
  and n.status='approved' and n.quantity<=1000000
  and not exists(select 1 from private.marketplace_orders o where o.id=n.marketplace_order_id
   and o.buyer_organization_id=p_org and o.status in ('requested','accepted'))
$$;
create function private.project_marketplace_request_offer(p_org uuid,p_product uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('productId',p.id,'name',p.name,'sku',p.sku,'unit',p.unit,
  'price',p.price::numeric(14,2)::text,'minQuantity',p.minimum_quantity::numeric(14,3)::text,
  'currency',p.currency,'sellerId',s.id,'sellerOrganizationId',s.organization_id,'sellerName',s.display_name,
  'version',ep.version,'context',ep.generation::text||':'||md5(jsonb_build_array(
    es.generation,es.version,so.generation,so.version,b.generation,b.version,i.generation,i.version)::text))
 from private.marketplace_products p
 join private.marketplace_sellers s on s.id=p.seller_id and s.status='approved'
 join public.organizations seller_org on seller_org.id=s.organization_id and seller_org.status in ('active','trial')
 join public.organizations buyer on buyer.id=p_org and buyer.status in ('active','trial') and buyer.default_currency=p.currency
 join public.industries industry on industry.id=p.industry_id and industry.status='active'
 join private.project_marketplace_request_epochs ep on ep.kind='product' and ep.entity_id=p.id
 join private.project_marketplace_request_epochs es on es.kind='seller' and es.entity_id=s.id
 join private.project_marketplace_request_epochs so on so.kind='organization' and so.entity_id=s.organization_id
 join private.project_marketplace_request_epochs b on b.kind='organization' and b.entity_id=p_org
 join private.project_marketplace_request_epochs i on i.kind='industry' and i.entity_id=p.industry_id
 where p.id=p_product and p.status='published' and s.organization_id<>p_org
$$;

create function public.project_marketplace_request_context(p_org uuid,p_project uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare visible jsonb;catalog jsonb;v_sources jsonb='[]';v_offers jsonb='[]';
 v_source jsonb;v_offer jsonb;row record;can_submit boolean;
begin
 perform private.project_marketplace_request_scope(p_org,p_project);
 can_submit=coalesce(private.has_permission(p_org,'purchase.manage'),false)
  and coalesce(private.has_permission(p_org,'purchase.view'),false)
  and coalesce(private.project_material_can_order(p_org,p_project),false)
  and exists(select 1 from private.site_state where organization_id=p_org and project_id=p_project and stage='execution');
 if not can_submit then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
   'can_submit',false,'sources',v_sources,'offers',v_offers,'reason',null);
 end if;
 -- The canonical role-filtered material inventory owns visibility, including
 -- its existing finite discovery window. A hidden material is never a grant.
 visible=public.project_site_read(p_org,p_project)->'materials';
 if jsonb_typeof(visible) is distinct from 'array' or jsonb_array_length(visible)>250
  or (select count(distinct x->>'id') from jsonb_array_elements(visible) x)<>jsonb_array_length(visible)
 then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
   'sources','[]'::jsonb,'offers','[]'::jsonb,'reason','The complete visible material inventory could not be confirmed.');
 end if;
 for row in select n.id from private.site_material_needs n
  where n.organization_id=p_org and n.project_id=p_project and n.status='approved' and n.quantity<=1000000
   and exists(select 1 from jsonb_array_elements(visible) v where (v->>'id')::uuid=n.id)
   and not exists(select 1 from private.marketplace_orders o where o.id=n.marketplace_order_id
    and o.buyer_organization_id=p_org and o.status in ('requested','accepted')) order by n.id loop
  v_source=private.project_marketplace_request_target(p_org,p_project,row.id);
  if v_source is null or (v_source->>'version')::bigint>2147483646 then
   return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
    'sources','[]'::jsonb,'offers','[]'::jsonb,'reason','A current material generation could not be confirmed.');
  end if;
  v_sources=v_sources||jsonb_build_array(v_source);
 end loop;
 -- marketplace_catalog defines the authoritative latest-100 discovery window.
 -- We preserve that exact inventory and then apply buyer currency/self checks.
 catalog=public.marketplace_catalog(p_org);
 if jsonb_typeof(catalog) is distinct from 'array' or jsonb_array_length(catalog)>100
  or (select count(distinct x->>'id') from jsonb_array_elements(catalog) x)<>jsonb_array_length(catalog)
 then
  return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
   'sources','[]'::jsonb,'offers','[]'::jsonb,'reason','The complete supplier discovery inventory could not be confirmed.');
 end if;
 for row in select p.id from private.marketplace_products p
  join private.marketplace_sellers s on s.id=p.seller_id
  join public.organizations b on b.id=p_org
  where exists(select 1 from jsonb_array_elements(catalog) x where (x->>'id')::uuid=p.id)
   and p.currency=b.default_currency and s.organization_id<>p_org order by p.id loop
  v_offer=private.project_marketplace_request_offer(p_org,row.id);
  if v_offer is null or (v_offer->>'version')::bigint>2147483646 then
   return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',false,'can_submit',false,
    'sources','[]'::jsonb,'offers','[]'::jsonb,'reason','A current supplier offer generation could not be confirmed.');
  end if;
  v_offers=v_offers||jsonb_build_array(v_offer);
 end loop;
 return jsonb_build_object('organization_id',p_org,'project_id',p_project,'complete',true,
  'can_submit',true,'sources',v_sources,'offers',v_offers,'reason',null);
end$$;

create function private.project_marketplace_request_input(p_project uuid,p_target jsonb,p_offer jsonb,p_submission uuid)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare unit text;quantity numeric;price numeric;minimum numeric;
 uuid_pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
 context_pattern text='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{32}$';
begin
 if p_project is null or p_submission is null
  or jsonb_typeof(p_target) is distinct from 'object' or jsonb_typeof(p_offer) is distinct from 'object'
  or octet_length(p_target::text)>5000 or octet_length(p_offer::text)>7000
  or not (p_target ?& array['materialId','item','quantity','unit','context','version'])
  or p_target-array['materialId','item','quantity','unit','context','version']<>'{}'::jsonb
  or not (p_offer ?& array['productId','name','sku','unit','price','minQuantity','currency','sellerId','sellerOrganizationId','sellerName','context','version'])
  or p_offer-array['productId','name','sku','unit','price','minQuantity','currency','sellerId','sellerOrganizationId','sellerName','context','version']<>'{}'::jsonb
 then raise exception 'Invalid exact material or supplier snapshot' using errcode='22023';end if;
 if exists(select 1 from jsonb_each(p_target) x where x.key<>'version' and jsonb_typeof(x.value)<>'string')
  or exists(select 1 from jsonb_each(p_offer) x where x.key<>'version' and jsonb_typeof(x.value)<>'string')
  or jsonb_typeof(p_target->'version')<>'number' or jsonb_typeof(p_offer->'version')<>'number'
  or (p_target->>'version')!~'^(0|[1-9][0-9]{0,9})$' or (p_offer->>'version')!~'^(0|[1-9][0-9]{0,9})$'
  or (p_target->>'version')::bigint>2147483646 or (p_offer->>'version')::bigint>2147483646
  or (p_target->>'materialId')!~uuid_pattern or (p_offer->>'productId')!~uuid_pattern
  or (p_offer->>'sellerId')!~uuid_pattern or (p_offer->>'sellerOrganizationId')!~uuid_pattern
  or (p_target->>'context')!~context_pattern or (p_offer->>'context')!~context_pattern
  or length(p_target->>'item') not between 2 and 200
  or length(p_offer->>'name') not between 2 and 160 or length(p_offer->>'sku') not between 1 and 64
  or length(p_offer->>'unit') not between 1 and 30 or length(p_offer->>'sellerName') not between 2 and 150
  or (p_target->>'unit') not in ('bags','kg','tonnes','litres','nos','sqft','sqm','cft','cum','yards','metres','feet')
  or (p_offer->>'currency')!~'^[A-Z]{3}$'
  or (p_target->>'quantity')!~'^(0|[1-9][0-9]{0,6})\.[0-9]{3}$'
  or (p_offer->>'minQuantity')!~'^(0|[1-9][0-9]{0,10})\.[0-9]{3}$'
  or (p_offer->>'price')!~'^(0|[1-9][0-9]{0,11})\.[0-9]{2}$'
 then raise exception 'Invalid exact material or supplier snapshot' using errcode='22023';end if;
 quantity=(p_target->>'quantity')::numeric;price=(p_offer->>'price')::numeric;minimum=(p_offer->>'minQuantity')::numeric;
 unit=lower(trim(p_offer->>'unit'));
 unit=case unit
  when 'ton' then 'tonnes' when 'mt' then 'tonnes' when 'tonne' then 'tonnes'
  when 'liter' then 'litres' when 'litre' then 'litres'
  when 'piece' then 'nos' when 'pieces' then 'nos' when 'number' then 'nos'
  when 'unit' then 'nos' when 'units' then 'nos' when 'pcs' then 'nos'
  when 'bag' then 'bags' when 'kilogram' then 'kg' when 'kilograms' then 'kg'
  when 'square feet' then 'sqft' when 'square foot' then 'sqft'
  when 'square meters' then 'sqm' when 'square metres' then 'sqm'
  when 'cubic feet' then 'cft' when 'cubic foot' then 'cft'
  when 'cubic meters' then 'cum' when 'cubic metres' then 'cum'
  when 'meter' then 'metres' when 'meters' then 'metres' when 'metre' then 'metres'
  when 'foot' then 'feet' when 'yard' then 'yards' else unit end;
 if quantity<=0 or quantity>1000000 or price<=0 or price>100000000000
  or minimum<=0 or minimum>quantity or unit<>(p_target->>'unit')
  or round(quantity*price,2)<=0 or round(quantity*price,2)>100000000000000
 then raise exception 'Material quantity, unit or supplier price is incompatible' using errcode='22023';end if;
 return jsonb_build_object('projectId',p_project,'target',p_target,'offer',p_offer,'submissionId',p_submission);
end$$;

create function private.project_marketplace_request_receipt_complete_once()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receipt is not null or new.organization_id<>old.organization_id or new.actor_id<>old.actor_id
  or new.submission_id<>old.submission_id or new.project_id<>old.project_id or new.request<>old.request
  or new.created_at<>old.created_at or new.receipt is null or new.order_id is null or new.completed_at is null
 then raise exception 'The original supplier request receipt is immutable' using errcode='40001';end if;
 return new;
end$$;
create trigger marketplace_request_receipt_complete_once before update on private.project_marketplace_request_receipts
 for each row execute function private.project_marketplace_request_receipt_complete_once();

create function public.project_marketplace_request_receipt_read(
 p_org uuid,p_project uuid,p_target jsonb,p_offer jsonb,p_submission uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare wanted jsonb;stored private.project_marketplace_request_receipts;
begin
 perform private.project_marketplace_request_scope(p_org,p_project);
 wanted=private.project_marketplace_request_input(p_project,p_target,p_offer,p_submission);
 select * into stored from private.project_marketplace_request_receipts
  where organization_id=p_org and actor_id=auth.uid() and submission_id=p_submission;
 if not found then return null;end if;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This submission belongs to a different supplier request' using errcode='40001';end if;
 return stored.receipt;
end$$;

create function public.project_marketplace_request_commit(
 p_org uuid,p_project uuid,p_target jsonb,p_offer jsonb,p_submission uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid();wanted jsonb;stored private.project_marketplace_request_receipts;
 current_context jsonb;need private.site_material_needs;product private.marketplace_products;
 seller private.marketplace_sellers;ordered private.marketplace_orders;order_id uuid;v_receipt jsonb;
begin
 perform private.project_marketplace_request_scope(p_org,p_project);
 wanted=private.project_marketplace_request_input(p_project,p_target,p_offer,p_submission);
 insert into private.project_marketplace_request_receipts(organization_id,actor_id,submission_id,project_id,request)
  values(p_org,actor,p_submission,p_project,wanted) on conflict do nothing;
 select * into strict stored from private.project_marketplace_request_receipts
  where organization_id=p_org and actor_id=actor and submission_id=p_submission for update;
 if stored.project_id<>p_project or stored.request<>wanted then
  raise exception 'This submission belongs to a different supplier request' using errcode='40001';end if;
 -- Return the ORIGINAL receipt before checking today's demand/offer/status.
 -- A later rejection or seller withdrawal must never create a second order.
 if stored.receipt is not null then return stored.receipt;end if;
 perform 1 from public.projects where organization_id=p_org and id=p_project for update;
 if not found then raise exception 'Project purchase unavailable' using errcode='42501';end if;
 perform private.project_marketplace_request_scope(p_org,p_project);
 perform private.require_permission(p_org,'purchase.manage');
 if not coalesce(private.has_permission(p_org,'purchase.view'),false)
  or not coalesce(private.project_material_can_order(p_org,p_project),false)
 then raise exception 'Project-specific ordering permission required' using errcode='42501';end if;
 select * into need from private.site_material_needs
  where organization_id=p_org and project_id=p_project and id=(p_target->>'materialId')::uuid for update;
 if not found then raise exception 'The original material is unavailable' using errcode='40001';end if;
 -- Product editing already locks seller before product. Acquire the same order
 -- before invoking canonical order_place, whose locks then re-enter ours.
 select * into seller from private.marketplace_sellers where id=(p_offer->>'sellerId')::uuid for share;
 if not found then raise exception 'The original supplier is unavailable' using errcode='40001';end if;
 select * into product from private.marketplace_products where id=(p_offer->>'productId')::uuid for share;
 if not found or product.seller_id<>seller.id then
  raise exception 'The original supplier offer is unavailable' using errcode='40001';end if;
 perform 1 from public.organizations where id in (p_org,seller.organization_id) order by id for share;
 perform 1 from public.industries where id=product.industry_id for share;
 perform 1 from private.site_state where organization_id=p_org and project_id=p_project for share;
 if not found or not exists(select 1 from private.site_state where organization_id=p_org and project_id=p_project and stage='execution')
 then raise exception 'Active site execution is required for supplier requests' using errcode='42501';end if;
 -- These canonical-row locks cover all generations used by both snapshots and
 -- remain held AFTER the receipt has been written until transaction commit.
 current_context=public.project_marketplace_request_context(p_org,p_project);
 if current_context->'complete'<>'true'::jsonb or current_context->'can_submit'<>'true'::jsonb
  or not exists(select 1 from jsonb_array_elements(current_context->'sources') s where s=p_target)
  or not exists(select 1 from jsonb_array_elements(current_context->'offers') o where o=p_offer)
 then raise exception 'Material, supplier offer or purchasing scope changed. Review a fresh source.' using errcode='40001';end if;
 if exists(select 1 from private.marketplace_orders where buyer_organization_id=p_org and idempotency_key=p_submission) then
  raise exception 'This submission already belongs to another marketplace order' using errcode='40001';end if;
 order_id=public.project_site_marketplace_order(p_org,p_project,need.id,product.id,p_submission);
 select * into ordered from private.marketplace_orders where id=order_id;
 if not found or ordered.buyer_organization_id<>p_org or ordered.requested_by<>actor
  or ordered.idempotency_key<>p_submission or ordered.product_id<>product.id or ordered.seller_id<>seller.id
  or ordered.quantity<>need.quantity or ordered.unit_price<>(p_offer->>'price')::numeric
  or ordered.total<>round(need.quantity*(p_offer->>'price')::numeric,2)
  or ordered.currency<>(p_offer->>'currency') or ordered.product_name<>(p_offer->>'name')
  or ordered.seller_name<>(p_offer->>'sellerName') or ordered.status<>'requested'
 then raise exception 'The exact supplier request could not be confirmed' using errcode='40001';end if;
 v_receipt=jsonb_build_object('organization_id',p_org,'project_id',p_project,'material_id',need.id,
  'order_id',order_id,'submission_id',p_submission,'target',p_target,'offer',p_offer,
  'total',ordered.total::numeric(17,2)::text,'status','requested');
 update private.project_marketplace_request_receipts r set order_id=ordered.id,receipt=v_receipt,completed_at=now()
  where r.organization_id=p_org and r.actor_id=actor and r.submission_id=p_submission;
 return v_receipt;
end$$;

revoke all on function private.project_marketplace_request_epoch_changed(),
 private.project_marketplace_request_scope(uuid,uuid),
 private.project_marketplace_request_target(uuid,uuid,uuid),
 private.project_marketplace_request_offer(uuid,uuid),
 private.project_marketplace_request_input(uuid,jsonb,jsonb,uuid),
 private.project_marketplace_request_receipt_complete_once() from public,anon,authenticated;
revoke all on function public.project_marketplace_request_context(uuid,uuid),
 public.project_marketplace_request_commit(uuid,uuid,jsonb,jsonb,uuid),
 public.project_marketplace_request_receipt_read(uuid,uuid,jsonb,jsonb,uuid) from public,anon;
grant execute on function public.project_marketplace_request_context(uuid,uuid),
 public.project_marketplace_request_commit(uuid,uuid,jsonb,jsonb,uuid),
 public.project_marketplace_request_receipt_read(uuid,uuid,jsonb,jsonb,uuid) to authenticated;

-- Preserve the owner-only reset dependency inventory and its existing exact
-- tenant/confirmation/FK checks. This adds no destructive action to migration.
-- Row-deletion triggers clean the matching material/project/site epochs; shared
-- industry and surviving seller/organization epochs remain authoritative.
do $migration$
declare entries text;
begin
 select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I',n.nspname,c.relname))||'::regclass',',' order by t.ord)
  into entries from unnest(private.test_reset_targets()||'private.project_marketplace_request_receipts'::regclass)
   with ordinality t(target,ord)
  join pg_catalog.pg_class c on c.oid=t.target join pg_catalog.pg_namespace n on n.oid=c.relnamespace;
 execute format($def$create or replace function private.test_reset_targets()
  returns regclass[] language sql stable set search_path=''
  as $function$ select array[%s]::regclass[] $function$$def$,entries);
end$migration$;
commit;
