-- Commit-ordered incremental change feed for Leads, Quotations and Customers.
-- Key-only triggers avoid converting/sorting TOASTed rows as jsonb. Deletion
-- tombstones survive row removal. Only (recordId, revision, action) metadata
-- is exposed; record contents remain governed by existing RLS loaders.
begin;

create table private.mobile_domain_feed_scopes (
  organization_id uuid not null,
  domain text not null check (domain in ('lead', 'quotation', 'customer')),
  generation uuid not null default gen_random_uuid(),
  revision bigint not null default 0 check (revision >= 0),
  floor bigint not null default 0 check (floor >= 0 and floor <= revision),
  updated_at timestamptz not null default now(),
  primary key (organization_id, domain)
);

create table private.mobile_domain_feed_heads (
  organization_id uuid not null,
  domain text not null check (domain in ('lead', 'quotation', 'customer')),
  record_id uuid not null,
  revision bigint not null check (revision > 0),
  action text not null check (action in ('upsert', 'delete')),
  updated_at timestamptz not null default now(),
  primary key (organization_id, domain, record_id)
);
-- Supports O(log N + K) cursor pagination in strict commit-revision order.
create index mobile_domain_feed_heads_cursor
  on private.mobile_domain_feed_heads (organization_id, domain, revision);

create table private.mobile_domain_feed_pending (
  transaction_id xid8 not null,
  organization_id uuid not null,
  domain text not null check (domain in ('lead', 'quotation', 'customer')),
  record_id uuid not null,
  action text not null check (action in ('upsert', 'delete')),
  primary key (transaction_id, organization_id, domain, record_id)
);

do $security$
declare
  t text;
begin
  foreach t in array array[
    'mobile_domain_feed_scopes',
    'mobile_domain_feed_heads',
    'mobile_domain_feed_pending'
  ] loop
    execute format('alter table private.%I enable row level security', t);
    execute format('alter table private.%I force row level security', t);
    execute format('revoke all on private.%I from public, anon, authenticated', t);
    execute format('create policy deny_client on private.%I as restrictive for all to public using (false) with check (false)', t);
  end loop;
end
$security$;

create function private.mobile_domain_feed_enqueue(
  p_org uuid,
  p_domain text,
  p_record_id uuid,
  p_action text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_org is null or p_record_id is null
     or p_domain not in ('lead', 'quotation', 'customer')
     or p_action not in ('upsert', 'delete')
  then
    return;
  end if;
  -- Avoid rewriting an identical pending row during repeated in-tx edits.
  insert into private.mobile_domain_feed_pending (
    transaction_id, organization_id, domain, record_id, action
  ) values (pg_current_xact_id(), p_org, p_domain, p_record_id, p_action)
  on conflict (transaction_id, organization_id, domain, record_id) do update
    set action = excluded.action
  where private.mobile_domain_feed_pending.action is distinct from excluded.action;
end
$$;

create function private.mobile_domain_feed_flush()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s record;
  r record;
  v_rev bigint;
begin
  -- Serialize scope revisions in deterministic (organization_id, domain) order.
  for s in
    select distinct organization_id, domain
      from private.mobile_domain_feed_pending
     where transaction_id = pg_current_xact_id()
     order by organization_id, domain
  loop
    insert into private.mobile_domain_feed_scopes (organization_id, domain)
      values (s.organization_id, s.domain)
    on conflict (organization_id, domain) do nothing;
    perform 1
      from private.mobile_domain_feed_scopes
     where organization_id = s.organization_id and domain = s.domain
     for update;
    select revision into strict v_rev
      from private.mobile_domain_feed_scopes
     where organization_id = s.organization_id and domain = s.domain;
    for r in
      select record_id, action
        from private.mobile_domain_feed_pending
       where transaction_id = pg_current_xact_id()
         and organization_id = s.organization_id
         and domain = s.domain
       order by record_id
    loop
      v_rev := v_rev + 1;
      insert into private.mobile_domain_feed_heads (
        organization_id, domain, record_id, revision, action, updated_at
      ) values (s.organization_id, s.domain, r.record_id, v_rev, r.action, now())
      on conflict (organization_id, domain, record_id) do update
        set revision = excluded.revision,
            action = excluded.action,
            updated_at = excluded.updated_at;
    end loop;
    update private.mobile_domain_feed_scopes
       set revision = v_rev,
           updated_at = now()
     where organization_id = s.organization_id and domain = s.domain;
  end loop;
  delete from private.mobile_domain_feed_pending
   where transaction_id = pg_current_xact_id();
  return null;
end
$$;

create constraint trigger mobile_domain_feed_flush
  after insert or update on private.mobile_domain_feed_pending
  deferrable initially deferred
  for each row execute function private.mobile_domain_feed_flush();

create function private.mobile_domain_feed_lead_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'lead', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'lead', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'lead', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'lead', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_lead_child()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'lead', old.lead_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'lead', new.lead_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_lead_quote_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'lead', old.lead_id, 'upsert');
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'quotation', old.quotation_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'lead', new.lead_id, 'upsert');
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'quotation', new.quotation_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_quotation_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'quotation', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'quotation', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'quotation', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'quotation', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_quotation_child()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'quotation', old.quotation_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'quotation', new.quotation_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_quotation_revision_child()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_qid uuid;
begin
  if tg_op <> 'INSERT' then
    select quotation_id into v_qid
      from public.quotation_revisions
     where organization_id = old.organization_id and id = old.revision_id;
    if v_qid is not null then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'quotation', v_qid, 'upsert');
    end if;
  end if;
  if tg_op <> 'DELETE' then
    select quotation_id into v_qid
      from public.quotation_revisions
     where organization_id = new.organization_id and id = new.revision_id;
    if v_qid is not null then
      perform private.mobile_domain_feed_enqueue(new.organization_id, 'quotation', v_qid, 'upsert');
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_customer_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'customer', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'customer', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'customer', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'customer', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_truncated()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_domains text[] := string_to_array(tg_argv[0], ',');
begin
  update private.mobile_domain_feed_scopes
     set generation = gen_random_uuid(),
         floor = revision,
         updated_at = now()
   where domain = any(v_domains);
  return null;
