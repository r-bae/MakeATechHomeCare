-- Care Rounds (UC-30 to UC-39). Every write goes through a security-definer
-- function that checks team membership and the allowed status transitions
-- (Figures 3.7.1 and 3.7.2); tables are read-only to the API and protected by
-- team-scoped row-level security (NFR-01). Times are stored in UTC and
-- interpreted in America/Los_Angeles (NFR-17).
begin;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.care_teams (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 80),
  work_mode text not null default 'led' check (work_mode in ('solo','shared','led')),
  default_check_in_min integer not null default 120 check (default_check_in_min between 15 and 720),
  start_label text not null default '' check (length(start_label) <= 200),
  start_lat double precision check (start_lat between -90 and 90),
  start_lng double precision check (start_lng between -180 and 180),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index care_teams_created_by_idx on public.care_teams(created_by);

create table public.team_members (
  team_id uuid not null references public.care_teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_role text not null default 'caregiver' check (team_role in ('caregiver','lead')),
  display_name text not null default '' check (length(display_name) <= 120),
  on_shift boolean not null default false,
  shift_started_at timestamptz,
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index team_members_user_idx on public.team_members(user_id);

create table public.team_invites (
  team_id uuid not null references public.care_teams(id) on delete cascade,
  email text not null check (email = lower(trim(email)) and length(email) <= 254),
  team_role text not null default 'caregiver' check (team_role in ('caregiver','lead')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (team_id, email)
);
create index team_invites_email_idx on public.team_invites(email);
create index team_invites_invited_by_idx on public.team_invites(invited_by);

-- Latest point only, and only while on shift (NFR-02).
create table public.caregiver_locations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  updated_at timestamptz not null default now()
);

create table public.patients (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.care_teams(id) on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  address text not null default '' check (length(address) <= 300),
  phone text not null default '' check (length(phone) <= 40),
  emergency_contact text not null default '' check (length(emergency_contact) <= 200),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  location_approx boolean not null default true,
  check_in_interval_min integer not null default 120 check (check_in_interval_min between 15 and 720),
  general_notes text not null default '' check (length(general_notes) <= 2000),
  last_seen_at timestamptz,
  checkin_reminded_for timestamptz,
  checkin_repeated boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index patients_team_idx on public.patients(team_id);

create table public.patient_followers (
  patient_id uuid not null references public.patients(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (patient_id, user_id)
);
create index patient_followers_user_idx on public.patient_followers(user_id);

create table public.care_tasks (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.care_teams(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  type text not null check (type in ('medication','meal','personal_care','check_in','other')),
  title text not null check (length(trim(title)) between 1 and 120),
  priority text not null check (priority in ('high','normal','low')),
  window_start time not null,
  window_minutes integer not null check (window_minutes between 15 and 240),
  repeat_days smallint[] not null check (cardinality(repeat_days) between 1 and 7 and repeat_days <@ array[0,1,2,3,4,5,6]::smallint[]),
  note text not null default '' check (length(note) <= 1000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index care_tasks_patient_idx on public.care_tasks(patient_id);
create index care_tasks_team_idx on public.care_tasks(team_id);

create table public.task_occurrences (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.care_tasks(id) on delete cascade,
  team_id uuid not null references public.care_teams(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  due_start timestamptz not null,
  due_end timestamptz not null check (due_end > due_start),
  status text not null default 'scheduled' check (status in ('scheduled','due','claimed','overdue','done','skipped','missed')),
  assigned_to uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references auth.users(id) on delete set null,
  skip_reason text check (length(skip_reason) <= 300),
  visit_note text check (length(visit_note) <= 2000),
  reminded_due boolean not null default false,
  overdue_notified_at timestamptz,
  overdue_repeated boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (task_id, due_start)
);
create index task_occurrences_team_due_idx on public.task_occurrences(team_id, due_start);
create index task_occurrences_patient_idx on public.task_occurrences(patient_id);
create index task_occurrences_assigned_idx on public.task_occurrences(assigned_to);
create index task_occurrences_completed_by_idx on public.task_occurrences(completed_by);

create table public.care_notes (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.care_teams(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  task_id uuid references public.care_tasks(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null default '',
  body text not null check (length(trim(body)) between 1 and 2000),
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index care_notes_patient_idx on public.care_notes(patient_id);
create index care_notes_task_idx on public.care_notes(task_id);
create index care_notes_team_idx on public.care_notes(team_id);
create index care_notes_author_idx on public.care_notes(author_id);

-- Editing a note keeps the earlier version (UC-31).
create table public.care_note_versions (
  id bigint generated always as identity primary key,
  note_id uuid not null references public.care_notes(id) on delete cascade,
  team_id uuid not null references public.care_teams(id) on delete cascade,
  body text not null,
  pinned boolean not null,
  edited_by uuid references auth.users(id) on delete set null,
  replaced_at timestamptz not null default now()
);
create index care_note_versions_note_idx on public.care_note_versions(note_id);
create index care_note_versions_team_idx on public.care_note_versions(team_id);
create index care_note_versions_editor_idx on public.care_note_versions(edited_by);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.care_teams(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_name text not null default '',
  recipient_id uuid references auth.users(id) on delete cascade,
  patient_id uuid references public.patients(id) on delete set null,
  kind text not null default 'text' check (kind in ('text','on_my_way')),
  body text not null check (length(trim(body)) between 1 and 2000),
  drive_minutes integer check (drive_minutes between 0 and 600),
  client_op_id uuid not null,
  sent_at timestamptz not null default now(),
  unique (sender_id, client_op_id)
);
create index messages_team_sent_idx on public.messages(team_id, sent_at);
create index messages_recipient_idx on public.messages(recipient_id);
create index messages_patient_idx on public.messages(patient_id);

create table public.emergency_alerts (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.care_teams(id) on delete cascade,
  patient_id uuid not null references public.patients(id) on delete cascade,
  raised_by uuid references auth.users(id) on delete set null,
  raised_by_name text not null default '',
  kind text not null check (kind in ('fall','breathing','pain','other')),
  details text not null default '' check (length(details) <= 500),
  status text not null default 'raised' check (status in ('raised','assigned','acknowledged','on_scene','escalated','resolved','cancelled')),
  suggested_responder uuid references auth.users(id) on delete set null,
  responder_id uuid references auth.users(id) on delete set null,
  responder_name text not null default '',
  tried_responders uuid[] not null default '{}',
  lead_deadline timestamptz,
  ack_deadline timestamptz,
  eta_minutes integer,
  eta_approx boolean not null default true,
  outcome text check (outcome in ('no_injury','minor_injury','sent_to_er','false_alarm','other')),
  outcome_note text check (length(outcome_note) <= 1000),
  cancel_reason text check (length(cancel_reason) <= 300),
  client_op_id uuid not null,
  raised_at timestamptz not null default now(),
  assigned_at timestamptz,
  acknowledged_at timestamptz,
  on_scene_at timestamptz,
  closed_at timestamptz,
  unique (raised_by, client_op_id)
);
create index emergency_alerts_team_idx on public.emergency_alerts(team_id, raised_at);
create index emergency_alerts_patient_idx on public.emergency_alerts(patient_id);
create index emergency_alerts_suggested_idx on public.emergency_alerts(suggested_responder);
create index emergency_alerts_responder_idx on public.emergency_alerts(responder_id);

-- Every reminder and alert notification is logged per recipient (UC-36).
create table public.reminders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  team_id uuid not null references public.care_teams(id) on delete cascade,
  kind text not null check (kind in ('due_soon','overdue','overdue_repeat','checkin_overdue','checkin_repeat','alert','alert_assigned','alert_escalated','alert_update')),
  patient_id uuid references public.patients(id) on delete cascade,
  occurrence_id uuid references public.task_occurrences(id) on delete cascade,
  alert_id uuid references public.emergency_alerts(id) on delete cascade,
  -- Patient first name and task title only; never notes or addresses.
  title text not null check (length(title) <= 200),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index reminders_user_idx on public.reminders(user_id, created_at);
create index reminders_team_idx on public.reminders(team_id);
create index reminders_patient_idx on public.reminders(patient_id);
create index reminders_occurrence_idx on public.reminders(occurrence_id);
create index reminders_alert_idx on public.reminders(alert_id);

-- Offline operations are applied exactly once (UC-35, NFR-04).
create table private.processed_ops (
  user_id uuid not null references auth.users(id) on delete cascade,
  client_op_id uuid not null,
  result jsonb not null,
  processed_at timestamptz not null default now(),
  primary key (user_id, client_op_id)
);

-- Append-only (NFR-12).
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  team_id uuid references public.care_teams(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id text,
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index audit_log_team_idx on public.audit_log(team_id, at);
create index audit_log_actor_idx on public.audit_log(actor_id);

create function private.reject_audit_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The audit log is append-only' using errcode = '42501';
end;
$$;
create trigger audit_log_append_only before update or delete on public.audit_log
for each row execute function private.reject_audit_change();

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
create function private.rounds_access_allowed(person uuid, invitee_email text default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select (person is not null or invitee_email is not null) and not exists (
    select 1 from public.caregiver_applications a
    where (a.user_id = person or a.email = coalesce(invitee_email,
      (select lower(u.email) from auth.users u where u.id = person)))
    and a.status <> 'approved' and (
      a.status in ('suspended','rejected','needs_changes')
      or exists (select 1 from public.caregiver_workspaces w where w.user_id = person)
    )
  );
$$;

create function private.my_team_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.team_id from public.team_members m
  where m.user_id = auth.uid() and private.rounds_access_allowed(auth.uid());
$$;

create function private.is_member(team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.my_team_ids() as allowed(id) where allowed.id = team);
$$;

-- An administrator, the team's lead, or the one caregiver of a Solo team.
create function private.can_manage(team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.current_app_role() = 'admin'
    or exists (
      select 1 from public.team_members m join public.care_teams t on t.id = m.team_id
      where m.team_id = team and m.user_id = auth.uid() and private.rounds_access_allowed(auth.uid())
        and (m.team_role = 'lead' or t.work_mode = 'solo')
    );
$$;

create function private.follows(patient uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.patient_followers f where f.patient_id = patient and f.user_id = auth.uid());
$$;

create function private.shares_team(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members a join public.team_members b on a.team_id = b.team_id
    where a.user_id = auth.uid() and b.user_id = other
      and private.rounds_access_allowed(auth.uid()) and private.rounds_access_allowed(other)
  );
$$;

create function private.require_member(team uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.is_member(team) then
    raise exception 'You are not a member of this care team' using errcode = '42501';
  end if;
end;
$$;

create function private.require_manager(team uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_manage(team) then
    raise exception 'Only an administrator or this team''s lead can do this' using errcode = '42501';
  end if;
end;
$$;

create function private.audit(team uuid, action text, target_type text, target_id text, detail jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log(actor_id, team_id, action, target_type, target_id, detail)
  values (auth.uid(), team, action, target_type, target_id, coalesce(detail, '{}'));
$$;

create function private.display_name(person uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(p.full_name, ''), split_part(u.email, '@', 1), 'Team member')
  from auth.users u left join public.profiles p on p.id = u.id where u.id = person;
$$;

create function private.first_name(full_name text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(split_part(trim(full_name), ' ', 1), ''), 'Patient');
$$;

create function private.op_result(op uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select o.result from private.processed_ops o where o.user_id = auth.uid() and o.client_op_id = op;
$$;

create function private.op_save(op uuid, result jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.processed_ops(user_id, client_op_id, result) values (auth.uid(), op, result)
  on conflict (user_id, client_op_id) do nothing;
  return result;
end;
$$;

-- Straight-line minutes at an average 25 mph (UC-34 fallback).
create function private.drive_minutes(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns integer language sql immutable set search_path = '' as $$
  select case when lat1 is null or lng1 is null or lat2 is null or lng2 is null then null else
    ceil(
      (2 * 3958.8 * asin(sqrt(
        power(sin(radians(lat2 - lat1) / 2), 2) +
        cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
      ))) / 25.0 * 60
    )::integer end;
$$;

-- Allowed task-occurrence transitions (Figure 3.7.1); mirrored in rounds/rules.js.
create function private.occurrence_transition_allowed(from_status text, to_status text) returns boolean
language sql immutable set search_path = '' as $$
  select (from_status, to_status) in (
    ('scheduled','due'), ('scheduled','claimed'),
    ('due','claimed'), ('due','done'), ('due','overdue'),
    ('claimed','due'), ('claimed','scheduled'), ('claimed','done'), ('claimed','skipped'), ('claimed','overdue'),
    ('overdue','claimed'), ('overdue','done'), ('overdue','skipped'), ('overdue','missed')
  );
$$;

create function private.set_occurrence_status(occ uuid, to_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare current_status text;
begin
  select status into current_status from public.task_occurrences where id = occ;
  if not private.occurrence_transition_allowed(current_status, to_status) then
    raise exception 'Cannot change a % task to %', current_status, to_status using errcode = '22023';
  end if;
  update public.task_occurrences set status = to_status, updated_at = now() where id = occ;
end;
$$;

-- Allowed alert transitions (Figure 3.7.2); mirrored in rounds/rules.js.
create function private.alert_transition_allowed(from_status text, to_status text) returns boolean
language sql immutable set search_path = '' as $$
  select (from_status, to_status) in (
    ('raised','assigned'), ('raised','cancelled'), ('raised','escalated'),
    ('assigned','assigned'), ('assigned','acknowledged'), ('assigned','escalated'), ('assigned','cancelled'),
    ('escalated','acknowledged'), ('escalated','resolved'),
    ('acknowledged','on_scene'), ('on_scene','resolved')
  );
$$;

create function private.notify(person uuid, team uuid, kind text, title text, patient uuid default null, occ uuid default null, alert uuid default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.reminders(user_id, team_id, kind, title, patient_id, occurrence_id, alert_id)
  values (person, team, kind, left(title, 200), patient, occ, alert);
$$;

create function private.team_leads(team uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.team_members m
  where m.team_id = team and m.team_role = 'lead' and private.rounds_access_allowed(m.user_id);
$$;

create function private.on_shift_members(team uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id from public.team_members m
  where m.team_id = team and m.on_shift and private.rounds_access_allowed(m.user_id);
$$;

-- ---------------------------------------------------------------------------
-- Row-level security: tables are read-only to clients.
-- ---------------------------------------------------------------------------
alter table public.care_teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invites enable row level security;
alter table public.caregiver_locations enable row level security;
alter table public.patients enable row level security;
alter table public.patient_followers enable row level security;
alter table public.care_tasks enable row level security;
alter table public.task_occurrences enable row level security;
alter table public.care_notes enable row level security;
alter table public.care_note_versions enable row level security;
alter table public.messages enable row level security;
alter table public.emergency_alerts enable row level security;
alter table public.reminders enable row level security;
alter table public.audit_log enable row level security;
alter table private.processed_ops enable row level security;

create policy teams_read on public.care_teams for select to authenticated
using (id in (select private.my_team_ids()) or (select private.current_app_role()) = 'admin');
create policy members_read on public.team_members for select to authenticated
using (team_id in (select private.my_team_ids()) or (select private.current_app_role()) = 'admin');
create policy invites_read on public.team_invites for select to authenticated
using ((select private.can_manage(team_id)));
create policy locations_read on public.caregiver_locations for select to authenticated
using (user_id = (select auth.uid()) or (select private.shares_team(user_id)));
create policy patients_read on public.patients for select to authenticated
using (team_id in (select private.my_team_ids()));
create policy followers_read on public.patient_followers for select to authenticated
using (user_id = (select auth.uid()) or patient_id in (select p.id from public.patients p where p.team_id in (select private.my_team_ids())));
create policy tasks_read on public.care_tasks for select to authenticated
using (team_id in (select private.my_team_ids()));
create policy occurrences_read on public.task_occurrences for select to authenticated
using (team_id in (select private.my_team_ids()));
create policy notes_read on public.care_notes for select to authenticated
using (team_id in (select private.my_team_ids()));
create policy note_versions_read on public.care_note_versions for select to authenticated
using (team_id in (select private.my_team_ids()));
create policy messages_read on public.messages for select to authenticated
using (team_id in (select private.my_team_ids())
  and (recipient_id is null or recipient_id = (select auth.uid()) or sender_id = (select auth.uid())));
create policy alerts_read on public.emergency_alerts for select to authenticated
using (team_id in (select private.my_team_ids()) or (select private.follows(patient_id))
  or (raised_by = (select auth.uid()) and (select private.rounds_access_allowed(auth.uid()))));
create policy reminders_read on public.reminders for select to authenticated
using (user_id = (select auth.uid()) and ((select private.rounds_access_allowed(auth.uid()))
  or (alert_id is not null and (select private.follows(patient_id)))));
create policy audit_read on public.audit_log for select to authenticated
using ((select private.current_app_role()) = 'admin' or (team_id is not null and (select private.can_manage(team_id))));

revoke all on public.care_teams, public.team_members, public.team_invites, public.caregiver_locations,
  public.patients, public.patient_followers, public.care_tasks, public.task_occurrences, public.care_notes,
  public.care_note_versions, public.messages, public.emergency_alerts, public.reminders, public.audit_log
  from anon, authenticated;
grant select on public.care_teams, public.team_members, public.team_invites, public.caregiver_locations,
  public.patients, public.patient_followers, public.care_tasks, public.task_occurrences, public.care_notes,
  public.care_note_versions, public.messages, public.emergency_alerts, public.reminders, public.audit_log
  to authenticated;
grant all on public.care_teams, public.team_members, public.team_invites, public.caregiver_locations,
  public.patients, public.patient_followers, public.care_tasks, public.task_occurrences, public.care_notes,
  public.care_note_versions, public.messages, public.emergency_alerts, public.reminders
  to service_role;
grant select, insert on public.audit_log to service_role;
revoke all on private.processed_ops from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Accounts: pending team invitations attach when the invited account is created.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare app public.caregiver_applications;
begin
  insert into public.profiles(id,full_name) values(new.id,left(coalesce(new.raw_user_meta_data->>'full_name',''),120));
  insert into private.account_roles(user_id,role) values(new.id,'client');
  select * into app from public.caregiver_applications where email=lower(new.email) for update;
  if found then
    update public.caregiver_applications set user_id=new.id where id=app.id;
    if app.status='approved' then
      update private.account_roles set role='caregiver' where user_id=new.id;
      update public.profiles set full_name=app.full_name,city=app.city where id=new.id;
      insert into public.caregiver_workspaces(user_id,city,hourly_rate) values(new.id,app.city,app.hourly_rate);
    end if;
  end if;
  insert into public.team_members(team_id, user_id, team_role, display_name)
    select i.team_id, new.id, i.team_role,
      left(coalesce(case when app.status='approved' then nullif(app.full_name, '') end,
        nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)), 120)
    from public.team_invites i where i.email = lower(new.email)
      and private.rounds_access_allowed(new.id, lower(new.email))
  on conflict do nothing;
  delete from public.team_invites where email = lower(new.email);
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads that need joins the client cannot do under RLS
-- ---------------------------------------------------------------------------
create function public.get_my_teams() returns table(team_id uuid, name text, work_mode text, team_role text, on_shift boolean, can_manage boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.work_mode, m.team_role, m.on_shift, private.can_manage(t.id)
  from public.team_members m join public.care_teams t on t.id = m.team_id
  where m.user_id = auth.uid() and private.rounds_access_allowed(auth.uid()) order by t.name;
$$;

create function public.get_followed_patients() returns table(patient_id uuid, display_name text, team_id uuid, team_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, t.id, t.name
  from public.patient_followers f join public.patients p on p.id = f.patient_id join public.care_teams t on t.id = p.team_id
  where f.user_id = auth.uid() order by p.display_name;
$$;

-- ---------------------------------------------------------------------------
-- UC-30 Set up a care team and work mode
-- ---------------------------------------------------------------------------
create function private.add_or_invite(team uuid, invitee_email text, role text) returns text
language plpgsql security definer set search_path = '' as $$
declare person uuid; normalized text := lower(trim(invitee_email)); mode text; member_count integer;
begin
  if normalized !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(normalized) > 254 then
    raise exception 'Enter a valid email address' using errcode = '22023';
  end if;
  if role not in ('caregiver','lead') then raise exception 'Choose caregiver or lead' using errcode = '22023'; end if;
  select work_mode into mode from public.care_teams where id = team;
  select count(*) into member_count from public.team_members where team_id = team;
  member_count := member_count + (select count(*) from public.team_invites where team_id = team);
  if mode = 'solo' and member_count >= 1 then
    raise exception 'Solo teams have one caregiver; choose Shared or Led.' using errcode = '22023';
  end if;
  select id into person from auth.users where lower(email) = normalized;
  if not private.rounds_access_allowed(person, normalized) then
    raise exception 'That address cannot join this team' using errcode = '22023';
  end if;
  if person is not null and exists (select 1 from private.account_roles r where r.user_id = person and r.role = 'admin') then
    raise exception 'An administrator account cannot join a care team' using errcode = '22023';
  end if;
  if person is not null then
    if exists (select 1 from public.team_members where team_id = team and user_id = person) then
      update public.team_members set team_role = role where team_id = team and user_id = person;
      perform private.audit(team, 'member.role', 'team_member', person::text, jsonb_build_object('role', role));
      return 'already';
    end if;
    insert into public.team_members(team_id, user_id, team_role, display_name)
    values (team, person, role, left(private.display_name(person), 120));
    perform private.audit(team, 'member.add', 'team_member', person::text, jsonb_build_object('role', role));
    return 'added';
  end if;
  insert into public.team_invites(team_id, email, team_role, invited_by) values (team, normalized, role, auth.uid())
  on conflict (team_id, email) do update set team_role = excluded.team_role, invited_by = excluded.invited_by, created_at = now();
  perform private.audit(team, 'member.invite', 'team_invite', normalized, jsonb_build_object('role', role));
  return 'invited';
end;
$$;

create function public.create_team(name text, work_mode text, check_in_min integer, lead_email text,
  start_label text default '', start_lat double precision default null, start_lng double precision default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare team uuid; status text;
begin
  if auth.uid() is null or private.current_app_role() is distinct from 'admin' then
    raise exception 'Only an administrator can create a care team' using errcode = '42501';
  end if;
  if work_mode not in ('solo','shared','led') then raise exception 'Choose Solo, Shared or Led' using errcode = '22023'; end if;
  insert into public.care_teams(name, work_mode, default_check_in_min, start_label, start_lat, start_lng, created_by)
  values (trim(name), work_mode, coalesce(check_in_min, 120), coalesce(trim(start_label), ''), start_lat, start_lng, auth.uid())
  returning id into team;
  perform private.audit(team, 'team.create', 'care_team', team::text, jsonb_build_object('work_mode', work_mode));
  status := private.add_or_invite(team, lead_email, case when work_mode = 'solo' then 'caregiver' else 'lead' end);
  return jsonb_build_object('team_id', team, 'lead', status);
end;
$$;

create function public.update_team(team uuid, name text, work_mode text, check_in_min integer,
  start_label text default '', start_lat double precision default null, start_lng double precision default null)
returns void language plpgsql security definer set search_path = '' as $$
declare previous public.care_teams; members integer; only_member uuid;
begin
  perform private.require_manager(team);
  select * into previous from public.care_teams where id = team for update;
  if work_mode not in ('solo','shared','led') then raise exception 'Choose Solo, Shared or Led' using errcode = '22023'; end if;
  select count(*) into members from public.team_members where team_id = team;
  if work_mode = 'solo' and members + (select count(*) from public.team_invites where team_id = team) > 1 then
    raise exception 'Solo teams have one caregiver; choose Shared or Led.' using errcode = '22023';
  end if;
  update public.care_teams set name = trim(update_team.name), work_mode = update_team.work_mode,
    default_check_in_min = coalesce(check_in_min, 120), start_label = coalesce(trim(update_team.start_label), ''),
    start_lat = update_team.start_lat, start_lng = update_team.start_lng, updated_at = now()
  where id = team;
  -- In Solo, all open tasks move to the one caregiver (UC-30 2b).
  if work_mode = 'solo' and previous.work_mode <> 'solo' then
    select user_id into only_member from public.team_members where team_id = team limit 1;
    if only_member is not null then
      update public.task_occurrences set assigned_to = only_member,
        status = case when status in ('scheduled','due') then 'claimed' else status end, updated_at = now()
      where team_id = team and status in ('scheduled','due','claimed','overdue');
    end if;
  end if;
  perform private.audit(team, 'team.update', 'care_team', team::text, jsonb_build_object(
    'from', jsonb_build_object('name', previous.name, 'work_mode', previous.work_mode, 'check_in_min', previous.default_check_in_min),
    'to', jsonb_build_object('name', name, 'work_mode', work_mode, 'check_in_min', check_in_min)));
end;
$$;

create function public.invite_team_member(team uuid, email text, team_role text default 'caregiver')
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_manager(team);
  return private.add_or_invite(team, email, team_role);
end;
$$;

create function public.remove_team_member(team uuid, member uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_manager(team);
  delete from public.team_members where team_id = team and user_id = member;
  if not found then raise exception 'Member not found' using errcode = 'P0002'; end if;
  update public.task_occurrences set assigned_to = null,
    status = case when status = 'claimed' then (case when now() >= due_start then 'due' else 'scheduled' end) else status end,
    updated_at = now()
  where team_id = team and assigned_to = member and status in ('scheduled','due','claimed','overdue');
  if not exists (select 1 from public.team_members where user_id = member and on_shift) then
    delete from public.caregiver_locations where user_id = member;
  end if;
  perform private.audit(team, 'member.remove', 'team_member', member::text);
end;
$$;

create function public.cancel_team_invite(team uuid, email text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_manager(team);
  delete from public.team_invites where team_id = team and team_invites.email = lower(trim(cancel_team_invite.email));
  perform private.audit(team, 'member.invite_cancel', 'team_invite', lower(trim(email)));
end;
$$;

-- Used by the invitation Edge Function before it emails a new caregiver.
create function public.can_send_team_invite(team uuid, email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.can_manage(team) and private.rounds_access_allowed(null, lower(trim(email))) and exists (
    select 1 from public.team_invites i where i.team_id = team and i.email = lower(trim(can_send_team_invite.email)));
$$;

-- ---------------------------------------------------------------------------
-- Shifts and location (UC-34, NFR-02)
-- ---------------------------------------------------------------------------
create function public.set_shift(team uuid, on_shift boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_member(team);
  update public.team_members set on_shift = set_shift.on_shift,
    shift_started_at = case when set_shift.on_shift then now() else null end
  where team_id = team and user_id = auth.uid();
  if not set_shift.on_shift and not exists (select 1 from public.team_members where user_id = auth.uid() and team_members.on_shift) then
    delete from public.caregiver_locations where user_id = auth.uid();
  end if;
  perform private.audit(team, case when set_shift.on_shift then 'shift.start' else 'shift.end' end, 'team_member', auth.uid()::text);
end;
$$;

create function public.update_location(lat double precision, lng double precision) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.rounds_access_allowed(auth.uid())
    or not exists (select 1 from public.team_members where user_id = auth.uid() and on_shift) then
    raise exception 'Location is shared only while on shift' using errcode = '42501';
  end if;
  insert into public.caregiver_locations(user_id, lat, lng, updated_at) values (auth.uid(), lat, lng, now())
  on conflict (user_id) do update set lat = excluded.lat, lng = excluded.lng, updated_at = now();
end;
$$;

-- ---------------------------------------------------------------------------
-- UC-31 Manage patient profile and notes
-- ---------------------------------------------------------------------------
create function public.save_patient(patient uuid, team uuid, display_name text, address text, phone text,
  emergency_contact text, lat double precision, lng double precision, location_approx boolean,
  check_in_interval_min integer, general_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare result uuid; existing_team uuid;
begin
  if patient is null then
    perform private.require_manager(team);
    insert into public.patients(team_id, display_name, address, phone, emergency_contact, lat, lng, location_approx, check_in_interval_min, general_notes, last_seen_at)
    values (team, trim(save_patient.display_name), coalesce(trim(save_patient.address), ''), coalesce(trim(save_patient.phone), ''),
      coalesce(trim(save_patient.emergency_contact), ''), save_patient.lat, save_patient.lng, coalesce(save_patient.location_approx, true),
      coalesce(save_patient.check_in_interval_min, (select default_check_in_min from public.care_teams where id = team)),
      coalesce(save_patient.general_notes, ''), now())
    returning id into result;
    perform private.audit(team, 'patient.create', 'patient', result::text);
  else
    select team_id into existing_team from public.patients where id = patient;
    if existing_team is null then raise exception 'Patient not found' using errcode = 'P0002'; end if;
    perform private.require_manager(existing_team);
    update public.patients set display_name = trim(save_patient.display_name), address = coalesce(trim(save_patient.address), ''),
      phone = coalesce(trim(save_patient.phone), ''), emergency_contact = coalesce(trim(save_patient.emergency_contact), ''),
      lat = save_patient.lat, lng = save_patient.lng, location_approx = coalesce(save_patient.location_approx, true),
      check_in_interval_min = coalesce(save_patient.check_in_interval_min, patients.check_in_interval_min),
      general_notes = coalesce(save_patient.general_notes, ''), updated_at = now()
    where id = patient;
    result := patient;
    perform private.audit(existing_team, 'patient.update', 'patient', result::text);
  end if;
  return result;
end;
$$;

create function public.add_patient_follower(patient uuid, email text) returns void
language plpgsql security definer set search_path = '' as $$
declare team uuid; person uuid;
begin
  select team_id into team from public.patients where id = patient;
  if team is null then raise exception 'Patient not found' using errcode = 'P0002'; end if;
  perform private.require_manager(team);
  select u.id into person from auth.users u where lower(u.email) = lower(trim(add_patient_follower.email));
  if person is null then
    raise exception 'That family member needs a client account first' using errcode = 'P0002';
  end if;
  insert into public.patient_followers(patient_id, user_id) values (patient, person) on conflict do nothing;
  perform private.audit(team, 'patient.follower_add', 'patient', patient::text, jsonb_build_object('user', person));
end;
$$;

create function public.add_note(client_op_id uuid, patient uuid, task uuid, body text, pinned boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare previous jsonb; team uuid; note uuid;
begin
  previous := private.op_result(client_op_id);
  if previous is not null then return previous; end if;
  select team_id into team from public.patients where id = patient;
  if team is null then raise exception 'Patient not found' using errcode = 'P0002'; end if;
  perform private.require_member(team);
  if task is not null and not exists (select 1 from public.care_tasks t where t.id = task and t.patient_id = patient) then
    raise exception 'That task does not belong to this patient' using errcode = '22023';
  end if;
  insert into public.care_notes(team_id, patient_id, task_id, author_id, author_name, body, pinned)
  values (team, patient, task, auth.uid(), left(private.display_name(auth.uid()), 120), trim(body), coalesce(pinned, false))
  returning id into note;
  perform private.audit(team, 'note.create', 'care_note', note::text);
  return private.op_save(client_op_id, jsonb_build_object('status', 200, 'note_id', note));
end;
$$;

create function public.edit_note(note uuid, body text, pinned boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare existing public.care_notes;
begin
  select * into existing from public.care_notes where id = note for update;
  if not found then raise exception 'Note not found' using errcode = 'P0002'; end if;
  perform private.require_member(existing.team_id);
  if existing.author_id is distinct from auth.uid() and not private.can_manage(existing.team_id) then
    raise exception 'Only the author or the team lead can edit this note' using errcode = '42501';
  end if;
  insert into public.care_note_versions(note_id, team_id, body, pinned, edited_by)
  values (note, existing.team_id, existing.body, existing.pinned, auth.uid());
  update public.care_notes set body = trim(edit_note.body), pinned = coalesce(edit_note.pinned, false), updated_at = now() where id = note;
  perform private.audit(existing.team_id, 'note.edit', 'care_note', note::text);
end;
$$;

-- ---------------------------------------------------------------------------
-- UC-32 Schedule recurring care tasks (Scheduler creates occurrences)
-- ---------------------------------------------------------------------------
create function private.generate_occurrences(from_date date, days integer, only_task uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare created integer;
begin
  with candidates as (
    select t.id as task_id, t.team_id, t.patient_id, tm.work_mode,
      ((d.day + t.window_start) at time zone 'America/Los_Angeles') as due_start,
      t.window_minutes
    from public.care_tasks t
    join public.care_teams tm on tm.id = t.team_id
    cross join lateral (select (from_date + g)::timestamp as day from generate_series(0, days - 1) g) d
    where t.active and (only_task is null or t.id = only_task)
      and extract(dow from d.day)::smallint = any (t.repeat_days)
  ), inserted as (
    insert into public.task_occurrences(task_id, team_id, patient_id, due_start, due_end, status, assigned_to)
    select c.task_id, c.team_id, c.patient_id, c.due_start, c.due_start + make_interval(mins => c.window_minutes),
      case when c.work_mode = 'solo' and solo.user_id is not null then 'claimed' else 'scheduled' end,
      case when c.work_mode = 'solo' then solo.user_id end
    from candidates c
    left join lateral (
      select m.user_id from public.team_members m
      where m.team_id = c.team_id and private.rounds_access_allowed(m.user_id) limit 1
    ) solo on true
    where c.due_start + make_interval(mins => c.window_minutes) > now()
    on conflict (task_id, due_start) do nothing
    returning 1
  )
  select count(*) into created from inserted;
  return created;
end;
$$;

create function public.save_task(task uuid, patient uuid, type text, title text, priority text,
  window_start time, window_minutes integer, repeat_days smallint[], note text, active boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare team uuid; result uuid; effective_priority text;
begin
  select team_id into team from public.patients where id = patient;
  if team is null then raise exception 'Patient not found' using errcode = 'P0002'; end if;
  perform private.require_manager(team);
  if window_minutes < 15 or window_minutes > 240 then
    raise exception 'A time window must be between 15 minutes and 4 hours' using errcode = '22023';
  end if;
  effective_priority := coalesce(nullif(priority, ''), case when type = 'medication' then 'high' else 'normal' end);
  if task is null then
    insert into public.care_tasks(team_id, patient_id, type, title, priority, window_start, window_minutes, repeat_days, note, active)
    values (team, patient, type, trim(title), effective_priority, window_start, window_minutes, repeat_days, coalesce(trim(note), ''), coalesce(active, true))
    returning id into result;
    perform private.audit(team, 'task.create', 'care_task', result::text);
  else
    if not exists (select 1 from public.care_tasks t where t.id = task and t.patient_id = patient) then
      raise exception 'Task not found' using errcode = 'P0002';
    end if;
    update public.care_tasks set type = save_task.type, title = trim(save_task.title), priority = effective_priority,
      window_start = save_task.window_start, window_minutes = save_task.window_minutes, repeat_days = save_task.repeat_days,
      note = coalesce(trim(save_task.note), ''), active = coalesce(save_task.active, true), updated_at = now()
    where id = task;
    -- Edits apply to future occurrences only; started and finished ones are kept.
    delete from public.task_occurrences
    where task_id = task and due_start > now() and status in ('scheduled','claimed') and completed_at is null;
    result := task;
    perform private.audit(team, 'task.update', 'care_task', result::text);
  end if;
  perform private.generate_occurrences((now() at time zone 'America/Los_Angeles')::date, 2, result);
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- UC-35 / UC-37 occurrence actions. Each is idempotent per client operation id.
-- ---------------------------------------------------------------------------
create function private.load_occurrence(occ uuid) returns public.task_occurrences
language plpgsql security definer set search_path = '' as $$
declare found_occ public.task_occurrences;
begin
  select * into found_occ from public.task_occurrences where id = occ for update;
  if not found then raise exception 'Task not found' using errcode = 'P0002'; end if;
  perform private.require_member(found_occ.team_id);
  return found_occ;
end;
$$;

create function private.conflict(occ public.task_occurrences) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', 409, 'occurrence_status', occ.status,
    'by', private.display_name(coalesce(occ.completed_by, occ.assigned_to)),
    'at', coalesce(occ.completed_at, occ.updated_at));
$$;

-- Claim rules by work mode (UC-37, U-17); mirrored in rounds/rules.js canClaim().
create function private.may_take(occ public.task_occurrences) returns boolean
language sql stable security definer set search_path = '' as $$
  select case (select work_mode from public.care_teams where id = occ.team_id)
    when 'solo' then true
    when 'shared' then true
    -- Led: only the lead assigns, but caregivers can claim work opening within
    -- 30 minutes so care is not blocked when the lead is unreachable (UC-37 1a).
    else private.can_manage(occ.team_id) or occ.due_start <= now() + interval '30 minutes'
  end;
$$;

create function private.take(occ public.task_occurrences) returns public.task_occurrences
language plpgsql security definer set search_path = '' as $$
begin
  if occ.assigned_to = auth.uid() then return occ; end if;
  if occ.assigned_to is not null and occ.status in ('claimed','overdue') then return occ; end if;
  if not private.may_take(occ) then
    raise exception 'In a Led team the lead assigns this task' using errcode = '42501';
  end if;
  perform private.set_occurrence_status(occ.id, 'claimed');
  update public.task_occurrences set assigned_to = auth.uid() where id = occ.id;
  perform private.audit(occ.team_id, 'task.claim', 'task_occurrence', occ.id::text);
  select * into occ from public.task_occurrences where id = occ.id;
  return occ;
end;
$$;

create function public.claim_task(client_op_id uuid, occurrence uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous jsonb; occ public.task_occurrences;
begin
  previous := private.op_result(client_op_id);
  if previous is not null then return previous; end if;
  occ := private.load_occurrence(occurrence);
  if occ.status in ('done','skipped','missed') or (occ.assigned_to is not null and occ.assigned_to <> auth.uid()) then
    return private.op_save(client_op_id, private.conflict(occ));
  end if;
  occ := private.take(occ);
  return private.op_save(client_op_id, jsonb_build_object('status', 200, 'occurrence_status', occ.status));
end;
$$;

create function public.complete_task(client_op_id uuid, occurrence uuid, device_time timestamptz, note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare previous jsonb; occ public.task_occurrences; done_at timestamptz;
begin
  previous := private.op_result(client_op_id);
  if previous is not null then return previous; end if;
  occ := private.load_occurrence(occurrence);
  if occ.status in ('done','skipped','missed') or (occ.assigned_to is not null and occ.assigned_to <> auth.uid() and occ.status = 'claimed' and not private.can_manage(occ.team_id)) then
    return private.op_save(client_op_id, private.conflict(occ));
  end if;
  if occ.status = 'scheduled' then occ := private.take(occ); end if;
  -- Accept the device time only if it is not in the future and within 12 hours (UC-35).
  done_at := case when device_time is not null and device_time <= now() + interval '2 minutes'
    and device_time >= now() - interval '12 hours' then least(device_time, now()) else now() end;
  perform private.set_occurrence_status(occ.id, 'done');
  update public.task_occurrences set completed_at = done_at, completed_by = auth.uid(),
    assigned_to = coalesce(assigned_to, auth.uid()), visit_note = nullif(trim(coalesce(note, '')), '')
  where id = occ.id;
  -- Any completed task resets the patient's check-in clock.
  update public.patients set last_seen_at = greatest(coalesce(last_seen_at, done_at), done_at),
    checkin_reminded_for = null, checkin_repeated = false
  where id = occ.patient_id;
  perform private.audit(occ.team_id, 'task.complete', 'task_occurrence', occ.id::text, jsonb_build_object('completed_at', done_at));
  return private.op_save(client_op_id, jsonb_build_object('status', 200, 'occurrence_status', 'done', 'completed_at', done_at));
end;
$$;

create function public.skip_task(client_op_id uuid, occurrence uuid, reason text, device_time timestamptz default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare previous jsonb; occ public.task_occurrences; task public.care_tasks; lead uuid;
begin
  previous := private.op_result(client_op_id);
  if previous is not null then return previous; end if;
  if reason is null or length(trim(reason)) < 2 then raise exception 'Give a reason for skipping' using errcode = '22023'; end if;
  occ := private.load_occurrence(occurrence);
  if occ.status in ('done','skipped','missed') or (occ.assigned_to is not null and occ.assigned_to <> auth.uid() and not private.can_manage(occ.team_id)) then
    return private.op_save(client_op_id, private.conflict(occ));
  end if;
  if occ.status in ('scheduled','due') then occ := private.take(occ); end if;
  perform private.set_occurrence_status(occ.id, 'skipped');
  update public.task_occurrences set skip_reason = left(trim(reason), 300), completed_by = auth.uid(), completed_at = now(),
    assigned_to = coalesce(assigned_to, auth.uid())
  where id = occ.id;
  -- A skipped task never resets the check-in clock. The lead hears about High tasks.
  select * into task from public.care_tasks where id = occ.task_id;
  if task.priority = 'high' then
    for lead in select private.team_leads(occ.team_id) loop
      if lead <> auth.uid() then
        perform private.notify(lead, occ.team_id, 'overdue',
          'Skipped: ' || task.title || ' for ' || private.first_name((select display_name from public.patients where id = occ.patient_id)),
          occ.patient_id, occ.id);
      end if;
    end loop;
  end if;
  perform private.audit(occ.team_id, 'task.skip', 'task_occurrence', occ.id::text, jsonb_build_object('reason', left(trim(reason), 300)));
  return private.op_save(client_op_id, jsonb_build_object('status', 200, 'occurrence_status', 'skipped'));
end;
$$;

create function public.hand_off_task(client_op_id uuid, occurrence uuid, reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous jsonb; occ public.task_occurrences; mode text; next_status text; lead uuid;
begin
  previous := private.op_result(client_op_id);
  if previous is not null then return previous; end if;
  if reason is null or length(trim(reason)) < 2 then raise exception 'Give a reason for the handoff' using errcode = '22023'; end if;
  occ := private.load_occurrence(occurrence);
  select work_mode into mode from public.care_teams where id = occ.team_id;
  if mode = 'solo' then raise exception 'Solo teams have one caregiver; there is no one to hand off to' using errcode = '22023'; end if;
  if occ.assigned_to is distinct from auth.uid() or occ.status not in ('claimed','overdue') then
    return private.op_save(client_op_id, private.conflict(occ));
  end if;
  if occ.status = 'claimed' then
    next_status := case when now() >= occ.due_start then 'due' else 'scheduled' end;
    perform private.set_occurrence_status(occ.id, next_status);
  end if;
  update public.task_occurrences set assigned_to = null, updated_at = now() where id = occ.id;
  if mode = 'led' then
    for lead in select private.team_leads(occ.team_id) loop
      perform private.notify(lead, occ.team_id, 'overdue', 'Handed back: ' ||
        (select title from public.care_tasks where id = occ.task_id), occ.patient_id, occ.id);
    end loop;
  end if;
  perform private.audit(occ.team_id, 'task.handoff', 'task_occurrence', occ.id::text, jsonb_build_object('reason', left(trim(reason), 300)));
  return private.op_save(client_op_id, jsonb_build_object('status', 200, 'occurrence_status', coalesce(next_status, occ.status)));
end;
$$;

create function public.assign_task(occurrence uuid, assignee uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare occ public.task_occurrences; mode text;
begin
  occ := private.load_occurrence(occurrence);
  select work_mode into mode from public.care_teams where id = occ.team_id;
  if not private.can_manage(occ.team_id) then
    raise exception 'Only the team lead can assign tasks' using errcode = '42501';
  end if;
  if not private.rounds_access_allowed(assignee)
    or not exists (select 1 from public.team_members where team_id = occ.team_id and user_id = assignee) then
    raise exception 'That person is not available on this team' using errcode = '22023';
  end if;
  if occ.status in ('done','skipped','missed') then return private.conflict(occ); end if;
  if occ.status in ('scheduled','due') then perform private.set_occurrence_status(occ.id, 'claimed'); end if;
  update public.task_occurrences set assigned_to = assignee, updated_at = now() where id = occ.id;
  if assignee <> auth.uid() then
    perform private.notify(assignee, occ.team_id, 'due_soon', 'Assigned: ' ||
      (select title from public.care_tasks where id = occ.task_id) || ' for ' ||
      private.first_name((select display_name from public.patients where id = occ.patient_id)), occ.patient_id, occ.id);
  end if;
  perform private.audit(occ.team_id, 'task.assign', 'task_occurrence', occ.id::text, jsonb_build_object('assignee', assignee));
  return jsonb_build_object('status', 200);
end;
$$;

-- Assign a patient's whole day (UC-37 step 1).
create function public.assign_patient_day(patient uuid, day date, assignee uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare occ uuid; total integer := 0;
begin
  for occ in
    select o.id from public.task_occurrences o
    where o.patient_id = patient
      and o.due_start < ((day + 1)::timestamp at time zone 'America/Los_Angeles')
      and o.due_end > (day::timestamp at time zone 'America/Los_Angeles')
      and o.status in ('scheduled','due','claimed','overdue')
  loop
    perform public.assign_task(occ, assignee);
    total := total + 1;
  end loop;
  return total;
end;
$$;

-- ---------------------------------------------------------------------------
-- UC-38 Message the care team
-- ---------------------------------------------------------------------------
create function public.send_message(client_op_id uuid, team uuid, body text, patient uuid default null,
  recipient uuid default null, kind text default 'text', drive_minutes integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare message uuid;
begin
  perform private.require_member(team);
  if recipient is not null and not exists (select 1 from public.team_members where team_id = team and user_id = recipient) then
    raise exception 'That person is not on this team' using errcode = '22023';
  end if;
  if patient is not null and not exists (select 1 from public.patients where id = patient and team_id = team) then
    raise exception 'That patient is not on this team' using errcode = '22023';
  end if;
  insert into public.messages(team_id, sender_id, sender_name, recipient_id, patient_id, kind, body, drive_minutes, client_op_id)
  values (team, auth.uid(), left(private.display_name(auth.uid()), 120), recipient, patient, coalesce(kind, 'text'), trim(body), drive_minutes, client_op_id)
  on conflict on constraint messages_sender_id_client_op_id_key do nothing
  returning id into message;
  if message is null then
    select id into message from public.messages where sender_id = auth.uid() and messages.client_op_id = send_message.client_op_id;
  end if;
  return jsonb_build_object('status', 200, 'message_id', message);
end;
$$;

-- ---------------------------------------------------------------------------
-- UC-39 Raise and dispatch an emergency alert
-- ---------------------------------------------------------------------------
create function private.suggest_responder(alert public.emergency_alerts) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.user_id
  from public.team_members m
  join public.patients p on p.id = alert.patient_id
  left join public.caregiver_locations l on l.user_id = m.user_id
  where m.team_id = alert.team_id and m.on_shift
    and private.rounds_access_allowed(m.user_id)
    and not (m.user_id = any (alert.tried_responders))
    and not exists (
      select 1 from public.emergency_alerts other
      where other.id <> alert.id and other.responder_id = m.user_id and other.status in ('assigned','acknowledged','on_scene'))
  order by private.drive_minutes(l.lat, l.lng, p.lat, p.lng) asc nulls last,
    (select count(*) from public.task_occurrences o where o.assigned_to = m.user_id
       and o.status in ('claimed','overdue') and o.due_start < now() + interval '2 hours') asc,
    m.joined_at asc
  limit 1;
$$;

create function private.assign_alert_to(alert_id uuid, responder uuid, at_time timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts; person uuid; patient_name text;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found or not private.alert_transition_allowed(alert.status, 'assigned') then
    raise exception 'This alert can no longer be assigned' using errcode = '22023';
  end if;
  update public.emergency_alerts set status = 'assigned', responder_id = responder,
    responder_name = left(private.display_name(responder), 120),
    tried_responders = array_append(tried_responders, responder), assigned_at = at_time,
    ack_deadline = at_time + interval '2 minutes', lead_deadline = null
  where id = alert_id;
  select display_name into patient_name from public.patients where id = alert.patient_id;
  perform private.notify(responder, alert.team_id, 'alert_assigned', 'Emergency: ' || private.first_name(patient_name) || ' (' || alert.kind || '). Please respond.', alert.patient_id, null, alert_id);
  for person in select private.on_shift_members(alert.team_id) loop
    if person <> responder then
      perform private.notify(person, alert.team_id, 'alert', 'Emergency: ' || private.first_name(patient_name) || ' (' || alert.kind || ')', alert.patient_id, null, alert_id);
    end if;
  end loop;
end;
$$;

create function private.escalate_alert(alert_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts; person uuid; patient_name text;
begin
  update public.emergency_alerts set status = 'escalated', responder_id = null, responder_name = '',
    ack_deadline = null, lead_deadline = null
  where id = alert_id and status in ('raised','assigned') returning * into alert;
  if not found then return; end if;
  select display_name into patient_name from public.patients where id = alert.patient_id;
  for person in select distinct x from (
      select private.team_leads(alert.team_id) as x union select private.on_shift_members(alert.team_id)
      union select alert.raised_by) s where x is not null loop
    perform private.notify(person, alert.team_id, 'alert_escalated', 'No one has accepted the alert for ' || private.first_name(patient_name) || '. Call 911 now.', alert.patient_id, null, alert_id);
  end loop;
  perform private.audit(alert.team_id, 'alert.escalate', 'emergency_alert', alert_id::text);
end;
$$;

create function public.raise_alert(client_op_id uuid, patient uuid, kind text, details text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare team uuid; mode text; alert public.emergency_alerts; suggestion uuid; lead_on_shift boolean; person uuid; patient_name text;
begin
  select p.team_id, p.display_name into team, patient_name from public.patients p where p.id = patient;
  if team is null then raise exception 'Patient not found' using errcode = 'P0002'; end if;
  if auth.uid() is null or not (private.is_member(team) or private.follows(patient)) then
    raise exception 'Only the care team or a linked family member can raise an alert' using errcode = '42501';
  end if;
  select * into alert from public.emergency_alerts where raised_by = auth.uid() and emergency_alerts.client_op_id = raise_alert.client_op_id;
  if found then return jsonb_build_object('status', 200, 'alert_id', alert.id); end if;
  insert into public.emergency_alerts(team_id, patient_id, raised_by, raised_by_name, kind, details, client_op_id)
  values (team, patient, auth.uid(), left(private.display_name(auth.uid()), 120), kind, left(coalesce(trim(details), ''), 500), client_op_id)
  returning * into alert;
  perform private.audit(team, 'alert.raise', 'emergency_alert', alert.id::text, jsonb_build_object('kind', kind));
  suggestion := private.suggest_responder(alert);
  update public.emergency_alerts set suggested_responder = suggestion where id = alert.id;
  select work_mode into mode from public.care_teams where id = team;
  select exists (
    select 1 from public.team_members m
    where m.team_id = team and m.team_role = 'lead' and m.on_shift and private.rounds_access_allowed(m.user_id)
  ) into lead_on_shift;
  if suggestion is null then
    perform private.escalate_alert(alert.id);
  elsif mode = 'led' and lead_on_shift then
    -- The lead chooses; with no choice in 2 minutes the Scheduler assigns the suggestion.
    update public.emergency_alerts set lead_deadline = now() + interval '2 minutes' where id = alert.id;
    for person in select private.team_leads(team) loop
      perform private.notify(person, team, 'alert', 'Emergency: ' || private.first_name(patient_name) || ' (' || kind || '). Choose a responder.', patient, null, alert.id);
    end loop;
  else
    perform private.assign_alert_to(alert.id, suggestion);
  end if;
  return jsonb_build_object('status', 200, 'alert_id', alert.id);
end;
$$;

create function public.assign_alert(alert_id uuid, responder uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  perform private.require_manager(alert.team_id);
  if not private.rounds_access_allowed(responder)
    or not exists (select 1 from public.team_members where team_id = alert.team_id and user_id = responder) then
    raise exception 'That person is not available on this team' using errcode = '22023';
  end if;
  perform private.assign_alert_to(alert_id, responder);
  update public.emergency_alerts set lead_deadline = null where id = alert_id;
  perform private.audit(alert.team_id, 'alert.assign', 'emergency_alert', alert_id::text, jsonb_build_object('responder', responder));
end;
$$;

create function public.acknowledge_alert(alert_id uuid, drive_minutes integer default null) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts; eta integer; approx boolean := true; person uuid;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  perform private.require_member(alert.team_id);
  -- The assigned responder accepts; once escalated, any member can still accept.
  if not ((alert.status = 'assigned' and alert.responder_id = auth.uid()) or alert.status = 'escalated') then
    raise exception 'This alert is not waiting for you' using errcode = '22023';
  end if;
  if drive_minutes is not null and drive_minutes between 0 and 600 then
    eta := drive_minutes; approx := false;
  else
    select private.drive_minutes(l.lat, l.lng, p.lat, p.lng) into eta
    from public.patients p left join public.caregiver_locations l on l.user_id = auth.uid() where p.id = alert.patient_id;
  end if;
  update public.emergency_alerts set status = 'acknowledged', responder_id = auth.uid(),
    responder_name = left(private.display_name(auth.uid()), 120), acknowledged_at = now(), ack_deadline = null,
    lead_deadline = null, eta_minutes = eta, eta_approx = approx
  where id = alert_id;
  for person in select distinct x from (select private.team_leads(alert.team_id) as x union select alert.raised_by) s
    where x is not null and x <> auth.uid() loop
    perform private.notify(person, alert.team_id, 'alert_update', private.display_name(auth.uid()) || ' is on the way', alert.patient_id, null, alert_id);
  end loop;
  perform private.audit(alert.team_id, 'alert.acknowledge', 'emergency_alert', alert_id::text);
end;
$$;

create function public.arrive_alert(alert_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  perform private.require_member(alert.team_id);
  if alert.responder_id is distinct from auth.uid() or not private.alert_transition_allowed(alert.status, 'on_scene') then
    raise exception 'Only the responder can mark On scene' using errcode = '42501';
  end if;
  update public.emergency_alerts set status = 'on_scene', on_scene_at = now() where id = alert_id;
  -- Being on scene counts as a visit and resets the check-in clock.
  update public.patients set last_seen_at = now(), checkin_reminded_for = null, checkin_repeated = false where id = alert.patient_id;
  perform private.audit(alert.team_id, 'alert.on_scene', 'emergency_alert', alert_id::text);
end;
$$;

create function public.resolve_alert(alert_id uuid, outcome text, outcome_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  if outcome_note is null or length(trim(outcome_note)) < 2 then
    raise exception 'An outcome note is required' using errcode = '22023';
  end if;
  if not ((alert.status = 'on_scene' and alert.responder_id = auth.uid() and private.is_member(alert.team_id))
       or (alert.status = 'escalated' and private.can_manage(alert.team_id))) then
    raise exception 'Only the responder on scene, or the lead of an escalated alert, can resolve it' using errcode = '42501';
  end if;
  update public.emergency_alerts set status = 'resolved', outcome = resolve_alert.outcome,
    outcome_note = left(trim(resolve_alert.outcome_note), 1000), closed_at = now()
  where id = alert_id;
  if alert.raised_by is not null and alert.raised_by <> auth.uid() then
    perform private.notify(alert.raised_by, alert.team_id, 'alert_update', 'The alert has been resolved', alert.patient_id, null, alert_id);
  end if;
  perform private.audit(alert.team_id, 'alert.resolve', 'emergency_alert', alert_id::text, jsonb_build_object('outcome', outcome));
end;
$$;

create function public.cancel_alert(alert_id uuid, reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare alert public.emergency_alerts; person uuid;
begin
  select * into alert from public.emergency_alerts where id = alert_id for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  if not private.can_manage(alert.team_id) and (alert.raised_by is distinct from auth.uid()
    or not (private.is_member(alert.team_id) or private.follows(alert.patient_id))) then
    raise exception 'Only the person who raised the alert, or the lead, can cancel it' using errcode = '42501';
  end if;
  if not private.alert_transition_allowed(alert.status, 'cancelled') then
    raise exception 'This alert can no longer be cancelled' using errcode = '22023';
  end if;
  if reason is null or length(trim(reason)) < 2 then raise exception 'Give a reason' using errcode = '22023'; end if;
  update public.emergency_alerts set status = 'cancelled', cancel_reason = left(trim(reason), 300), closed_at = now(),
    ack_deadline = null, lead_deadline = null
  where id = alert_id;
  for person in select distinct x from (select private.team_leads(alert.team_id) as x union select alert.responder_id) s
    where x is not null and x <> auth.uid() loop
    perform private.notify(person, alert.team_id, 'alert_update', 'Alert cancelled: ' || left(trim(reason), 100), alert.patient_id, null, alert_id);
  end loop;
  perform private.audit(alert.team_id, 'alert.cancel', 'emergency_alert', alert_id::text, jsonb_build_object('reason', left(trim(reason), 300)));
end;
$$;

create function public.mark_reminders_read(ids bigint[]) returns void
language sql security definer set search_path = '' as $$
  update public.reminders set read_at = now() where user_id = auth.uid() and id = any (ids) and read_at is null;
$$;

-- ---------------------------------------------------------------------------
-- Scheduler (UC-36, UC-39, NFR-17): runs every minute.
-- ---------------------------------------------------------------------------
create function private.sweep(at_time timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare occ record; pat record; alert public.emergency_alerts; person uuid; suggestion uuid; today date := (at_time at time zone 'America/Los_Angeles')::date;
begin
  -- Window opens: Scheduled -> Due.
  update public.task_occurrences set status = 'due', updated_at = at_time
  where status = 'scheduled' and due_start <= at_time and due_end > at_time;

  -- Ten minutes before a window opens: remind the assignee, or every on-shift member for unclaimed work.
  for occ in
    select o.*, t.title, p.display_name as patient_name
    from public.task_occurrences o join public.care_tasks t on t.id = o.task_id join public.patients p on p.id = o.patient_id
    where not o.reminded_due and o.status in ('scheduled','claimed','due')
      and o.due_start <= at_time + interval '10 minutes' and o.due_end > at_time
  loop
    if occ.assigned_to is not null then
      perform private.notify(occ.assigned_to, occ.team_id, 'due_soon', private.first_name(occ.patient_name) || ': ' || occ.title, occ.patient_id, occ.id);
    else
      for person in select private.on_shift_members(occ.team_id) loop
        perform private.notify(person, occ.team_id, 'due_soon', private.first_name(occ.patient_name) || ': ' || occ.title, occ.patient_id, occ.id);
      end loop;
    end if;
    update public.task_occurrences set reminded_due = true where id = occ.id;
  end loop;

  -- Window closes without completion: Due/Claimed -> Overdue, then notify.
  for occ in
    select o.*, t.title, p.display_name as patient_name, tm.work_mode
    from public.task_occurrences o join public.care_tasks t on t.id = o.task_id
    join public.patients p on p.id = o.patient_id join public.care_teams tm on tm.id = o.team_id
    where o.status in ('scheduled','due','claimed') and o.due_end <= at_time
  loop
    if occ.status = 'scheduled' then
      update public.task_occurrences set status = 'due' where id = occ.id;
    end if;
    perform private.set_occurrence_status(occ.id, 'overdue');
    update public.task_occurrences set overdue_notified_at = at_time where id = occ.id;
    for person in select distinct x from (
        select occ.assigned_to as x
        union select private.team_leads(occ.team_id) where occ.work_mode = 'led'
        union select private.on_shift_members(occ.team_id) where occ.work_mode = 'shared' or occ.assigned_to is null
      ) s where x is not null loop
      perform private.notify(person, occ.team_id, 'overdue', 'Overdue: ' || private.first_name(occ.patient_name) || ': ' || occ.title, occ.patient_id, occ.id);
    end loop;
  end loop;

  -- Still overdue 30 minutes later: remind once more, including the lead or whole team.
  for occ in
    select o.*, t.title, p.display_name as patient_name
    from public.task_occurrences o join public.care_tasks t on t.id = o.task_id join public.patients p on p.id = o.patient_id
    where o.status = 'overdue' and not o.overdue_repeated and o.overdue_notified_at <= at_time - interval '30 minutes'
  loop
    for person in select distinct x from (
        select occ.assigned_to as x union select private.team_leads(occ.team_id) union select private.on_shift_members(occ.team_id)
      ) s where x is not null loop
      perform private.notify(person, occ.team_id, 'overdue_repeat', 'Still overdue: ' || private.first_name(occ.patient_name) || ': ' || occ.title, occ.patient_id, occ.id);
    end loop;
    update public.task_occurrences set overdue_repeated = true where id = occ.id;
  end loop;

  -- End of the Pacific day: Overdue -> Missed.
  update public.task_occurrences set status = 'missed', updated_at = at_time
  where status = 'overdue' and (due_end at time zone 'America/Los_Angeles')::date < today;

  -- Check-in interval reached with no visit: same overdue rules.
  for pat in
    select p.*, tm.work_mode,
      coalesce(p.last_seen_at, p.created_at) + make_interval(mins => p.check_in_interval_min) as due_at
    from public.patients p join public.care_teams tm on tm.id = p.team_id
    where coalesce(p.last_seen_at, p.created_at) + make_interval(mins => p.check_in_interval_min) <= at_time
  loop
    if pat.checkin_reminded_for is distinct from pat.due_at then
      for person in select distinct x from (
          select private.on_shift_members(pat.team_id) as x union select private.team_leads(pat.team_id) where pat.work_mode = 'led'
        ) s where x is not null loop
        perform private.notify(person, pat.team_id, 'checkin_overdue', 'Check-in overdue: ' || private.first_name(pat.display_name), pat.id);
      end loop;
      update public.patients set checkin_reminded_for = pat.due_at, checkin_repeated = false where id = pat.id;
    elsif not pat.checkin_repeated and pat.due_at <= at_time - interval '30 minutes' then
      for person in select distinct x from (
          select private.on_shift_members(pat.team_id) as x union select private.team_leads(pat.team_id)
        ) s where x is not null loop
        perform private.notify(person, pat.team_id, 'checkin_repeat', 'Check-in still overdue: ' || private.first_name(pat.display_name), pat.id);
      end loop;
      update public.patients set checkin_repeated = true where id = pat.id;
    end if;
  end loop;

  -- Led alerts with no lead choice in 2 minutes: assign the suggestion.
  for alert in
    select * from public.emergency_alerts where status = 'raised' and lead_deadline <= at_time for update skip locked
  loop
    suggestion := private.suggest_responder(alert);
    if suggestion is null then perform private.escalate_alert(alert.id);
    else perform private.assign_alert_to(alert.id, suggestion, at_time);
    end if;
  end loop;

  -- No acknowledgement in 2 minutes: next-best responder, lead notified again; none left: Escalated.
  for alert in
    select * from public.emergency_alerts where status = 'assigned' and ack_deadline <= at_time for update skip locked
  loop
    suggestion := private.suggest_responder(alert);
    if suggestion is null then
      perform private.escalate_alert(alert.id);
    else
      perform private.assign_alert_to(alert.id, suggestion, at_time);
      for person in select private.team_leads(alert.team_id) loop
        perform private.notify(person, alert.team_id, 'alert_update', 'No answer from ' || alert.responder_name || '; asking the next caregiver', alert.patient_id, null, alert.id);
      end loop;
      perform private.audit(alert.team_id, 'alert.reassign', 'emergency_alert', alert.id::text, jsonb_build_object('timed_out', alert.responder_id));
    end if;
  end loop;
end;
$$;

-- The nightly job creates the next two days of occurrences in Pacific time.
create function private.nightly() returns void
language sql security definer set search_path = '' as $$
  select private.generate_occurrences((now() at time zone 'America/Los_Angeles')::date, 2);
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as signature, n.nspname as schema
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and p.proname in (
        'rounds_access_allowed','my_team_ids','is_member','can_manage','follows','shares_team','require_member','require_manager','audit',
        'display_name','first_name','op_result','op_save','drive_minutes','occurrence_transition_allowed',
        'set_occurrence_status','alert_transition_allowed','notify','team_leads','on_shift_members','add_or_invite',
        'generate_occurrences','load_occurrence','conflict','may_take','take','suggest_responder','assign_alert_to',
        'escalate_alert','sweep','nightly','reject_audit_change'))
      or (n.nspname = 'public' and p.proname in (
        'get_my_teams','get_followed_patients','create_team','update_team','invite_team_member','remove_team_member',
        'cancel_team_invite','can_send_team_invite','set_shift','update_location','save_patient','add_patient_follower',
        'add_note','edit_note','save_task','claim_task','complete_task','skip_task','hand_off_task','assign_task',
        'assign_patient_day','send_message','raise_alert','assign_alert','acknowledge_alert','arrive_alert',
        'resolve_alert','cancel_alert','mark_reminders_read'))
  loop
    execute format('revoke all on function %s from public, anon', fn.signature);
    if fn.schema = 'public' or fn.signature::text like 'private.my_team_ids%' or fn.signature::text like 'private.is_member%'
       or fn.signature::text like 'private.can_manage%' or fn.signature::text like 'private.follows%'
       or fn.signature::text like 'private.shares_team%' or fn.signature::text like 'private.rounds_access_allowed%' then
      execute format('grant execute on function %s to authenticated', fn.signature);
    end if;
  end loop;
end $$;
grant execute on function private.sweep(timestamptz), private.nightly(), private.generate_occurrences(date, integer, uuid) to service_role;

-- Realtime: rounds, chat, alerts and reminders update within seconds (UC-37, 38, 39).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.task_occurrences, public.messages, public.emergency_alerts,
      public.reminders, public.care_notes, public.team_members;
  end if;
end $$;

-- pg_cron on Supabase; skipped where the extension is unavailable (local tests).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('care-rounds-sweep', '* * * * *', 'select private.sweep()');
    perform cron.schedule('care-rounds-nightly', '5 8 * * *', 'select private.nightly()');
  end if;
end $$;

comment on table public.patients is 'Fictional patients only (A-10). Care Rounds is not an emergency service.';
comment on table public.audit_log is 'Append-only: updates and deletes are rejected for every role.';
notify pgrst, 'reload schema';
commit;
