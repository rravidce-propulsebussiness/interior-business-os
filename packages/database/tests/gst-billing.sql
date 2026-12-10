\set ON_ERROR_STOP on
begin;
create function private.gst_assert(ok boolean,label text) returns void language plpgsql as $fn$
begin if ok is distinct from true then raise exception 'FAILED: %',label;end if;
raise notice 'PASS: %',label;end $fn$;
create function private.gst_denied(command text,label text) returns void language plpgsql as $fn$
begin
 begin execute command;
 exception when sqlstate '42501' then raise notice 'PASS: %',label;return;
 end;
 raise exception 'FAILED: %',label;
end $fn$;
create function private.gst_invalid(command text,label text) returns void language plpgsql as $fn$
begin
 begin execute command;
 exception when sqlstate '22023' then raise notice 'PASS: %',label;return;
 end;
 raise exception 'FAILED: %',label;
end $fn$;

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select public.gst_profile_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"legalName":"Test Interiors Ltd","address":"Plot 9 Hyderabad, Telangana","stateCode":"36","gstin":"36ABCDE1234F1Z5","authorizedSignatory":"Owner"}');
select private.gst_assert(public.gst_profile_read('dddddddd-dddd-4ddd-8ddd-dddddddddddd')->>'gstin'='36ABCDE1234F1Z5',
 'tenant billing profile is saved');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"sales_invoice","documentType":"tax_invoice","date":"2026-10-10","dueDate":"2026-11-10",
 "partyName":"Customer ABC","partyAddress":"Hyderabad","partyGstin":"36ABCDE1234F1Z5",
 "partyState":"36","placeOfSupply":"36","deliveryAddress":"","reverseCharge":false,"notes":"",
 "lines":[{"description":"Engineered panel","hsnSac":"4412","unit":"sheet","quantity":2,"unitPrice":1000,"discount":100,"gstRate":18}]}'
 ::jsonb) as first_invoice \gset
select private.gst_assert(
 (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->>'total')::numeric=2242
 and (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->>'cgst')::numeric=171
 and (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->>'sgst')::numeric=171,
 'intrastate invoice calculates CGST and SGST');
select private.gst_assert(
 (public.gst_document_layout('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->'config')
 = (public.gst_standard_invoice_format('dddddddd-dddd-4ddd-8ddd-dddddddddddd')->'config'),
 'legacy invoice-save RPC receives enforced platform standard');
select public.gst_document_finalize('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice',1);
select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->>'status'='issued'
 and length(public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->>'number')<=16,
 'GST invoice issued with short financial-year number');
select private.gst_assert(
 (public.gst_turnover_for_period('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-10-01')->>'currentYearTurnover')::numeric=1900,
 'GST turnover is derived automatically from issued invoices');
select private.gst_denied(
 format('select public.gst_document_finalize(%L,%L,1)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice'),
 'issued invoice cannot be issued again');
select private.gst_denied(
 format('select public.gst_document_save(%L,%L::jsonb)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"id":"' || :'first_invoice' || '","version":2,"kind":"sales_invoice","documentType":"tax_invoice","date":"2026-10-10","partyName":"Changed","partyState":"36","placeOfSupply":"36","reverseCharge":false,"lines":[{"description":"Engineered panel","hsnSac":"4412","unit":"sheet","quantity":2,"unitPrice":1000,"discount":100,"gstRate":18}]}'),
 'issued document cannot be overwritten');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"sales_invoice","documentType":"tax_invoice","date":"2026-10-10",
 "partyName":"Different State","partyAddress":"Mumbai","partyState":"27","placeOfSupply":"27",
 "reverseCharge":false,"notes":"",
 "lines":[{"description":"Design service","hsnSac":"9983","unit":"service","quantity":1,"unitPrice":5000,"discount":0,"gstRate":18}]}'
 ::jsonb) as second_invoice \gset
