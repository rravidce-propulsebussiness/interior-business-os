-- GST compliance classifications, GSTR-2B reconciliation and return-period
-- carry-forward snapshots. GSTN filing remains an explicit taxpayer action.
begin;

create table private.gst_document_compliance (
 document_id uuid primary key references private.gst_business_documents(id) on delete cascade,
 organization_id uuid not null references public.organizations(id) on delete cascade,
 tax_treatment text not null check(tax_treatment in (
   'taxable','exempt','nil_rated','non_gst','registered_purchase',
   'unregistered_purchase','composition_purchase','exempt_purchase','reverse_charge')),
 exemption_code text check(exemption_code is null or
   exemption_code='pure_labour_single_residential_entry_11'),
 exemption_confirmed_at timestamptz,
 exemption_confirmed_by uuid references public.profiles(id),
 itc_eligibility text not null default 'not_applicable' check(itc_eligibility in (
   'not_applicable','pending','eligible','ineligible','blocked')),
 gstr2b_status text not null default 'not_applicable' check(gstr2b_status in (
   'not_applicable','pending','matched','mismatch','missing')),
 gstr2b_period date check(gstr2b_period is null or gstr2b_period=date_trunc('month',gstr2b_period)::date),
 itc_period date check(itc_period is null or itc_period=date_trunc('month',itc_period)::date),
 updated_at timestamptz not null default now()
);
create index gst_document_compliance_org on private.gst_document_compliance(
 organization_id,tax_treatment,gstr2b_status);

create table private.gst_compliance_settings (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 filing_frequency text not null default 'monthly' check(filing_frequency in ('monthly','quarterly')),
 hsn_digits integer not null default 4 check(hsn_digits in (4,6)),
 updated_at timestamptz not null default now()
);