end
$$;

create trigger mobile_domain_feed_leads
  after insert or update or delete on public.leads
  for each row execute function private.mobile_domain_feed_lead_root();
create trigger mobile_domain_feed_leads_trunc
  before truncate on public.leads
  for each statement execute function private.mobile_domain_feed_truncated('lead');

create trigger mobile_domain_feed_lead_activities
  after insert or update or delete on public.lead_activities
  for each row execute function private.mobile_domain_feed_lead_child();
create trigger mobile_domain_feed_lead_activities_trunc
  before truncate on public.lead_activities
  for each statement execute function private.mobile_domain_feed_truncated('lead');

create trigger mobile_domain_feed_lead_quote_links
  after insert or update or delete on private.lead_quotation_links
  for each row execute function private.mobile_domain_feed_lead_quote_link();
create trigger mobile_domain_feed_lead_quote_links_trunc
  before truncate on private.lead_quotation_links
  for each statement execute function private.mobile_domain_feed_truncated('lead,quotation');

create trigger mobile_domain_feed_quotations
  after insert or update or delete on public.quotations
  for each row execute function private.mobile_domain_feed_quotation_root();
create trigger mobile_domain_feed_quotations_trunc
  before truncate on public.quotations
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_quotation_revisions
  after insert or update or delete on public.quotation_revisions
  for each row execute function private.mobile_domain_feed_quotation_child();
create trigger mobile_domain_feed_quotation_revisions_trunc
  before truncate on public.quotation_revisions
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_quotation_responses
  after insert or update or delete on public.quotation_customer_responses
  for each row execute function private.mobile_domain_feed_quotation_child();
create trigger mobile_domain_feed_quotation_responses_trunc
  before truncate on public.quotation_customer_responses
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_quotation_finals
  after insert or update or delete on private.quotation_final_selections
  for each row execute function private.mobile_domain_feed_quotation_child();
create trigger mobile_domain_feed_quotation_finals_trunc
  before truncate on private.quotation_final_selections
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_quotation_items
  after insert or update or delete on public.quotation_items
  for each row execute function private.mobile_domain_feed_quotation_revision_child();
create trigger mobile_domain_feed_quotation_items_trunc
  before truncate on public.quotation_items
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_quotation_share_links
  after insert or update or delete on public.quotation_share_links
  for each row execute function private.mobile_domain_feed_quotation_revision_child();
create trigger mobile_domain_feed_quotation_share_links_trunc
  before truncate on public.quotation_share_links
  for each statement execute function private.mobile_domain_feed_truncated('quotation');

create trigger mobile_domain_feed_customers
  after insert or update or delete on public.customers
  for each row execute function private.mobile_domain_feed_customer_root();
create trigger mobile_domain_feed_customers_trunc
  before truncate on public.customers
  for each statement execute function private.mobile_domain_feed_truncated('customer');

-- Bootstrap existing organizations and live record heads.
insert into private.mobile_domain_feed_scopes (organization_id, domain)
  select o.id, d
    from public.organizations o
   cross join unnest(array['lead', 'quotation', 'customer']) d
on conflict (organization_id, domain) do nothing;

insert into private.mobile_domain_feed_heads (organization_id, domain, record_id, revision, action)
  select organization_id, 'lead', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.leads
union all
  select organization_id, 'quotation', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.quotations
union all
  select organization_id, 'customer', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.customers;

update private.mobile_domain_feed_scopes s
   set revision = coalesce((
     select max(h.revision)
       from private.mobile_domain_feed_heads h
      where h.organization_id = s.organization_id and h.domain = s.domain
   ), 0);