select private.gst_assert(
 (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'second_invoice')->>'igst')::numeric=900
 and (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'second_invoice')->>'cgst')::numeric=0,
 'interstate service invoice calculates IGST');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"sales_invoice","documentType":"bill_of_supply","date":"2026-10-11",
 "partyName":"Individual Home Owner","partyAddress":"Hyderabad","partyGstin":"",
 "partyState":"36","placeOfSupply":"36","deliveryAddress":"","reverseCharge":false,
 "taxTreatment":"exempt","itcEligibility":"not_applicable",
 "exemptionCode":"pure_labour_single_residential_entry_11",
 "notes":"Entry 11 declaration retained with contract",
 "lines":[{"description":"Pure labour for new stand-alone residence","hsnSac":"9954",
 "unit":"service","quantity":1,"unitPrice":100000,"discount":0,"gstRate":0}]}'::jsonb)
 as exempt_labour_invoice \gset
select public.gst_document_finalize('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'exempt_labour_invoice',1);
select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'exempt_labour_invoice')->>'exemptionCode'=
   'pure_labour_single_residential_entry_11'
 and (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'exempt_labour_invoice')->>'total')::numeric=100000
 and (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'exempt_labour_invoice')->>'cgst')::numeric=0,
 'qualifying pure-labour single-residence bill is automatically recorded as exempt');
select private.gst_invalid(
 $$select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"sales_invoice","documentType":"bill_of_supply","date":"2026-10-11",
 "partyName":"Invalid Exemption","partyAddress":"Hyderabad","partyGstin":"",
 "partyState":"36","placeOfSupply":"36","deliveryAddress":"","reverseCharge":false,
 "taxTreatment":"exempt","itcEligibility":"not_applicable",
 "exemptionCode":"pure_labour_single_residential_entry_11","notes":"",
 "lines":[{"description":"Material supply","hsnSac":"4412","unit":"sheet",
 "quantity":1,"unitPrice":1000,"discount":0,"gstRate":0}]}'::jsonb)$$,
 'pure-labour exemption rejects non-construction-service HSN lines');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"purchase_bill","number":"VEND-123","documentType":"tax_invoice","date":"2026-10-09",
 "partyName":"Supplier Ltd","partyAddress":"Bengaluru","partyGstin":"29ABCDE1234F1Z5",
 "partyState":"29","placeOfSupply":"36","reverseCharge":false,"notes":"Supplier original retained",
 "lines":[{"description":"Fasteners","hsnSac":"7318","unit":"box","quantity":3,"unitPrice":100,"discount":0,"gstRate":18}]}'
 ::jsonb) as bill_id \gset
select public.gst_document_finalize('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id',1);
select private.gst_assert(
 (public.gst_document_layout('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->'config')
 = (public.gst_document_layout('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice')->'config'),
 'issued sales invoice and recorded supplier bill share one global design');
select private.gst_assert(
 jsonb_array_length(public.gst_filing_workpaper('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-10-01','2026-10-31','sales_invoice'))=2
 and jsonb_array_length(public.gst_filing_workpaper('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-10-01','2026-10-31','purchase_bill'))=1,
 'filing reports include finalized bills and exclude unissued drafts');
select private.gst_assert(
 (public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->>'status')='recorded'
 and jsonb_array_length(public.gst_documents('dddddddd-dddd-4ddd-8ddd-dddddddddddd','purchase_bill'))=1,
 'received supplier bill is recorded');

select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->>'taxTreatment'='registered_purchase'
 and public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->>'itcEligibility'='pending',
 'registered supplier GST remains pending before GSTR-2B matching');
select public.gst_gstr2b_import('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-10-01',
 '[{"supplierGstin":"29ABCDE1234F1Z5","supplierName":"Supplier Ltd",
 "invoiceNumber":"VEND-123","invoiceDate":"2026-10-09","taxable":300,
 "cgst":0,"sgst":0,"igst":54,"cess":0,"total":354,"itcAvailable":true}]'::jsonb);
