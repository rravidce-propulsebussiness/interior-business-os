\set ON_ERROR_STOP on
-- The existing fixture opens one disposable transaction with canonical stages.
\ir project-item-schedule-receipt-fixture.sql
reset role;
select set_config('test.qc_media_project', :'schedule_project', true);
select set_config('test.qc_media_stage', :'schedule_foundation', true);

create function pg_temp.evidence_assert(value boolean, label text)
returns void language plpgsql as $$
begin
 if value is distinct from true then raise exception 'FAIL: %', label; end if;
 raise notice 'PASS: %', label;
end;
$$;
create function pg_temp.evidence_denied(statement text, expected_state text, label text)
returns void language plpgsql as $$
begin
 begin execute statement;
 exception when others then
  if sqlstate = expected_state then raise notice 'PASS: %', label; return; end if;
  raise exception 'FAIL: % (unexpected %: %)', label, sqlstate, sqlerrm;
 end;
 raise exception 'FAIL: % (operation was allowed)', label;
end;
$$;
create function pg_temp.evidence_review(org uuid, project uuid, photo uuid, note text)
returns uuid language plpgsql as $$
declare review uuid;
begin
 insert into private.construction_stage_qc_item_reviews
  (organization_id, project_id, stage_id, check_index, check_title,
   decision, notes, photo_id, reviewed_by, onsite_confirmed)
 values(org, project, current_setting('test.qc_media_stage')::uuid, 0,
  'Pre-pour structural clearance', 'passed', note, photo,
  '11111111-1111-4111-8111-111111111111', true)
 returning id into review;
 return review;
end;
$$;

select pg_temp.evidence_assert((select convalidated from pg_constraint
 where conrelid = 'private.construction_stage_qc_item_reviews'::regclass
 and conname = 'stage_qc_reviews_project_photo_fk'),
 'a clean installation validates all existing QC evidence');
do $fixture$
declare
 org uuid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
 project uuid = current_setting('test.qc_media_project')::uuid;
 photo uuid; label text;
begin
 foreach label in array array['unreferenced', 'earlier', 'latest'] loop
  insert into private.site_media
   (organization_id, project_id, filename, mime, bytes, category, caption, uploaded_by)
  values(org, project, label || '.png', 'image/png', decode('89504e470d0a1a0a', 'hex'),
   'inspection', 'Disposable QC evidence', '11111111-1111-4111-8111-111111111111')
  returning id into photo;
  update private.site_media set r2_key = 'site/' || org || '/' || project || '/' || photo,
   r2_byte_size = 8, r2_sha256 = repeat('a', 64) where id = photo;
  perform set_config('test.qc_media_' || label, photo::text, true);
  if label <> 'unreferenced' then
   perform pg_temp.evidence_review(org, project, photo, label || ' retained QC finding');
  end if;
 end loop;
end;
$fixture$;

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
do $discard$
declare
 org uuid = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
 project uuid = current_setting('test.qc_media_project')::uuid;
 result jsonb; label text;
begin
 foreach label in array array['earlier', 'latest'] loop
  result = public.project_site_media_discard(org, project,
   current_setting('test.qc_media_' || label)::uuid);
  perform pg_temp.evidence_assert(result = '{"discarded":false,"r2_key":""}'::jsonb,
   label || ' QC evidence cannot be discarded or authorize R2 deletion');
 end loop;
 result = public.project_site_media_discard(org, project,
  current_setting('test.qc_media_unreferenced')::uuid);
 perform pg_temp.evidence_assert((result->>'discarded')::boolean = true
  and result->>'r2_key' = 'site/' || org || '/' || project || '/' || current_setting('test.qc_media_unreferenced'),
  'an own fresh unreferenced upload can still be cleaned up');
end;
$discard$;
select pg_temp.evidence_denied(format('select pg_temp.evidence_review(%L,%L,%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', :'schedule_project',
 current_setting('test.qc_media_latest'), 'Direct untrusted write'), '42501',
 'the additive integrity rule grants no direct authenticated QC writes');
