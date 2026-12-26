-- Expand the commit-ordered domain change feed to Projects, Invoices and Payments.
-- Key-only triggers avoid converting/sorting TOASTed rows as jsonb. Access checks
-- match the existing RLS policies (commercial_access for projects, finance_access
-- for invoices and payments, including module entitlements).
begin;

alter table private.mobile_domain_feed_scopes
  drop constraint mobile_domain_feed_scopes_domain_check;
alter table private.mobile_domain_feed_scopes
  add constraint mobile_domain_feed_scopes_domain_check
  check (domain in ('lead', 'quotation', 'customer', 'project', 'invoice', 'payment'));

alter table private.mobile_domain_feed_heads
  drop constraint mobile_domain_feed_heads_domain_check;
alter table private.mobile_domain_feed_heads
  add constraint mobile_domain_feed_heads_domain_check
  check (domain in ('lead', 'quotation', 'customer', 'project', 'invoice', 'payment'));

alter table private.mobile_domain_feed_pending
  drop constraint mobile_domain_feed_pending_domain_check;
alter table private.mobile_domain_feed_pending
  add constraint mobile_domain_feed_pending_domain_check
  check (domain in ('lead', 'quotation', 'customer', 'project', 'invoice', 'payment'));

create or replace function private.mobile_domain_feed_enqueue(
  p_org uuid,
  p_domain text,
  p_record_id uuid,
  p_action text
) returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_org is null or p_record_id is null
     or p_domain not in ('lead', 'quotation', 'customer', 'project', 'invoice', 'payment')
     or p_action not in ('upsert', 'delete')
  then
    return;
  end if;
  insert into private.mobile_domain_feed_pending (
    transaction_id, organization_id, domain, record_id, action
  ) values (pg_current_xact_id(), p_org, p_domain, p_record_id, p_action)
  on conflict (transaction_id, organization_id, domain, record_id) do update
    set action = excluded.action
  where private.mobile_domain_feed_pending.action is distinct from excluded.action;
end
$$;

create function private.mobile_domain_feed_project_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'project', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'project', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'project', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'project', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_invoice_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'invoice', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'invoice', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'invoice', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'invoice', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_invoice_child()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'invoice', old.invoice_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'invoice', new.invoice_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_payment_root()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'payment', new.id, 'upsert');
  elsif tg_op = 'DELETE' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'payment', old.id, 'delete');
  else
    if old.organization_id is distinct from new.organization_id
       or old.id is distinct from new.id
    then
      perform private.mobile_domain_feed_enqueue(old.organization_id, 'payment', old.id, 'delete');
    end if;
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'payment', new.id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_payment_child()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'payment', old.payment_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'payment', new.payment_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create function private.mobile_domain_feed_payment_allocation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'payment', old.payment_id, 'upsert');
    perform private.mobile_domain_feed_enqueue(old.organization_id, 'invoice', old.invoice_id, 'upsert');
  end if;
  if tg_op <> 'DELETE' then
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'payment', new.payment_id, 'upsert');
    perform private.mobile_domain_feed_enqueue(new.organization_id, 'invoice', new.invoice_id, 'upsert');
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;

create trigger mobile_domain_feed_projects
  after insert or update or delete on public.projects
  for each row execute function private.mobile_domain_feed_project_root();
create trigger mobile_domain_feed_projects_trunc
  before truncate on public.projects
  for each statement execute function private.mobile_domain_feed_truncated('project');

create trigger mobile_domain_feed_invoices
  after insert or update or delete on public.invoices
  for each row execute function private.mobile_domain_feed_invoice_root();
create trigger mobile_domain_feed_invoices_trunc
  before truncate on public.invoices
  for each statement execute function private.mobile_domain_feed_truncated('invoice');

create trigger mobile_domain_feed_invoice_items
  after insert or update or delete on public.invoice_items
  for each row execute function private.mobile_domain_feed_invoice_child();
create trigger mobile_domain_feed_invoice_items_trunc
  before truncate on public.invoice_items
  for each statement execute function private.mobile_domain_feed_truncated('invoice');

create trigger mobile_domain_feed_payments
  after insert or update or delete on public.payments
  for each row execute function private.mobile_domain_feed_payment_root();
