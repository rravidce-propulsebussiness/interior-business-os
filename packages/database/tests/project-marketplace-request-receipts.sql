\set ON_ERROR_STOP on
begin;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
create function pg_temp.market_org() returns uuid language sql as $$select 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'::uuid$$;
create function pg_temp.market_project() returns uuid language sql as $$select id from public.projects where organization_id=pg_temp.market_org() and code='demo-3bhk'$$;
create function pg_temp.market_context() returns jsonb language sql as $$select public.project_marketplace_request_context(pg_temp.market_org(),pg_temp.market_project())$$;
create function pg_temp.market_target() returns jsonb language sql as $$select x from jsonb_array_elements(pg_temp.market_context()->'sources') x where x->>'item'='Retained supplier request cement'$$;
create function pg_temp.market_offer() returns jsonb language sql as $$select x from jsonb_array_elements(pg_temp.market_context()->'offers') x where x->>'sku'='RETAINED-CEMENT'$$;
create function pg_temp.market_send(t jsonb,o jsonb,k uuid) returns jsonb language sql as $$select public.project_marketplace_request_commit(pg_temp.market_org(),pg_temp.market_project(),t,o,k)$$;
create function pg_temp.market_lookup(t jsonb,o jsonb,k uuid) returns jsonb language sql as $$select public.project_marketplace_request_receipt_read(pg_temp.market_org(),pg_temp.market_project(),t,o,k)$$;
create function pg_temp.market_assert(ok boolean,label text) returns void language plpgsql as $$begin
 if ok is distinct from true then raise exception 'FAILED: %',label;end if;
 raise notice 'PASS: %',label;
end$$;
create function pg_temp.market_fail(command text,code text,label text) returns void language plpgsql as $$begin
 begin execute command;exception when others then
  if sqlstate=code then raise notice 'PASS: %',label;return;end if;
  raise exception 'FAILED: % expected %, got % %',label,code,sqlstate,sqlerrm;
 end;raise exception 'FAILED: % did not reject',label;
end$$;
create function pg_temp.market_snapshot() returns jsonb language sql as $$select jsonb_build_object(
 'orders',(select coalesce(jsonb_agg(to_jsonb(o) order by id),'[]') from private.marketplace_orders o),
 'receipts',(select coalesce(jsonb_agg(to_jsonb(r) order by submission_id),'[]') from private.project_marketplace_request_receipts r),
 'materials',(select coalesce(jsonb_agg(to_jsonb(n) order by id),'[]') from private.site_material_needs n where organization_id=pg_temp.market_org()),
 'epochs',(select coalesce(jsonb_agg(to_jsonb(e) order by kind,entity_id),'[]') from private.project_marketplace_request_epochs e),
 'audits',(select count(*) from public.audit_logs where action like 'marketplace.order.%'),
 'site_events',(select count(*) from private.site_events where action='material.marketplace_requested'))$$;

select set_config('test.market_target',pg_temp.market_target()::text,true);
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
select set_config('test.market_before',pg_temp.market_snapshot()::text,true);
select pg_temp.market_assert((select bool_and(provolatile='s') from pg_proc where oid in (
 'public.project_marketplace_request_context(uuid,uuid)'::regprocedure,
 'public.project_marketplace_request_receipt_read(uuid,uuid,jsonb,jsonb,uuid)'::regprocedure)),
 'supplier source and receipt reads are strictly read-only');