create table private.gst_gstr2b_documents (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete cascade,
 filing_period date not null check(filing_period=date_trunc('month',filing_period)::date),
 supplier_gstin text not null check(supplier_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
 supplier_name text not null default '' check(length(supplier_name)<=200),
 invoice_number text not null check(length(invoice_number) between 1 and 40),
 invoice_date date not null,
 taxable numeric(16,2) not null default 0 check(taxable>=0),
 cgst numeric(16,2) not null default 0 check(cgst>=0),
 sgst numeric(16,2) not null default 0 check(sgst>=0),
 igst numeric(16,2) not null default 0 check(igst>=0),
 cess numeric(16,2) not null default 0 check(cess>=0),
 total numeric(16,2) not null check(total>=0),
 itc_available boolean not null default false,
 imported_at timestamptz not null default now(),
 unique(organization_id,filing_period,supplier_gstin,invoice_number,invoice_date)
);
create index gst_gstr2b_period on private.gst_gstr2b_documents(
 organization_id,filing_period,supplier_gstin,invoice_number);

create table private.gst_return_periods (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 filing_period date not null check(filing_period=date_trunc('month',filing_period)::date),
 status text not null default 'filed' check(status='filed'),
 output_tax numeric(16,2) not null,
 eligible_itc numeric(16,2) not null,
 opening_itc numeric(16,2) not null,
 utilized_itc numeric(16,2) not null,
 reverse_charge_cash numeric(16,2) not null,
 cash_payable numeric(16,2) not null,
 closing_itc numeric(16,2) not null,
 arn text check(arn is null or arn ~ '^[A-Z0-9]{10,30}$'),
 filed_at timestamptz not null default now(),
 filed_by uuid not null references public.profiles(id),
 primary key(organization_id,filing_period)
);

do $$ declare t text; begin
 foreach t in array array[
  'gst_document_compliance','gst_compliance_settings','gst_gstr2b_documents','gst_return_periods'
 ] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated',t);
 end loop;
end $$;
create trigger gst_document_compliance_touch before update on private.gst_document_compliance
 for each row execute function private.touch_updated_at();
create trigger gst_compliance_settings_touch before update on private.gst_compliance_settings
 for each row execute function private.touch_updated_at();

-- Classify existing finalized and draft records conservatively. Registered
-- purchase tax invoices remain pending until an actual GSTR-2B import matches.
insert into private.gst_document_compliance(
 document_id,organization_id,tax_treatment,itc_eligibility,gstr2b_status)
select d.id,d.organization_id,
 case
  when d.kind='sales_invoice' and d.document_type='tax_invoice' then 'taxable'
  when d.kind='sales_invoice' and d.document_type='bill_of_supply'
    and d.notes like 'Non-GST category: non_taxable%' then 'non_gst'
  when d.kind='sales_invoice' and d.document_type='bill_of_supply' then 'exempt'
  when d.kind='sales_invoice' then 'non_gst'
  when d.reverse_charge then 'reverse_charge'
  when d.document_type='tax_invoice' and d.party_gstin is not null then 'registered_purchase'
  when d.document_type='bill_of_supply' and d.party_gstin is not null then 'composition_purchase'
  when d.document_type='commercial_invoice' then 'non_gst'
  else 'unregistered_purchase'
 end,
 case when d.kind='purchase_bill' and (d.document_type='tax_invoice' or d.reverse_charge)
      then 'pending' else 'not_applicable' end,
 case when d.kind='purchase_bill' and d.document_type='tax_invoice'
            and d.party_gstin is not null and not d.reverse_charge
      then 'pending' else 'not_applicable' end
from private.gst_business_documents d;

-- Preserve the original audited calculator as an inaccessible implementation,
-- then wrap it so compliance classification is committed atomically with the bill.
alter function public.gst_document_save(uuid,jsonb) rename to gst_document_save_base;
revoke all on function public.gst_document_save_base(uuid,jsonb) from public,anon,authenticated;

create function public.gst_document_save(p_org uuid,p_input jsonb)
returns uuid language plpgsql security definer set search_path='' as $fn$
declare
 v_id uuid;d private.gst_business_documents;
 v_tax text;v_itc text;v_gstr2b text;v_exemption text;
 v_clean jsonb;
 v_line jsonb;v_lines jsonb='[]'::jsonb;v_line_tax numeric;
 v_cgst numeric=0;v_sgst numeric=0;v_igst numeric=0;
begin
 if jsonb_typeof(p_input) is distinct from 'object'
    or (p_input-array[
      'id','version','kind','number','documentType','date','dueDate','partyName',
      'partyAddress','partyGstin','partyState','placeOfSupply','deliveryAddress',
      'reverseCharge','notes','lines','marketplaceOrderId','taxTreatment','itcEligibility',
      'exemptionCode'
    ])<>'{}'::jsonb then
   raise exception 'Invalid GST compliance payload' using errcode='22023';
 end if;
 v_clean=p_input-'taxTreatment'-'itcEligibility'-'exemptionCode';
 v_id=public.gst_document_save_base(p_org,v_clean);
 select * into d from private.gst_business_documents
 where id=v_id and organization_id=p_org;
 if not found then raise exception 'GST document unavailable' using errcode='42501';end if;

 -- On received bills, the supplier state (not our registration state)
 -- determines whether the supplier charged IGST or CGST+SGST.
 if d.kind='purchase_bill' and d.document_type='tax_invoice' then
   for v_line in select * from jsonb_array_elements(d.lines) loop
     v_line_tax=round((v_line->>'taxable')::numeric*(v_line->>'gstRate')::numeric/100,2);
     if d.party_state_code=d.place_of_supply then
       v_line=v_line||jsonb_build_object('cgst',round(v_line_tax/2,2),
         'sgst',v_line_tax-round(v_line_tax/2,2),'igst',0);
       v_cgst=v_cgst+(v_line->>'cgst')::numeric;
       v_sgst=v_sgst+(v_line->>'sgst')::numeric;
     else
       v_line=v_line||jsonb_build_object('cgst',0,'sgst',0,'igst',v_line_tax);
       v_igst=v_igst+v_line_tax;
     end if;
     v_lines=v_lines||jsonb_build_array(v_line);
   end loop;
   update private.gst_business_documents set lines=v_lines,cgst=v_cgst,sgst=v_sgst,
     igst=v_igst,total=taxable+v_cgst+v_sgst+v_igst where id=v_id;
   select * into d from private.gst_business_documents where id=v_id;
 end if;

 v_tax=nullif(p_input->>'taxTreatment','');
 v_itc=coalesce(nullif(p_input->>'itcEligibility',''),'not_applicable');
 v_exemption=nullif(p_input->>'exemptionCode','');
 if d.kind='sales_invoice' then
   v_tax=coalesce(v_tax,case d.document_type
     when 'tax_invoice' then 'taxable'
     when 'bill_of_supply' then 'exempt'
     else 'non_gst' end);
   if v_tax not in ('taxable','exempt','nil_rated','non_gst')
      or (d.document_type='tax_invoice' and v_tax<>'taxable')
      or (d.document_type='bill_of_supply' and v_tax not in ('exempt','nil_rated'))
      or (d.document_type='commercial_invoice' and v_tax<>'non_gst')
      or v_itc<>'not_applicable'
      or (d.document_type<>'tax_invoice' and (d.cgst+d.sgst+d.igst)<>0) then
     raise exception 'Invalid sales GST treatment' using errcode='22023';
   end if;
   if v_exemption is not null and v_exemption<>'pure_labour_single_residential_entry_11' then
     raise exception 'Unknown GST exemption' using errcode='22023';end if;
   if v_exemption='pure_labour_single_residential_entry_11' and
      (v_tax<>'exempt' or d.document_type<>'bill_of_supply' or d.reverse_charge
       or exists(select 1 from jsonb_array_elements(d.lines) l
         where coalesce(l->>'hsnSac','') !~ '^9954')) then
     raise exception 'Pure-labour residential exemption requires a zero-tax 9954 bill of supply'
       using errcode='22023';
   end if;
   if v_exemption is null and p_input ? 'exemptionCode' and
      coalesce(p_input->>'exemptionCode','')<>'' then
     raise exception 'Invalid GST exemption' using errcode='22023';end if;
   v_gstr2b='not_applicable';
 else
   if v_exemption is not null then
     raise exception 'Purchase bills cannot declare an outward-supply exemption'
       using errcode='22023';end if;
   v_tax=coalesce(v_tax,case
     when d.reverse_charge then 'reverse_charge'
     when d.document_type='tax_invoice' and d.party_gstin is not null then 'registered_purchase'
     when d.document_type='bill_of_supply' and d.party_gstin is not null then 'composition_purchase'
     when d.document_type='commercial_invoice' then 'non_gst'
     else 'unregistered_purchase' end);
   if v_tax not in ('registered_purchase','unregistered_purchase','composition_purchase',
                    'exempt_purchase','non_gst','reverse_charge')
      or v_itc not in ('not_applicable','pending','eligible','ineligible','blocked') then
     raise exception 'Invalid purchase GST treatment' using errcode='22023';
   end if;
   if v_tax='registered_purchase' and
      (d.party_gstin is null or d.document_type<>'tax_invoice' or d.reverse_charge) then
     raise exception 'Registered purchase requires an ordinary supplier tax invoice' using errcode='22023';
   end if;
   if v_tax='composition_purchase' and
      (d.party_gstin is null or d.document_type<>'bill_of_supply') then
     raise exception 'Composition purchase requires supplier GSTIN and bill of supply' using errcode='22023';
   end if;
   if v_tax='unregistered_purchase' and
      (d.party_gstin is not null or d.document_type='tax_invoice' or d.reverse_charge) then
     raise exception 'Unregistered purchase cannot claim ordinary supplier GST' using errcode='22023';
   end if;
   if v_tax='reverse_charge' and not d.reverse_charge then
     raise exception 'Reverse-charge purchase must be explicitly marked' using errcode='22023';
   end if;
   if v_tax in ('unregistered_purchase','composition_purchase','exempt_purchase','non_gst')
      and ((d.cgst+d.sgst+d.igst)<>0 or v_itc<>'not_applicable') then
     raise exception 'This purchase cannot carry input GST credit' using errcode='22023';
   end if;
   -- Client input can never self-approve credit. Registered supplier credit is
   -- promoted only by the server-side GSTR-2B matcher; blocked stays blocked.
   if v_tax in ('registered_purchase','reverse_charge') then
     v_itc=case when v_itc='blocked' then 'blocked' else 'pending' end;
   end if;
   v_gstr2b=case when v_tax='registered_purchase' then 'pending' else 'not_applicable' end;
 end if;

 insert into private.gst_document_compliance(
  document_id,organization_id,tax_treatment,exemption_code,
  exemption_confirmed_at,exemption_confirmed_by,itc_eligibility,gstr2b_status)
 values(v_id,p_org,v_tax,v_exemption,
  case when v_exemption is null then null else now() end,
  case when v_exemption is null then null else auth.uid() end,v_itc,v_gstr2b)
 on conflict(document_id) do update set
  tax_treatment=excluded.tax_treatment,
  exemption_code=excluded.exemption_code,
  exemption_confirmed_at=excluded.exemption_confirmed_at,
  exemption_confirmed_by=excluded.exemption_confirmed_by,
  itc_eligibility=excluded.itc_eligibility,
  gstr2b_status=case
   when private.gst_document_compliance.tax_treatment=excluded.tax_treatment
    and private.gst_document_compliance.gstr2b_status in ('matched','mismatch','missing')
   then private.gst_document_compliance.gstr2b_status
   else excluded.gstr2b_status end;
 return v_id;
end $fn$;

-- Include compliance state in every authorized document read.
create or replace function public.gst_document(p_org uuid,p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare d private.gst_business_documents;c private.gst_document_compliance;v_owner boolean;
begin
 perform private.finance_require(p_org,'invoice.view');
 select * into d from private.gst_business_documents where id=p_id
   and (organization_id=p_org or (counterparty_organization_id=p_org and status='issued'));
 if not found then raise exception 'Document unavailable' using errcode='42501';end if;
 select * into c from private.gst_document_compliance where document_id=d.id;
 v_owner=(d.organization_id=p_org);
 return jsonb_build_object(
   'id',d.id,'kind',d.kind,'status',d.status,'number',d.number,'date',d.document_date,
   'dueDate',d.due_date,'partyName',d.party_name,'partyAddress',d.party_address,
   'partyGstin',d.party_gstin,'partyState',d.party_state_code,'placeOfSupply',d.place_of_supply,
   'deliveryAddress',d.delivery_address,'reverseCharge',d.reverse_charge,
   'documentType',d.document_type,'notes',d.notes,'lines',d.lines,
   'subtotal',d.subtotal,'discount',d.discount,'taxable',d.taxable,
   'cgst',d.cgst,'sgst',d.sgst,'igst',d.igst,'total',d.total,'version',d.version,
   'taxTreatment',c.tax_treatment,'itcEligibility',c.itc_eligibility,
   'exemptionCode',c.exemption_code,'exemptionConfirmedAt',c.exemption_confirmed_at,
   'gstr2bStatus',c.gstr2b_status,'gstr2bPeriod',c.gstr2b_period,
   'itcPeriod',c.itc_period,
   'marketplaceOrderId',d.marketplace_order_id,
   'isOwner',v_owner,'snapshot',case when d.status='draft' then null else d.snapshot end);
end $fn$;

create or replace function public.gst_filing_workpaper(
 p_org uuid,p_from date,p_to date,p_kind text default 'sales_invoice')
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_count integer;v_rows jsonb;
begin
 perform private.finance_require(p_org,'invoice.view');
 if p_from is null or p_to is null or p_to<p_from
    or p_to>p_from+interval '366 days'
    or p_kind not in ('sales_invoice','purchase_bill') then
   raise exception 'Choose a valid filing period and document kind' using errcode='22023';
 end if;
 select count(*) into v_count from private.gst_business_documents d
 where d.organization_id=p_org and d.kind=p_kind
 and d.status=case when p_kind='sales_invoice' then 'issued' else 'recorded' end
 and d.document_date between p_from and p_to;
 if v_count>5000 then
   raise exception 'More than 5000 documents; split the export into shorter periods' using errcode='22023';
 end if;
 select coalesce(jsonb_agg(
   jsonb_build_object(
     'number',d.number,'kind',d.kind,'documentType',d.document_type,
     'date',d.document_date,'placeOfSupply',d.place_of_supply,
     'partyName',d.party_name,'partyGstin',d.party_gstin,'partyState',d.party_state_code,
     'supplierName',d.snapshot#>>'{issuer,name}','supplierGstin',d.snapshot#>>'{issuer,gstin}',
     'reverseCharge',d.reverse_charge,'taxTreatment',c.tax_treatment,
     'exemptionCode',c.exemption_code,
     'itcEligibility',c.itc_eligibility,'gstr2bStatus',c.gstr2b_status,
     'gstr2bPeriod',c.gstr2b_period,'itcPeriod',c.itc_period,
     'taxable',d.taxable,'cgst',d.cgst,'sgst',d.sgst,'igst',d.igst,
     'discount',d.discount,'total',d.total,'lines',d.lines)
   order by d.document_date,d.number,d.id),'[]'::jsonb)
 into v_rows
 from private.gst_business_documents d
 join private.gst_document_compliance c on c.document_id=d.id
 where d.organization_id=p_org and d.kind=p_kind
 and d.status=case when p_kind='sales_invoice' then 'issued' else 'recorded' end
 and d.document_date between p_from and p_to;
 return v_rows;
end $fn$;

create function public.gst_compliance_settings_read(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
begin
 perform private.finance_require(p_org,'invoice.view');
 return coalesce((select jsonb_build_object(
   'filingFrequency',filing_frequency,'hsnDigits',hsn_digits)
  from private.gst_compliance_settings where organization_id=p_org),
  jsonb_build_object('filingFrequency','monthly','hsnDigits',4));
end $fn$;

create function public.gst_compliance_settings_save(p_org uuid,p_input jsonb)
returns void language plpgsql security definer set search_path='' as $fn$
declare v_frequency text;v_hsn integer;
begin
 perform private.finance_require(p_org,'billing.manage');
 if jsonb_typeof(p_input) is distinct from 'object'
    or (p_input-array['filingFrequency','hsnDigits'])<>'{}'::jsonb
 then raise exception 'Invalid GST settings' using errcode='22023';end if;
 v_frequency=p_input->>'filingFrequency';v_hsn=(p_input->>'hsnDigits')::integer;
 if v_frequency not in ('monthly','quarterly') or v_hsn not in (4,6)
 then raise exception 'Invalid GST settings' using errcode='22023';end if;
 insert into private.gst_compliance_settings(organization_id,filing_frequency,hsn_digits)
 values(p_org,v_frequency,v_hsn)
 on conflict(organization_id) do update set filing_frequency=excluded.filing_frequency,
  hsn_digits=excluded.hsn_digits;
 insert into public.audit_logs(actor_user_id,organization_id,action,entity_type,entity_id)
 values(auth.uid(),p_org,'gst.compliance.settings.saved','gst_compliance_settings',p_org::text);
end $fn$;

-- Turnover is derived from the canonical issued invoice register. Users never
-- re-enter invoice totals in GST settings or return preparation.
create function public.gst_turnover_for_period(p_org uuid,p_period date)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_fy_start date;v_prior_start date;v_period_end date;
 v_prior numeric;v_current numeric;
begin
 perform private.finance_require(p_org,'invoice.view');
 if p_period is null or p_period<>date_trunc('month',p_period)::date then
  raise exception 'Choose a valid GST month' using errcode='22023';end if;
 v_fy_start=make_date(
   extract(year from p_period)::integer-
     case when extract(month from p_period)<4 then 1 else 0 end,4,1);
 v_prior_start=(v_fy_start-interval '1 year')::date;
 v_period_end=(p_period+interval '1 month'-interval '1 day')::date;
 select coalesce(sum(d.taxable),0) into v_prior
 from private.gst_business_documents d
 where d.organization_id=p_org and d.kind='sales_invoice' and d.status='issued'
  and d.document_date>=v_prior_start and d.document_date<v_fy_start;
 select coalesce(sum(d.taxable),0) into v_current
 from private.gst_business_documents d
 where d.organization_id=p_org and d.kind='sales_invoice' and d.status='issued'
  and d.document_date>=v_fy_start and d.document_date<=v_period_end;
 return jsonb_build_object('priorYearTurnover',v_prior,'currentYearTurnover',v_current);
end $fn$;

create function public.gst_gstr2b_import(p_org uuid,p_period date,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare r jsonb;v_count integer=0;v_matched integer;v_mismatch integer;v_missing integer;v_eligible numeric;
begin
 perform private.finance_require(p_org,'billing.manage');
 if p_period is null or p_period<>date_trunc('month',p_period)::date
    or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows)>10000 or octet_length(p_rows::text)>5000000 then
   raise exception 'Invalid GSTR-2B import' using errcode='22023';end if;
 if exists(select 1 from private.gst_return_periods
   where organization_id=p_org and filing_period=p_period) then
   raise exception 'A filed GST period cannot be reconciled again' using errcode='23505';end if;
 delete from private.gst_gstr2b_documents where organization_id=p_org and filing_period=p_period;
 for r in select * from jsonb_array_elements(p_rows) loop
   if jsonb_typeof(r) is distinct from 'object'
      or (r-array['supplierGstin','supplierName','invoiceNumber','invoiceDate','taxable',
                  'cgst','sgst','igst','cess','total','itcAvailable'])<>'{}'::jsonb then
     raise exception 'Invalid GSTR-2B row' using errcode='22023';end if;
   insert into private.gst_gstr2b_documents(
    organization_id,filing_period,supplier_gstin,supplier_name,invoice_number,invoice_date,
    taxable,cgst,sgst,igst,cess,total,itc_available)
   values(p_org,p_period,upper(btrim(r->>'supplierGstin')),left(btrim(coalesce(r->>'supplierName','')),200),
    upper(btrim(r->>'invoiceNumber')),(r->>'invoiceDate')::date,
    round((r->>'taxable')::numeric,2),round((r->>'cgst')::numeric,2),
    round((r->>'sgst')::numeric,2),round((r->>'igst')::numeric,2),
    round((r->>'cess')::numeric,2),round((r->>'total')::numeric,2),
    (r->>'itcAvailable')::boolean);
   v_count=v_count+1;
 end loop;

 update private.gst_document_compliance c set
  gstr2b_status='missing',
  gstr2b_period=p_period,
  itc_period=null,
  itc_eligibility=case when c.itc_eligibility='blocked' then 'blocked' else 'pending' end
 from private.gst_business_documents d
 where c.document_id=d.id and d.organization_id=p_org and d.kind='purchase_bill'
  and d.status='recorded' and c.tax_treatment='registered_purchase'
  and (c.itc_period is null or c.itc_period=p_period)
  and d.document_date>=p_period and d.document_date<(p_period+interval '1 month');

 update private.gst_document_compliance c set
  gstr2b_status=case when abs(d.taxable-b.taxable)<=1
      and abs(d.cgst-b.cgst)<=1 and abs(d.sgst-b.sgst)<=1
      and abs(d.igst-b.igst)<=1
      and abs(d.total-b.total)<=1 then 'matched' else 'mismatch' end,
  gstr2b_period=p_period,
  itc_period=case when abs(d.taxable-b.taxable)<=1
      and abs(d.cgst-b.cgst)<=1 and abs(d.sgst-b.sgst)<=1
      and abs(d.igst-b.igst)<=1 and abs(d.total-b.total)<=1
      and b.itc_available then p_period else null end,
  itc_eligibility=case
    when c.itc_eligibility='blocked' then 'blocked'
    when abs(d.taxable-b.taxable)<=1
      and abs(d.cgst-b.cgst)<=1 and abs(d.sgst-b.sgst)<=1
      and abs(d.igst-b.igst)<=1
      and abs(d.total-b.total)<=1 and b.itc_available then 'eligible'
    when not b.itc_available then 'ineligible'
    else 'pending' end
 from private.gst_business_documents d
 join private.gst_gstr2b_documents b on b.organization_id=d.organization_id
  and b.filing_period=p_period and b.supplier_gstin=d.party_gstin
  and upper(btrim(b.invoice_number))=upper(btrim(d.number))
  and b.invoice_date=d.document_date
 where c.document_id=d.id and d.organization_id=p_org and d.kind='purchase_bill'
  and d.status='recorded' and c.tax_treatment='registered_purchase'
  and (c.itc_period is null or c.itc_period=p_period)
  and d.document_date<(p_period+interval '1 month');

 select count(*) filter(where c.gstr2b_status='matched' and c.gstr2b_period=p_period),
        count(*) filter(where c.gstr2b_status='mismatch' and c.gstr2b_period=p_period),
        count(*) filter(where c.gstr2b_status='missing' and c.gstr2b_period=p_period),
        coalesce(sum(d.cgst+d.sgst+d.igst) filter(
          where c.itc_eligibility='eligible' and c.itc_period=p_period),0)
 into v_matched,v_mismatch,v_missing,v_eligible
 from private.gst_business_documents d join private.gst_document_compliance c on c.document_id=d.id
 where d.organization_id=p_org and d.kind='purchase_bill' and d.status='recorded';
 insert into public.audit_logs(actor_user_id,organization_id,action,entity_type,entity_id,metadata)
 values(auth.uid(),p_org,'gst.gstr2b.imported','gst_gstr2b_period',p_period::text,
  jsonb_build_object('rows',v_count,'matched',v_matched,'mismatch',v_mismatch,'missing',v_missing));
 return jsonb_build_object('imported',v_count,'matched',v_matched,'mismatch',v_mismatch,
  'missing',v_missing,'eligibleItc',v_eligible);
end $fn$;

create function public.gst_return_preview(p_org uuid,p_period date)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare v_start date;v_end date;v_output numeric;v_taxable numeric;v_exempt numeric;v_nil numeric;
 v_non_gst numeric;v_eligible numeric;v_pending numeric;v_rcm numeric;v_opening numeric;
 v_available numeric;v_used numeric;v_cash numeric;v_closing numeric;v_saved private.gst_return_periods;
begin
 perform private.finance_require(p_org,'invoice.view');
 if p_period is null or p_period<>date_trunc('month',p_period)::date then
  raise exception 'Choose a valid GST month' using errcode='22023';end if;
 v_start=p_period;v_end=(p_period+interval '1 month'-interval '1 day')::date;
 select coalesce(sum(case when c.tax_treatment='taxable' and not d.reverse_charge
                          then d.cgst+d.sgst+d.igst else 0 end),0),
        coalesce(sum(case when c.tax_treatment='taxable' then d.taxable else 0 end),0),
        coalesce(sum(case when c.tax_treatment='exempt' then d.taxable else 0 end),0),
        coalesce(sum(case when c.tax_treatment='nil_rated' then d.taxable else 0 end),0),
        coalesce(sum(case when c.tax_treatment='non_gst' then d.taxable else 0 end),0)
 into v_output,v_taxable,v_exempt,v_nil,v_non_gst
 from private.gst_business_documents d join private.gst_document_compliance c on c.document_id=d.id
 where d.organization_id=p_org and d.kind='sales_invoice' and d.status='issued'
  and d.document_date between v_start and v_end;
 select coalesce(sum(case when c.itc_eligibility='eligible' and c.gstr2b_status='matched'
                          and c.itc_period=p_period
                          then d.cgst+d.sgst+d.igst else 0 end),0),
        coalesce(sum(case when c.itc_eligibility='pending'
                          then d.cgst+d.sgst+d.igst else 0 end),0),
        coalesce(sum(case when c.tax_treatment='reverse_charge'
                          and d.document_date between v_start and v_end
                          then d.cgst+d.sgst+d.igst else 0 end),0)
 into v_eligible,v_pending,v_rcm
 from private.gst_business_documents d join private.gst_document_compliance c on c.document_id=d.id
 where d.organization_id=p_org and d.kind='purchase_bill' and d.status='recorded'
  and d.document_date<=v_end;
 select * into v_saved from private.gst_return_periods
  where organization_id=p_org and filing_period=p_period;
 if found then
  return jsonb_build_object('period',p_period,'filed',true,'arn',v_saved.arn,
   'outputTax',v_saved.output_tax,'taxableTurnover',v_taxable,'exemptTurnover',v_exempt,
   'nilRatedTurnover',v_nil,'nonGstTurnover',v_non_gst,'eligibleItc',v_saved.eligible_itc,
   'pendingItc',v_pending,'openingItc',v_saved.opening_itc,'itcUtilized',v_saved.utilized_itc,
   'reverseChargeCash',v_saved.reverse_charge_cash,'cashPayable',v_saved.cash_payable,
   'closingItc',v_saved.closing_itc);
 end if;
 select coalesce(closing_itc,0) into v_opening from private.gst_return_periods
  where organization_id=p_org and filing_period<p_period
  order by filing_period desc limit 1;
 v_opening=coalesce(v_opening,0);v_available=v_opening+v_eligible;
 v_used=least(v_available,v_output);v_cash=greatest(v_output-v_used,0)+v_rcm;
 v_closing=greatest(v_available-v_used,0);
 return jsonb_build_object('period',p_period,'filed',false,'arn',null,
  'outputTax',v_output,'taxableTurnover',v_taxable,'exemptTurnover',v_exempt,
  'nilRatedTurnover',v_nil,'nonGstTurnover',v_non_gst,'eligibleItc',v_eligible,
  'pendingItc',v_pending,'openingItc',v_opening,'itcUtilized',v_used,
  'reverseChargeCash',v_rcm,'cashPayable',v_cash,'closingItc',v_closing);
end $fn$;

create function public.gst_return_period_mark_filed(p_org uuid,p_period date,p_arn text default null)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare v jsonb;v_arn text;
begin
 perform private.finance_require(p_org,'billing.manage');
 if exists(select 1 from private.gst_return_periods where organization_id=p_org and filing_period=p_period) then
  raise exception 'This GST period is already locked as filed' using errcode='23505';end if;
 v_arn=nullif(upper(btrim(coalesce(p_arn,''))),'');
 if v_arn is not null and v_arn !~ '^[A-Z0-9]{10,30}$' then
  raise exception 'Invalid GST ARN' using errcode='22023';end if;
 v=public.gst_return_preview(p_org,p_period);
 insert into private.gst_return_periods(
  organization_id,filing_period,output_tax,eligible_itc,opening_itc,utilized_itc,
  reverse_charge_cash,cash_payable,closing_itc,arn,filed_by)
 values(p_org,p_period,(v->>'outputTax')::numeric,(v->>'eligibleItc')::numeric,
  (v->>'openingItc')::numeric,(v->>'itcUtilized')::numeric,
  (v->>'reverseChargeCash')::numeric,(v->>'cashPayable')::numeric,
  (v->>'closingItc')::numeric,v_arn,auth.uid());
 insert into public.audit_logs(actor_user_id,organization_id,action,entity_type,entity_id,metadata)
 values(auth.uid(),p_org,'gst.period.marked_filed','gst_return_period',p_period::text,
  jsonb_build_object('arn',v_arn,'closingItc',v->'closingItc'));
 return public.gst_return_preview(p_org,p_period);
end $fn$;

revoke all on function
 public.gst_document_save(uuid,jsonb),
 public.gst_compliance_settings_read(uuid),public.gst_compliance_settings_save(uuid,jsonb),
 public.gst_turnover_for_period(uuid,date),
 public.gst_gstr2b_import(uuid,date,jsonb),public.gst_return_preview(uuid,date),
 public.gst_return_period_mark_filed(uuid,date,text)
from public,anon;
grant execute on function
 public.gst_document_save(uuid,jsonb),
 public.gst_compliance_settings_read(uuid),public.gst_compliance_settings_save(uuid,jsonb),
 public.gst_turnover_for_period(uuid,date),
 public.gst_gstr2b_import(uuid,date,jsonb),public.gst_return_preview(uuid,date),
 public.gst_return_period_mark_filed(uuid,date,text)
to authenticated;
commit;