select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->>'gstr2bStatus'='matched'
 and public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'bill_id')->>'itcEligibility'='eligible'
 and (public.gst_return_preview('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-10-01')->>'eligibleItc')::numeric=54,
 'GSTR-2B match promotes registered supplier tax to eligible ITC');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"purchase_bill","number":"CARP-1","documentType":"commercial_invoice",
 "date":"2026-10-12","partyName":"Local carpenter","partyAddress":"Hyderabad",
 "partyGstin":"","partyState":"36","placeOfSupply":"36","reverseCharge":false,
 "taxTreatment":"unregistered_purchase","itcEligibility":"not_applicable","notes":"Labour contractor",
 "lines":[{"description":"Carpentry labour","hsnSac":"9954","unit":"service",
 "quantity":1,"unitPrice":1000,"discount":0,"gstRate":0}]}'::jsonb) as carpenter_bill \gset
select public.gst_document_finalize('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'carpenter_bill',1);
select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'carpenter_bill')->>'taxTreatment'='unregistered_purchase'
 and public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'carpenter_bill')->>'itcEligibility'='not_applicable',
 'unregistered carpenter cost is recorded without creating input GST credit');

select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"purchase_bill","number":"LATE-1","documentType":"tax_invoice",
 "date":"2026-10-15","partyName":"Late Filing Supplier","partyAddress":"Hyderabad",
 "partyGstin":"36ABCDE1234F1Z5","partyState":"36","placeOfSupply":"36","reverseCharge":false,
 "taxTreatment":"registered_purchase","itcEligibility":"pending","notes":"",
 "lines":[{"description":"Consumables","hsnSac":"7318","unit":"box","quantity":1,
 "unitPrice":100,"discount":0,"gstRate":18}]}'::jsonb) as late_bill \gset
select public.gst_document_finalize('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'late_bill',1);
select public.gst_gstr2b_import('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-11-01',
 '[{"supplierGstin":"36ABCDE1234F1Z5","supplierName":"Late Filing Supplier",
 "invoiceNumber":"LATE-1","invoiceDate":"2026-10-15","taxable":100,
 "cgst":9,"sgst":9,"igst":0,"cess":0,"total":118,"itcAvailable":true}]'::jsonb);
select private.gst_assert(
 public.gst_document('dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'late_bill')->>'itcPeriod'='2026-11-01'
 and (public.gst_return_preview('dddddddd-dddd-4ddd-8ddd-dddddddddddd','2026-11-01')->>'eligibleItc')::numeric=18,
 'supplier invoice appearing in a later GSTR-2B is claimed in the later period');
select private.gst_invalid(
 $$select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"purchase_bill","number":"BAD-ITC","documentType":"tax_invoice","date":"2026-10-13",
 "partyName":"Unregistered","partyAddress":"Hyderabad","partyGstin":"","partyState":"36",
 "placeOfSupply":"36","reverseCharge":false,"taxTreatment":"unregistered_purchase",
 "itcEligibility":"pending","notes":"","lines":[{"description":"Invalid GST claim","hsnSac":"4412",
 "unit":"each","quantity":1,"unitPrice":100,"discount":0,"gstRate":18}]}'::jsonb)$$,
 'unregistered supplier cannot create an ordinary GST input claim');

select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select private.gst_denied(
 $$select public.gst_documents('dddddddd-dddd-4ddd-8ddd-dddddddddddd','all')$$,
 'platform admin cannot read tenant invoice lines');
select private.gst_denied(
 format('select public.gst_document(%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',:'first_invoice'),
 'platform admin cannot read tenant invoice document');
select private.gst_denied(
 $gst$select public.gst_filing_workpaper('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  '2026-10-01','2026-10-31','sales_invoice')$gst$,
 'platform admin cannot extract other tenants GST workpapers');
select private.gst_assert((public.platform_gst_summary()->>'issuedInvoices')::int>=1,
 'platform sees aggregates without tenant document contents');

select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select private.gst_denied($$select * from private.gst_business_documents$$,
 'tenant cannot directly query private document table');
select private.gst_invalid(
 $$select public.gst_document_save('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 '{"kind":"purchase_bill","number":"INVOICE-3","documentType":"tax_invoice","date":"2026-10-10",
 "partyName":"Invalid State","partyState":"36","placeOfSupply":"36","reverseCharge":false,
 "lines":[{"description":"Bad","hsnSac":"4412","unit":"sheet","quantity":1,"unitPrice":100,"discount":0,"gstRate":50}]}'::jsonb)$$,
 'reject invalid GST rates');
rollback;
