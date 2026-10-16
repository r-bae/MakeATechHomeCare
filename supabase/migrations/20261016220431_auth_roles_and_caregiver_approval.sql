begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated, service_role;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (length(full_name) <= 120),
  city text not null default '' check (length(city) <= 120),
  created_at timestamptz not null default now()
);
create table private.account_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'client' check (role in ('client','caregiver','admin'))
);
create table public.caregiver_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  email text not null unique check (email = lower(trim(email)) and length(email) <= 254),
  full_name text not null check (length(full_name) between 2 and 120),
  city text not null check (length(city) between 2 and 120),
  license_type text not null check (license_type in ('RN','LVN')),
  license_number text not null check (length(license_number) between 2 and 80),
  license_expires date not null,
  experience_years integer not null check (experience_years between 0 and 80),
  hourly_rate numeric(8,2) not null check (hourly_rate > 0 and hourly_rate <= 1000),
  travel_radius integer not null check (travel_radius between 1 and 100),
  bio text not null check (length(bio) between 20 and 4000),
  status text not null default 'pending' check (status in ('pending','needs_changes','approved','rejected','suspended')),
  review_note text not null default '' check (length(review_note) <= 2000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index caregiver_applications_status_idx on public.caregiver_applications(status,created_at);
create index caregiver_applications_reviewed_by_idx on public.caregiver_applications(reviewed_by);
create table public.caregiver_workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  city text not null default '' check (length(city) <= 120),
  hourly_rate numeric(8,2) not null check (hourly_rate > 0 and hourly_rate <= 1000),
  availability jsonb not null default '[]' check (jsonb_typeof(availability)='array' and pg_column_size(availability) <= 16384),
  created_at timestamptz not null default now()
);
create table public.application_reviews (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.caregiver_applications(id) on delete cascade,
  reviewer_id uuid references auth.users(id) on delete set null,
  previous_status text not null,
  decision text not null,
  note text not null,
  created_at timestamptz not null default now()
);
create index application_reviews_application_idx on public.application_reviews(application_id);
create index application_reviews_reviewer_idx on public.application_reviews(reviewer_id);

alter table public.profiles enable row level security;
alter table private.account_roles enable row level security;
alter table public.caregiver_applications enable row level security;
alter table public.caregiver_workspaces enable row level security;
alter table public.application_reviews enable row level security;

-- This non-exposed helper is the sole role source. It deliberately ignores JWT
-- role metadata and rechecks caregiver approval for every statement.
create function private.current_app_role() returns text
language sql stable security definer set search_path = '' as $$
  select case when r.role='caregiver' and not exists (
    select 1 from public.caregiver_applications a where a.user_id=r.user_id and a.status='approved'
  ) then 'client' else r.role end
  from private.account_roles r where auth.uid() is not null and r.user_id=auth.uid();
$$;
revoke all on function private.current_app_role() from public,anon;
grant execute on function private.current_app_role() to authenticated;

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare app public.caregiver_applications;
begin
  insert into public.profiles(id,full_name) values(new.id,left(coalesce(new.raw_user_meta_data->>'full_name',''),120));
  insert into private.account_roles(user_id,role) values(new.id,'client');
  select * into app from public.caregiver_applications where email=lower(new.email) and status='approved' for update;
  if found then
    update public.caregiver_applications set user_id=new.id where id=app.id;
    update private.account_roles set role='caregiver' where user_id=new.id;
    update public.profiles set full_name=app.full_name,city=app.city where id=new.id;
    insert into public.caregiver_workspaces(user_id,city,hourly_rate) values(new.id,app.city,app.hourly_rate);
  end if;
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public,anon,authenticated;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

create policy profiles_read on public.profiles for select to authenticated
using (id=(select auth.uid()) or (select private.current_app_role())='admin');
create policy profiles_edit on public.profiles for update to authenticated
using (id=(select auth.uid())) with check (id=(select auth.uid()));
create policy applications_read on public.caregiver_applications for select to authenticated
using (user_id=(select auth.uid()) or (select private.current_app_role())='admin');
create policy workspace_read on public.caregiver_workspaces for select to authenticated
using ((user_id=(select auth.uid()) and (select private.current_app_role())='caregiver') or (select private.current_app_role())='admin');
create policy workspace_edit on public.caregiver_workspaces for update to authenticated
using (user_id=(select auth.uid()) and (select private.current_app_role())='caregiver')
with check (user_id=(select auth.uid()) and (select private.current_app_role())='caregiver');
create policy reviews_read on public.application_reviews for select to authenticated
using ((select private.current_app_role())='admin');

revoke all on public.profiles,public.caregiver_applications,public.caregiver_workspaces,public.application_reviews from anon,authenticated;
grant select on public.profiles,public.caregiver_applications,public.caregiver_workspaces,public.application_reviews to authenticated;
grant update(full_name,city) on public.profiles to authenticated;
grant update(city,hourly_rate,availability) on public.caregiver_workspaces to authenticated;
grant all on public.profiles,public.caregiver_applications,public.caregiver_workspaces,public.application_reviews to service_role;
grant all on private.account_roles to service_role;
grant usage,select on sequence public.application_reviews_id_seq to service_role;

create function public.get_my_access() returns table(user_id uuid,full_name text,city text,role text,approval text)
language sql stable security invoker set search_path = '' as $$
  select p.id,p.full_name,p.city,private.current_app_role(),a.status
  from public.profiles p left join public.caregiver_applications a on a.user_id=p.id
  where p.id=auth.uid();
$$;
revoke all on function public.get_my_access() from public,anon;
grant execute on function public.get_my_access() to authenticated;

-- Only this function changes approval and roles. Row locking serializes decisions.
create function private.review_application(application uuid,decision text,note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare app public.caregiver_applications; existing_user uuid;
begin
  if auth.uid() is null or private.current_app_role() is distinct from 'admin' then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if decision not in ('approved','rejected','needs_changes','suspended') or decision is null
    or note is null or length(trim(note)) < 3 or length(note)>2000 then
    raise exception 'Valid decision and review note required' using errcode='22023';
  end if;
  select * into app from public.caregiver_applications where id=application for update;
  if not found then raise exception 'Application not found' using errcode='P0002'; end if;
  if decision='approved' and app.license_expires<current_date then raise exception 'License is expired' using errcode='22023'; end if;
  select id into existing_user from auth.users where lower(email)=app.email;
  if existing_user is not null and exists(select 1 from private.account_roles where user_id=existing_user and role='admin') then
    raise exception 'An administrator account cannot become a caregiver' using errcode='22023';
  end if;
  insert into public.application_reviews(application_id,reviewer_id,previous_status,decision,note)
    values(app.id,auth.uid(),app.status,decision,trim(note));
  update public.caregiver_applications set status=decision,review_note=trim(note),reviewed_by=auth.uid(),reviewed_at=now(),user_id=existing_user where id=app.id;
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
revoke all on function private.review_application(uuid,text,text) from public,anon;
grant execute on function private.review_application(uuid,text,text) to authenticated;
create function public.review_application(application uuid,decision text,note text) returns uuid
language sql security invoker set search_path = '' as $$ select private.review_application(application,decision,note); $$;
revoke all on function public.review_application(uuid,text,text) from public,anon;
grant execute on function public.review_application(uuid,text,text) to authenticated;

comment on table private.account_roles is 'Server-managed roles. Never trust user_metadata for authorization.';
comment on table public.caregiver_applications is 'Professional applications only. No clinical records or identity-document uploads.';
notify pgrst,'reload schema';
commit;