create function public.mobile_domain_feed_since(
  p_org uuid,
  p_domain text,
  p_after_revision bigint default 0,
  p_generation uuid default null,
  p_limit integer default 200
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_perm text;
  v_scope private.mobile_domain_feed_scopes;
  v_after bigint := greatest(coalesce(p_after_revision, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_changes jsonb;
  v_count integer;
begin
  v_perm := case p_domain
    when 'lead' then 'lead.view'
    when 'quotation' then 'quotation.view'
    when 'customer' then 'customer.view'
  end;
  if v_perm is null then
    raise exception 'Unsupported change feed domain' using errcode = '22023';
  end if;
  if auth.uid() is null or p_org is null
     or not coalesce(private.is_active_user(), false)
     or not coalesce(private.has_permission(p_org, v_perm), false)
  then
    raise exception 'Change feed access denied' using errcode = '42501';
  end if;
  select * into v_scope
    from private.mobile_domain_feed_scopes
   where organization_id = p_org and domain = p_domain;
  if not found then
    return jsonb_build_object(
      'complete', false,
      'domain', p_domain,
      'generation', null,
      'headRevision', '0',
      'floorRevision', '0',
      'hasMore', false,
      'changes', '[]'::jsonb
    );
  end if;
  if p_generation is not null
     and (p_generation is distinct from v_scope.generation or v_after < v_scope.floor or v_after > v_scope.revision)
  then
    return jsonb_build_object(
      'complete', false,
      'domain', p_domain,
      'generation', v_scope.generation,
      'headRevision', v_scope.revision::text,
      'floorRevision', v_scope.floor::text,
      'hasMore', false,
      'changes', '[]'::jsonb
    );
  end if;
  if p_generation is null and v_after > 0 then
    return jsonb_build_object(
      'complete', false,
      'domain', p_domain,
      'generation', v_scope.generation,
      'headRevision', v_scope.revision::text,
      'floorRevision', v_scope.floor::text,
      'hasMore', false,
      'changes', '[]'::jsonb
    );
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'recordId', h.record_id,
           'revision', h.revision::text,
           'action', h.action
         ) order by h.revision), '[]'::jsonb),
         count(*)
    into v_changes, v_count
    from (
      select record_id, revision, action
        from private.mobile_domain_feed_heads
       where organization_id = p_org
         and domain = p_domain
         and revision > v_after
       order by revision
       limit v_limit + 1
    ) h;
  if v_count > v_limit then
    select coalesce(jsonb_agg(elem), '[]'::jsonb)
      into v_changes
      from (
        select value as elem
          from jsonb_array_elements(v_changes) with ordinality as x(value, ord)
         where ord <= v_limit
         order by ord
      ) trimmed;
  end if;
  return jsonb_build_object(
    'complete', true,
    'domain', p_domain,
    'generation', v_scope.generation,
    'headRevision', v_scope.revision::text,
    'floorRevision', v_scope.floor::text,
    'hasMore', v_count > v_limit,
    'changes', v_changes
  );
end
$$;

revoke all on function
  private.mobile_domain_feed_enqueue(uuid, text, uuid, text),
  private.mobile_domain_feed_flush(),
  private.mobile_domain_feed_lead_root(),
  private.mobile_domain_feed_lead_child(),
  private.mobile_domain_feed_lead_quote_link(),
  private.mobile_domain_feed_quotation_root(),
  private.mobile_domain_feed_quotation_child(),
  private.mobile_domain_feed_quotation_revision_child(),
  private.mobile_domain_feed_customer_root(),
  private.mobile_domain_feed_truncated()
from public, anon, authenticated;

revoke all on function
  public.mobile_domain_feed_since(uuid, text, bigint, uuid, integer)
from public, anon;
grant execute on function
  public.mobile_domain_feed_since(uuid, text, bigint, uuid, integer)
to authenticated;

do $reset$
declare
  entries text;
  targets regclass[] := private.test_reset_targets();
  candidate regclass;
begin
  foreach candidate in array array[
    'private.mobile_domain_feed_heads'::regclass,
    'private.mobile_domain_feed_pending'::regclass
  ] loop
    if not (candidate = any(targets)) then
      targets := targets || candidate;
    end if;
  end loop;
  select string_agg(pg_catalog.quote_literal(pg_catalog.format('%I.%I', n.nspname, c.relname)) || '::regclass', ',' order by t.ord)
    into entries
    from unnest(targets) with ordinality as t(target, ord)
    join pg_catalog.pg_class c on c.oid = t.target
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace;
  execute format(
    $def$create or replace function private.test_reset_targets() returns regclass[] language sql stable set search_path='' as $function$ select array[%s]::regclass[] $function$$def$,
    entries
  );
end
$reset$;

commit;
