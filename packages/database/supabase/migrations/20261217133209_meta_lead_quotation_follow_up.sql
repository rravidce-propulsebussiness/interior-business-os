begin;

alter table public.meta_lead_forms
  add column if not exists quote_follow_up_enabled boolean not null default false,
  add column if not exists quote_construction_brochure_url text not null default '',
  add column if not exists quote_interiors_brochure_url text not null default '';

commit;