select pg_temp.market_assert(pg_temp.market_lookup(pg_temp.market_target(),pg_temp.market_offer(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'unknown original supplier request stays unknown without dispatch');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_before')::jsonb,
 'source refresh and unknown receipt never seed epochs or orders');
select pg_temp.market_assert(pg_temp.market_target()->>'quantity'='12.345' and pg_temp.market_offer()->>'price'='299.95'
 and pg_temp.market_offer()->>'minQuantity'='2.000','sources retain exact decimal quantity price and minimum');

-- An unsent payload cannot change source/supplier bytes or convert units.
select pg_temp.market_fail($q$select pg_temp.market_send(jsonb_set(pg_temp.market_target(),'{quantity}','"12.346"'),pg_temp.market_offer(),gen_random_uuid())$q$,'40001','changed material quantity is rejected before canonical order creation');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),jsonb_set(pg_temp.market_offer(),'{price}','"299.96"'),gen_random_uuid())$q$,'40001','changed offer price is rejected before canonical order creation');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),jsonb_set(pg_temp.market_offer(),'{sellerName}','"Other supplier"'),gen_random_uuid())$q$,'40001','changed seller snapshot cannot retarget an order');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),jsonb_set(pg_temp.market_offer(),'{unit}','"kg"'),gen_random_uuid())$q$,'22023','unit conversion is never fabricated');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),jsonb_set(pg_temp.market_offer(),'{minQuantity}','"12.346"'),gen_random_uuid())$q$,'22023','supplier minimum quantity remains enforced');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),jsonb_set(pg_temp.market_offer(),'{price}','"1x00"'),gen_random_uuid())$q$,'22023','decimal strings cannot use wildcard separators');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target()||'{"accepted":true}',pg_temp.market_offer(),gen_random_uuid())$q$,'22023','extra local acceptance state is rejected');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_before')::jsonb,
 'rejected snapshots leave no receipt placeholder material mutation or order');

-- Product, seller and material ABA each have durable independent generations.
update private.site_material_needs set notes=notes||' changed' where id=(pg_temp.market_target()->>'materialId')::uuid;
update private.site_material_needs set notes='Real approved demand fixture' where id=(pg_temp.market_target()->>'materialId')::uuid;
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,pg_temp.market_offer(),gen_random_uuid())$q$,'40001','material ABA cannot reuse its prior version');
select pg_temp.market_assert((pg_temp.market_target()->>'version')::bigint=(current_setting('test.market_target')::jsonb->>'version')::bigint+2,
 'material counters count committed changes rather than timestamps');
select set_config('test.market_target',pg_temp.market_target()::text,true);
update private.marketplace_products set price=300 where id=(pg_temp.market_offer()->>'productId')::uuid;
update private.marketplace_products set price=299.95 where sku='RETAINED-CEMENT';
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','offer price ABA cannot reuse its earlier version');
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
update private.marketplace_sellers set display_name='Temporary supplier name' where organization_id='12121212-1212-4212-8212-121212121212';
update private.marketplace_sellers set display_name='Trusted material supplier' where organization_id='12121212-1212-4212-8212-121212121212';
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','seller ABA cannot reuse the old offer context');
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
update public.organizations set status='suspended' where id='12121212-1212-4212-8212-121212121212';
update public.organizations set status='active' where id='12121212-1212-4212-8212-121212121212';
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','seller organization ABA cannot restore an old offer grant');
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
update public.industries set status='inactive' where id=(select industry_id from private.marketplace_products where sku='RETAINED-CEMENT');
update public.industries set status='active' where id=(select industry_id from private.marketplace_products where sku='RETAINED-CEMENT');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','industry ABA cannot restore an old offer grant');
select set_config('test.market_offer',pg_temp.market_offer()::text,true);

-- Identical IDs inserted again cannot revive a prior snapshot generation.
create temporary table market_product_backup as select * from private.marketplace_products where sku='RETAINED-CEMENT';
delete from private.marketplace_products where sku='RETAINED-CEMENT';
insert into private.marketplace_products select * from market_product_backup;
select pg_temp.market_assert(pg_temp.market_offer()->>'context'<>current_setting('test.market_offer')::jsonb->>'context',
 'product deletion and reinsertion creates a new generation');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','recreated product cannot use an old retained offer');
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
create temporary table market_material_backup as select * from private.site_material_needs where id=(pg_temp.market_target()->>'materialId')::uuid;
delete from private.site_material_needs where id=(pg_temp.market_target()->>'materialId')::uuid;
insert into private.site_material_needs select * from market_material_backup;
select pg_temp.market_assert(pg_temp.market_target()->>'context'<>current_setting('test.market_target')::jsonb->>'context',
 'material deletion and reinsertion creates a new generation');
