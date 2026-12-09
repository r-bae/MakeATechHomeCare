create or replace function private.review_application(application uuid,decision text,note text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  app public.caregiver_applications;
  existing_user uuid;
  clean_note text;
begin
  if auth.uid() is null or private.current_app_role() is distinct from 'admin' then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if decision not in ('approved','rejected','needs_changes','suspended') or decision is null then
    raise exception 'Valid decision required' using errcode='22023';
  end if;

  -- Match the whitespace the browser trims, regardless of the database locale.
  clean_note := btrim(note, U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  if clean_note is null or length(clean_note)<3 or length(note)>2000 then
    raise exception 'Enter a review note between 3 and 2,000 characters.' using errcode='22023';
  end if;

  select * into app from public.caregiver_applications where id=application for update;
  if not found then raise exception 'Application not found' using errcode='P0002'; end if;
  if decision='approved' and app.license_expires<current_date then raise exception 'License is expired' using errcode='22023'; end if;
  select id into existing_user from auth.users where lower(email)=app.email;
  if existing_user is not null and exists(select 1 from private.account_roles where user_id=existing_user and role='admin') then
    raise exception 'An administrator account cannot become a caregiver' using errcode='22023';
  end if;
  insert into public.application_reviews(application_id,reviewer_id,previous_status,decision,note)
    values(app.id,auth.uid(),app.status,decision,clean_note);
  update public.caregiver_applications set status=decision,review_note=clean_note,reviewed_by=auth.uid(),reviewed_at=now(),user_id=existing_user where id=app.id;
  if existing_user is not null then
    update private.account_roles set role=case when decision='approved' then 'caregiver' else 'client' end where user_id=existing_user;
    if decision='approved' then
      insert into public.caregiver_workspaces(user_id,city,hourly_rate) values(existing_user,app.city,app.hourly_rate)
      on conflict(user_id) do nothing;
    end if;
  end if;
  return app.id;
end;
$$;
