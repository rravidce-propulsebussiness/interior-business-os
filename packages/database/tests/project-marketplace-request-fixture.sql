-- Used only inside the runner's fresh random local database and open setup
-- transaction. The project itself came through canonical single-project-flow.
insert into auth.users(id,email) values('13131313-1313-4313-8313-131313131313','retained.supplier@example.test');
insert into public.organizations(id,name,slug,status,default_currency,country_code,default_timezone,created_by)
values('12121212-1212-4212-8212-121212121212','Retained Request Supplier','retained-request-supplier','active','INR','IN','Asia/Kolkata','13131313-1313-4313-8313-131313131313');
insert into public.roles(id,organization_id,key,name,is_owner)
values('14141414-1414-4414-8414-141414141414','12121212-1212-4212-8212-121212121212','owner','Owner',true);
insert into public.role_permissions(organization_id,role_id,permission_id)
select '12121212-1212-4212-8212-121212121212','14141414-1414-4414-8414-141414141414',permission_id
from public.role_permissions where role_id=(select id from public.roles where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and is_owner);
insert into public.organization_memberships(id,organization_id,user_id,status)
values('15151515-1515-4515-8515-151515151515','12121212-1212-4212-8212-121212121212','13131313-1313-4313-8313-131313131313','active');
insert into public.membership_roles(organization_id,membership_id,role_id)
values('12121212-1212-4212-8212-121212121212','15151515-1515-4515-8515-151515151515','14141414-1414-4414-8414-141414141414');
insert into public.organization_industries(organization_id,industry_id)
select '12121212-1212-4212-8212-121212121212',id from public.industries where key='construction';

select set_config('request.jwt.claim.sub','13131313-1313-4313-8313-131313131313',true);
select public.marketplace_seller_apply('12121212-1212-4212-8212-121212121212','Trusted material supplier') as request_seller_id \gset
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select public.marketplace_seller_decide(:'request_seller_id','approve');
select set_config('request.jwt.claim.sub','13131313-1313-4313-8313-131313131313',true);
select public.marketplace_product_save('12121212-1212-4212-8212-121212121212',jsonb_build_object(
 'industryId',(select id from public.industries where key='construction'),'sku','RETAINED-CEMENT',
 'name','Portland cement','category','Construction materials','unit','bag','price',299.95,
 'minQuantity',2,'currency','INR','status','published'));

select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.project_site_command('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 (select id from public.projects where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk'),
 'material_add','{"item":"Retained supplier request cement","quantity":12.345,"unit":"bags","notes":"Real approved demand fixture"}');
select public.project_site_command('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 (select id from public.projects where organization_id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and code='demo-3bhk'),
 'material_update',jsonb_build_object('id',(select id from private.site_material_needs where item='Retained supplier request cement'),
 'status','approved','source','undecided','vendor_reference',''));
