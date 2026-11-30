begin;
set local lock_timeout = '5s';
-- Match the existing force-RLS invariant for all public tables.
-- The private, non-callable trigger runs as the trusted BYPASSRLS owner.
alter table public.project_live_updates force row level security;
commit;