reset role;
select pg_temp.evidence_assert((select count(*) = 2 from private.site_media
 where id in (current_setting('test.qc_media_earlier')::uuid,
 current_setting('test.qc_media_latest')::uuid)) and not exists(select 1 from private.site_media
 where id = current_setting('test.qc_media_unreferenced')::uuid),
 'referenced photos survive while only the unreferenced upload is removed');
select pg_temp.evidence_denied(format('delete from private.site_media where id=%L',
 current_setting('test.qc_media_earlier')), '23503',
 'the database protects earlier evidence independently of the cleanup helper');
select pg_temp.evidence_denied(format('select pg_temp.evidence_review(%L,%L,%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', :'schedule_project',
 gen_random_uuid(), 'Missing photo'), '23503', 'a new review cannot reference missing media');
select pg_temp.evidence_denied(format('select pg_temp.evidence_review(%L,%L,%L,%L)',
 gen_random_uuid(), :'schedule_project', current_setting('test.qc_media_latest'),
 'Wrong company'), '23503', 'a photo ID cannot be reused across companies');
select pg_temp.evidence_denied(format('select pg_temp.evidence_review(%L,%L,%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', gen_random_uuid(), current_setting('test.qc_media_latest'),
 'Wrong project'), '23503', 'a photo ID cannot be reused across projects');
select pg_temp.evidence_denied(format(
 'update private.construction_stage_qc_item_reviews set photo_id=%L where photo_id=%L',
 gen_random_uuid(), current_setting('test.qc_media_latest')), '23503',
 'an existing review cannot be moved onto missing media');

-- Exercise the actual additive migration against a legacy orphan, without
-- deleting that review, substituting another photo, or committing the fixture.
alter table private.construction_stage_qc_item_reviews
 drop constraint stage_qc_reviews_project_photo_fk;
select gen_random_uuid() as orphan_photo \gset
select pg_temp.evidence_review('dddddddd-dddd-4ddd-8ddd-dddddddddddd',
 :'schedule_project', :'orphan_photo', 'Historical inspection: original evidence awaiting recovery')
 as orphan_review \gset
select to_jsonb(r)::text as orphan_before from private.construction_stage_qc_item_reviews r
 where id = :'orphan_review' \gset
\ir ../supabase/migrations/20261223160000_qc_media_integrity.sql
select pg_temp.evidence_assert((select not convalidated from pg_constraint
 where conrelid = 'private.construction_stage_qc_item_reviews'::regclass
 and conname = 'stage_qc_reviews_project_photo_fk') and
 (select to_jsonb(r) = :'orphan_before'::jsonb from private.construction_stage_qc_item_reviews r
 where id = :'orphan_review'), 'migration preserves orphan history and explicitly leaves validation pending');
select pg_temp.evidence_denied(format('select pg_temp.evidence_review(%L,%L,%L,%L)',
 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', :'schedule_project',
 :'orphan_photo', 'New invalid finding'), '23503',
 'NOT VALID does not allow new invalid evidence references');
select pg_temp.evidence_denied(format('delete from private.site_media where id=%L',
 current_setting('test.qc_media_latest')), '23503',
 'pending historical validation still protects every surviving referenced photo');

-- Simulate recovery of the original archived photo ID in this disposable test.
insert into private.site_media
 (id, organization_id, project_id, filename, mime, bytes, category, caption, uploaded_by)
values(:'orphan_photo', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', :'schedule_project',
 'recovered-original.png', 'image/png', decode('89504e470d0a1a0a', 'hex'), 'inspection',
 'Recovered original evidence', '11111111-1111-4111-8111-111111111111');
\ir ../supabase/migrations/20261223160000_qc_media_integrity.sql
select pg_temp.evidence_assert((select convalidated from pg_constraint
 where conrelid = 'private.construction_stage_qc_item_reviews'::regclass
 and conname = 'stage_qc_reviews_project_photo_fk') and
 (select to_jsonb(r) = :'orphan_before'::jsonb from private.construction_stage_qc_item_reviews r
 where id = :'orphan_review'), 'recovering original evidence permits validation without rewriting QC history');
rollback;