create trigger mobile_domain_feed_payments_trunc
  before truncate on public.payments
  for each statement execute function private.mobile_domain_feed_truncated('payment');

create trigger mobile_domain_feed_payment_allocations
  after insert or update or delete on public.payment_allocations
  for each row execute function private.mobile_domain_feed_payment_allocation();
create trigger mobile_domain_feed_payment_allocations_trunc
  before truncate on public.payment_allocations
  for each statement execute function private.mobile_domain_feed_truncated('payment,invoice');

create trigger mobile_domain_feed_receipts
  after insert or update or delete on public.receipts
  for each row execute function private.mobile_domain_feed_payment_child();
create trigger mobile_domain_feed_receipts_trunc
  before truncate on public.receipts
  for each statement execute function private.mobile_domain_feed_truncated('payment');

-- Ensure every newly created organization immediately has all six feed scopes
-- so empty domains return a valid cursor instead of looping on resync.
create function private.mobile_domain_feed_org_created()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into private.mobile_domain_feed_scopes (organization_id, domain)
    select new.id, d
      from unnest(array['lead', 'quotation', 'customer', 'project', 'invoice', 'payment']) d
  on conflict (organization_id, domain) do nothing;
  return new;
end
$$;
create trigger mobile_domain_feed_org_created
  after insert on public.organizations
  for each row execute function private.mobile_domain_feed_org_created();
revoke all on function private.mobile_domain_feed_org_created()
  from public, anon, authenticated;

-- Bootstrap scopes and existing live heads.
insert into private.mobile_domain_feed_scopes (organization_id, domain)
  select o.id, d
    from public.organizations o
   cross join unnest(array['lead', 'quotation', 'customer', 'project', 'invoice', 'payment']) d
on conflict (organization_id, domain) do nothing;

insert into private.mobile_domain_feed_heads (organization_id, domain, record_id, revision, action)
  select organization_id, 'project', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.projects
union all
  select organization_id, 'invoice', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.invoices
union all
  select organization_id, 'payment', id, row_number() over (partition by organization_id order by id), 'upsert'
    from public.payments;

update private.mobile_domain_feed_scopes s
   set revision = coalesce((
     select max(h.revision)
       from private.mobile_domain_feed_heads h
      where h.organization_id = s.organization_id and h.domain = s.domain
   ), 0)
 where s.domain in ('project', 'invoice', 'payment');

create or replace function public.mobile_domain_feed_since(
  p_org uuid,
  p_domain text,
  p_after_revision bigint default 0,
  p_generation uuid default null,
  p_limit integer default 200
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_allowed boolean := false;
  v_scope private.mobile_domain_feed_scopes;
  v_after bigint := greatest(coalesce(p_after_revision, 0), 0);
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_changes jsonb;
  v_count integer;
begin
  if p_domain not in ('lead', 'quotation', 'customer', 'project', 'invoice', 'payment') then
    raise exception 'Unsupported change feed domain' using errcode = '22023';
  end if;
  if auth.uid() is null or p_org is null
     or not coalesce(private.is_active_user(), false)
  then
    raise exception 'Change feed access denied' using errcode = '42501';
  end if;
  v_allowed := case p_domain
    when 'lead' then coalesce(private.has_permission(p_org, 'lead.view'), false)
    when 'quotation' then coalesce(private.has_permission(p_org, 'quotation.view'), false)
    when 'customer' then coalesce(private.has_permission(p_org, 'customer.view'), false)
    when 'project' then coalesce(private.commercial_access(p_org, 'project.view', 'projects'), false)
    when 'invoice' then coalesce(private.finance_access(p_org, 'invoice.view'), false)
    when 'payment' then coalesce(private.finance_access(p_org, 'payment.view'), false)
  end;
  if not v_allowed then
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
  private.mobile_domain_feed_project_root(),
  private.mobile_domain_feed_invoice_root(),
  private.mobile_domain_feed_invoice_child(),
  private.mobile_domain_feed_payment_root(),
  private.mobile_domain_feed_payment_child(),
  private.mobile_domain_feed_payment_allocation()
from public, anon, authenticated;

commit;