select set_config('test.market_target',pg_temp.market_target()::text,true);

-- Project/site and buyer changes are independent of the material row itself.
update public.projects set notes=notes||' Marketplace source revision' where id=pg_temp.market_project();
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,pg_temp.market_offer(),gen_random_uuid())$q$,'40001','project revision invalidates the original material scope');
select set_config('test.market_target',pg_temp.market_target()::text,true);
update private.site_state set stage='design' where project_id=pg_temp.market_project();
update private.site_state set stage='execution' where project_id=pg_temp.market_project();
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,pg_temp.market_offer(),gen_random_uuid())$q$,'40001','site phase ABA cannot restore an old material source');
select set_config('test.market_target',pg_temp.market_target()::text,true);
select set_config('test.market_offer',pg_temp.market_offer()::text,true);
update public.organizations set default_currency='USD' where id=pg_temp.market_org();
update public.organizations set default_currency='INR' where id=pg_temp.market_org();
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,pg_temp.market_offer(),gen_random_uuid())$q$,'40001','buyer currency ABA invalidates the retained material source');
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'40001','buyer currency ABA invalidates the retained supplier offer');
select set_config('test.market_target',pg_temp.market_target()::text,true);
select set_config('test.market_offer',pg_temp.market_offer()::text,true);

-- A UUID already used by the generic marketplace writer cannot be adopted as
-- this project's retained request, even with matching product and quantity.
select public.marketplace_order_place(pg_temp.market_org(),(pg_temp.market_offer()->>'productId')::uuid,
 (pg_temp.market_target()->>'quantity')::numeric,'cccccccc-cccc-4ccc-8ccc-cccccccccccc');
select set_config('test.market_legacy_before',pg_temp.market_snapshot()::text,true);
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),pg_temp.market_offer(),'cccccccc-cccc-4ccc-8ccc-cccccccccccc')$q$,'40001','another canonical order cannot be adopted by reusing its request UUID');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_legacy_before')::jsonb,
 'legacy UUID collision preserves its order and creates no local request receipt');

-- Failure after canonical order insertion rolls back order/audit/receipt/source.
create function pg_temp.fail_supplier_receipt() returns trigger language plpgsql as $$begin
 if new.submission_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid then
  raise exception 'Deliberate receipt persistence failure' using errcode='23514';end if;
 return new;
end$$;
create trigger test_supplier_receipt_failure before update on private.project_marketplace_request_receipts
 for each row execute function pg_temp.fail_supplier_receipt();
