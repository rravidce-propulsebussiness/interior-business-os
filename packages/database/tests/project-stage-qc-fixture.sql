-- Run in the test-owned database after the canonical signed project setup.
-- Complete real field work/checks and submit Foundation through its canonical path.
select pg_temp.execute_stage('SITE_PREP');
select pg_temp.execute_stage('FOUNDATION');
select pg_temp.as_user('11111111-1111-4111-8111-111111111111');
select pg_temp.photo('inspection','Retained on-site QC evidence');
-- The shared custom timeline has no optional ordered-flow metadata. Add a
-- narrowly scoped synthetic signed-revision fixture for source invalidation
-- and early-QC ordering tests; canonical field execution above stays intact.
insert into private.project_stage_guidance(organization_id,project_id,stage_id,revision_id,flow)
values(pg_temp.org(),pg_temp.project(),pg_temp.stage('FOUNDATION'),current_setting('test.flow_revision')::uuid,
 '[{"kind":"work","index":0},{"kind":"work","index":1},{"kind":"work","index":2},{"kind":"work","index":3},{"kind":"check","index":0},{"kind":"qc","index":0}]');
