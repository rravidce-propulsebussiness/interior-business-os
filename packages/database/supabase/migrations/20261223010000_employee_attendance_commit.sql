-- Serialize the website and phone writers for one company, employee and day.
-- Keep the original RPCs responsible for authorization and business rules.
create function public.company_employee_attendance_commit(
  p_org uuid, p_employee uuid, p_date date, p_status text, p_notes text,
  p_replace boolean
) returns boolean
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  prior jsonb;
begin
  if p_org is null or p_employee is null or p_date is null or
     p_status is null or p_notes is null or p_replace is null then
    raise exception 'Missing attendance fields' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_org::text || ':' || p_employee::text || ':' || (p_date - date '2000-01-01')::text, 0
  ));
  if not p_replace then
    select entry into prior
    from pg_catalog.jsonb_array_elements(
      public.company_employee_attendance_list(p_org, pg_catalog.date_trunc('month', p_date::timestamp)::date)::jsonb
    ) as entries(entry)
    where entry->>'employeeId' = p_employee::text and (entry->>'date')::date = p_date;
    if found then
      return coalesce(prior->>'status' = p_status and coalesce(prior->>'notes','') = p_notes, false);
    end if;
  end if;
  perform public.company_employee_attendance_save(p_org, p_employee, p_date, p_status, p_notes);
  return true;
end;
$$;
revoke all on function public.company_employee_attendance_commit(uuid,uuid,date,text,text,boolean) from public, anon;
grant execute on function public.company_employee_attendance_commit(uuid,uuid,date,text,text,boolean) to authenticated;