select set_config('test.market_atomic_before',pg_temp.market_snapshot()::text,true);
select pg_temp.market_fail($q$select pg_temp.market_send(pg_temp.market_target(),pg_temp.market_offer(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')$q$,'23514','receipt failure rolls back the canonical supplier order');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_atomic_before')::jsonb,
 'atomic rejection preserves demand offer epochs audit and original receipt state');
select pg_temp.market_assert(pg_temp.market_lookup(pg_temp.market_target(),pg_temp.market_offer(),'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') is null,
 'rolled back supplier request is never an acknowledged order');
drop trigger test_supplier_receipt_failure on private.project_marketplace_request_receipts;

select set_config('test.market_receipt',pg_temp.market_send(pg_temp.market_target(),pg_temp.market_offer(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')::text,true);
select set_config('test.market_saved',pg_temp.market_snapshot()::text,true);
select pg_temp.market_assert(current_setting('test.market_receipt')::jsonb->>'total'='3702.88'
 and current_setting('test.market_receipt')::jsonb->>'status'='requested'
 and current_setting('test.market_receipt')::jsonb->'target'=current_setting('test.market_target')::jsonb
 and current_setting('test.market_receipt')::jsonb->'offer'=current_setting('test.market_offer')::jsonb,
 'canonical supplier receipt freezes the exact source offer total and original request');
select pg_temp.market_assert(pg_temp.market_target() is null and
 (select status='approved' and source='marketplace' from private.site_material_needs where id=(current_setting('test.market_target')::jsonb->>'materialId')::uuid),
 'request acknowledgment is neither seller acceptance payment nor material receipt');
select pg_temp.market_assert(pg_temp.market_lookup(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.market_receipt')::jsonb
 and pg_temp.market_send(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.market_receipt')::jsonb,
 'lost response lookup and identical retry recover one immutable original order');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_saved')::jsonb,
 'receipt recovery adds no order audit or material mutation');
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,jsonb_set(current_setting('test.market_offer')::jsonb,'{price}','"300.00"'),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'40001','accepted submission cannot change frozen supplier input');

select set_config('request.jwt.claim.sub','13131313-1313-4313-8313-131313131313',true);
select public.marketplace_order_decide('12121212-1212-4212-8212-121212121212',(current_setting('test.market_receipt')::jsonb->>'order_id')::uuid,'reject');
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select set_config('test.market_rejected',pg_temp.market_snapshot()::text,true);
select pg_temp.market_assert(pg_temp.market_target() is not null,'real supplier rejection permits a fresh separately reviewed material request');
select pg_temp.market_assert(pg_temp.market_lookup(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.market_receipt')::jsonb
 and pg_temp.market_send(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.market_receipt')::jsonb,
 'retry after seller rejection recovers the original order and never places another');
select pg_temp.market_assert(pg_temp.market_snapshot()=current_setting('test.market_rejected')::jsonb,
 'later rejection recovery preserves current seller decision and source bytes');
select pg_temp.market_fail($q$update private.project_marketplace_request_receipts set receipt=receipt||'{"status":"accepted"}' where submission_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$,'40001','an acknowledged original supplier receipt cannot be rewritten');

-- Read-only current project access can recover this actor's own original receipt.
delete from public.role_permissions where organization_id=pg_temp.market_org() and permission_id in
 (select id from public.permissions where key='purchase.manage');
select pg_temp.market_assert(pg_temp.market_context()->'can_submit'='false'::jsonb,
 'current purchasing permission revocation removes all send grants');
select pg_temp.market_assert(pg_temp.market_lookup(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')=current_setting('test.market_receipt')::jsonb,
 'current project read scope still recovers the actors historical receipt');
select pg_temp.market_fail($q$select pg_temp.market_send(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,gen_random_uuid())$q$,'42501','revoked purchasing permission cannot dispatch another supplier request');
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',true);
select pg_temp.market_assert(pg_temp.market_lookup(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') is null,
 'another project actor cannot recover the original actors supplier receipt');
select pg_temp.market_assert(pg_temp.market_context()->'sources'='[]'::jsonb and pg_temp.market_context()->'offers'='[]'::jsonb,
 'ungranted project member receives no hidden material or supplier send source');
select set_config('request.jwt.claim.sub','13131313-1313-4313-8313-131313131313',true);
select pg_temp.market_fail($q$select pg_temp.market_lookup(current_setting('test.market_target')::jsonb,current_setting('test.market_offer')::jsonb,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')$q$,'42501','foreign company cannot read a project supplier receipt');

select pg_temp.market_assert(not exists(select 1 from private.project_marketplace_request_receipts where receipt is null),
 'no failed supplier request leaves a committed placeholder');
select pg_temp.market_assert('private.project_marketplace_request_receipts'::regclass=any(private.test_reset_targets()),
 'guarded reset inventory includes tenant-scoped supplier request receipts');
set local role authenticated;
select pg_temp.market_fail('select * from private.project_marketplace_request_receipts','42501','clients cannot read raw supplier receipts');
select pg_temp.market_fail('update private.project_marketplace_request_epochs set version=0','42501','clients cannot reset material or seller source versions');
select pg_temp.market_fail('select private.project_marketplace_request_offer(''dddddddd-dddd-4ddd-8ddd-dddddddddddd'',gen_random_uuid())','42501','clients cannot bypass canonical supplier inventory visibility');
reset role;
rollback;
