-- Care Rounds authorization, transitions, scheduling and dispatch (U-09..U-17, S-01..S-05).
-- Fictional fixtures only. Everything runs in one transaction and is rolled back.
begin;
create function pg_temp.assert_true(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'ASSERTION FAILED: %', label; end if; end $$;
create function pg_temp.as_user(id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', id, true); $$;

insert into auth.users(id,email,raw_user_meta_data) values
('a0000000-0000-4000-8000-000000000001','admin@example.invalid','{"full_name":"Ada Admin"}'),
('a0000000-0000-4000-8000-000000000002','lead@example.invalid','{"full_name":"Lee Lead"}'),
('a0000000-0000-4000-8000-000000000003','cara@example.invalid','{"full_name":"Cara Caregiver"}'),
('a0000000-0000-4000-8000-000000000004','dev@example.invalid','{"full_name":"Dev Caregiver"}'),
('a0000000-0000-4000-8000-000000000005','solo@example.invalid','{"full_name":"Sol Solo"}'),
('a0000000-0000-4000-8000-000000000006','family@example.invalid','{"full_name":"Fran Family"}'),
('a0000000-0000-4000-8000-000000000007','stranger@example.invalid','{"full_name":"Stan Stranger"}');
update private.account_roles set role='admin' where user_id='a0000000-0000-4000-8000-000000000001';

set local role authenticated;

-- UC-30: only an administrator creates teams; the named lead is attached at once.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
do $$ begin
  perform public.create_team('Forged team','led',120,'lead@example.invalid');
  raise exception 'Non-admin team creation unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;

select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
create temp table ids(name text primary key, id uuid);
grant all on ids to authenticated;
insert into ids select 'led', (public.create_team('North Irvine Team','led',120,'lead@example.invalid','Office',33.68,-117.83)->>'team_id')::uuid;
insert into ids select 'solo', (public.create_team('Solo Route','solo',120,'solo@example.invalid')->>'team_id')::uuid;
select pg_temp.assert_true((select count(*)=1 from public.team_members where team_id=(select id from ids where name='led') and team_role='lead'), 'lead attached to new team');
select pg_temp.assert_true((select count(*)=0 from public.team_members where user_id='a0000000-0000-4000-8000-000000000001'), 'admin is not a team member');

-- Solo allows one caregiver.
do $$ begin
  perform public.invite_team_member((select id from ids where name='solo'),'cara@example.invalid','caregiver');
  raise exception 'Second Solo caregiver unexpectedly allowed';
exception when invalid_parameter_value then null; end $$;

-- The lead adds existing accounts and invites a new address.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select pg_temp.assert_true(public.invite_team_member((select id from ids where name='led'),'cara@example.invalid','caregiver')='added', 'existing account added');
select pg_temp.assert_true(public.invite_team_member((select id from ids where name='led'),'dev@example.invalid','caregiver')='added', 'second caregiver added');
select pg_temp.assert_true(public.invite_team_member((select id from ids where name='led'),'New.Person@Example.invalid','caregiver')='invited', 'unknown email invited');
select pg_temp.assert_true(public.can_send_team_invite((select id from ids where name='led'),'new.person@example.invalid'), 'lead may email own invite');
do $$ begin
  perform public.update_team((select id from ids where name='led'),'North Irvine Team','solo',120);
  raise exception 'Switch to Solo with several caregivers unexpectedly allowed';
exception when invalid_parameter_value then null; end $$;

reset role;
insert into auth.users(id,email) values ('a0000000-0000-4000-8000-000000000008','new.person@example.invalid');
set local role authenticated;
select pg_temp.assert_true((select count(*)=4 from public.team_members where team_id=(select id from ids where name='led')), 'invited account joins on sign-up');

-- UC-31 / UC-32: patients and tasks belong to the lead's team.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
insert into ids select 'patient', public.save_patient(null,(select id from ids where name='led'),'Rosa Example','100 Sample Way, Irvine','', '',33.6846,-117.8265,false,120,'Fictional patient.');
insert into ids select 'task', public.save_task(null,(select id from ids where name='patient'),'medication','Evening pills',null,'03:00',30,array[0,1,2,3,4,5,6]::smallint[],'');
select pg_temp.assert_true((select priority='high' from public.care_tasks where id=(select id from ids where name='task')), 'medication defaults to High');
do $$ begin
  perform public.save_task(null,(select id from ids where name='patient'),'meal','Too short','normal','12:00',10,array[1]::smallint[],'');
  raise exception 'Ten-minute window unexpectedly allowed';
exception when invalid_parameter_value or check_violation then null; end $$;
select public.add_patient_follower((select id from ids where name='patient'),'family@example.invalid');

select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
do $$ begin
  perform public.save_patient(null,(select id from ids where name='led'),'Forged','','','',null,null,true,120,'');
  raise exception 'Caregiver created a patient in a Led team';
exception when insufficient_privilege then null; end $$;

-- Fixed occurrences for transition tests.
reset role;
delete from public.task_occurrences;
insert into ids values ('occ_now', gen_random_uuid()), ('occ_later', gen_random_uuid()), ('occ_late', gen_random_uuid());
insert into public.task_occurrences(id,task_id,team_id,patient_id,due_start,due_end,status) values
((select id from ids where name='occ_now'),(select id from ids where name='task'),(select id from ids where name='led'),(select id from ids where name='patient'),now()-interval '5 minutes',now()+interval '25 minutes','due'),
((select id from ids where name='occ_later'),(select id from ids where name='task'),(select id from ids where name='led'),(select id from ids where name='patient'),now()+interval '5 hours',now()+interval '6 hours','scheduled'),
((select id from ids where name='occ_late'),(select id from ids where name='task'),(select id from ids where name='led'),(select id from ids where name='patient'),now()-interval '40 minutes',now()-interval '1 minute','claimed');
update public.task_occurrences set assigned_to='a0000000-0000-4000-8000-000000000003' where id=(select id from ids where name='occ_late');
update public.patients set last_seen_at=now()-interval '1 hour' where id=(select id from ids where name='patient');
set local role authenticated;

-- S-01: another team, a client and a stranger see nothing of this team.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select pg_temp.assert_true((select count(*)=0 from public.patients), 'other team cannot read patients');
select pg_temp.assert_true((select count(*)=0 from public.task_occurrences), 'other team cannot read occurrences');
do $$ begin
  perform public.claim_task(gen_random_uuid(),(select id from ids where name='occ_now'));
  raise exception 'Cross-team claim unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006');
select pg_temp.assert_true((select count(*)=0 from public.patients), 'family cannot read patient record');
select pg_temp.assert_true((select count(*)=1 from public.get_followed_patients()), 'family sees followed patient name');
do $$ begin
  insert into public.patients(team_id,display_name) values ((select id from ids where name='led'),'Direct insert');
  raise exception 'Direct table write unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;

-- UC-37 / U-15: first claim wins; the second gets 409 with who; replay is idempotent.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
insert into ids values ('op1','b0000000-0000-4000-8000-000000000001');
select pg_temp.assert_true((public.claim_task('b0000000-0000-4000-8000-000000000001',(select id from ids where name='occ_now'))->>'status')='200', 'first claim wins');
select pg_temp.assert_true((public.claim_task('b0000000-0000-4000-8000-000000000001',(select id from ids where name='occ_now'))->>'status')='200', 'replayed op returns stored result');
do $$ begin
  perform public.claim_task(gen_random_uuid(),(select id from ids where name='occ_later'));
  raise exception 'Led caregiver claimed work five hours out';
exception when insufficient_privilege then null; end $$;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((select r->>'status'='409' and r->>'by'='Cara Caregiver' from (select public.claim_task(gen_random_uuid(),(select id from ids where name='occ_now')) r) s), 'second claim gets 409 naming the claimer');

-- UC-35: a future device time is replaced by server time; first completion wins.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select pg_temp.assert_true((public.complete_task('b0000000-0000-4000-8000-000000000002',(select id from ids where name='occ_now'),now()+interval '1 hour','Took pills with water')->>'status')='200', 'completion accepted');
select pg_temp.assert_true((select completed_at=now() and status='done' from public.task_occurrences where id=(select id from ids where name='occ_now')), 'future device time replaced by server time');
select pg_temp.assert_true((select last_seen_at=now() from public.patients where id=(select id from ids where name='patient')), 'completion resets check-in clock');
select pg_temp.assert_true((public.complete_task('b0000000-0000-4000-8000-000000000002',(select id from ids where name='occ_now'),now())->>'status')='200', 'duplicate sync applied once');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((public.complete_task(gen_random_uuid(),(select id from ids where name='occ_now'),now())->>'status')='409', 'later completion gets 409');
select pg_temp.assert_true((select count(*)=0 from public.audit_log), 'caregivers cannot read the audit log');

-- Hand-off returns a claimed task to the pool; skip needs a reason and keeps the clock.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select public.assign_task((select id from ids where name='occ_later'),'a0000000-0000-4000-8000-000000000004');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((public.hand_off_task(gen_random_uuid(),(select id from ids where name='occ_later'),'Car trouble')->>'occurrence_status')='scheduled', 'hand-off before window returns to Scheduled');
select pg_temp.assert_true((select assigned_to is null from public.task_occurrences where id=(select id from ids where name='occ_later')), 'hand-off clears assignee');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
do $$ begin
  perform public.skip_task(gen_random_uuid(),(select id from ids where name='occ_later'),'');
  raise exception 'Skip without reason unexpectedly allowed';
exception when invalid_parameter_value then null; end $$;

-- S-05: the audit log cannot be changed by anyone.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select pg_temp.assert_true((select count(*)>=5 from public.audit_log), 'actions are audited');
select pg_temp.assert_true((select count(*)=1 from public.audit_log where action='task.complete'), 'one completion audited');
do $$ begin
  delete from public.audit_log;
  raise exception 'Audit delete unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
reset role;
do $$ begin
  update public.audit_log set action='edited';
  raise exception 'Audit update unexpectedly succeeded as owner';
exception when insufficient_privilege then null; end $$;

-- UC-36: the sweep marks the late task overdue and reminds the assignee and lead, once more after 30 min.
select private.sweep(now());
select pg_temp.assert_true((select status='overdue' from public.task_occurrences where id=(select id from ids where name='occ_late')), 'closed window becomes Overdue');
select pg_temp.assert_true((select count(*)=2 from public.reminders where kind='overdue' and occurrence_id=(select id from ids where name='occ_late')), 'assignee and lead reminded');
select pg_temp.assert_true((select bool_and(title not ilike '%example%' and title not ilike '%Sample Way%') from public.reminders), 'reminders carry first name and task only');
select private.sweep(now()+interval '31 minutes');
select private.sweep(now()+interval '62 minutes');
select pg_temp.assert_true((select count(*)=2 from public.reminders where kind='overdue_repeat'), 'overdue repeat sent exactly once');

-- U-11 / NFR-17: occurrences use Pacific wall-clock time across DST.
reset role;
insert into public.care_tasks(id,team_id,patient_id,type,title,priority,window_start,window_minutes,repeat_days)
values ('c0000000-0000-4000-8000-000000000001',(select id from ids where name='led'),(select id from ids where name='patient'),'meal','Breakfast','normal','08:00',60,array[0,1,2,3,4,5,6]::smallint[]);
select private.generate_occurrences('2027-03-13',3,'c0000000-0000-4000-8000-000000000001');
select private.generate_occurrences('2027-11-06',2,'c0000000-0000-4000-8000-000000000001');
select pg_temp.assert_true((select array_agg(to_char(due_start at time zone 'UTC','MM-DD HH24:MI') order by due_start)
  = array['03-13 16:00','03-14 15:00','03-15 15:00','11-06 15:00','11-07 16:00']
  from public.task_occurrences where task_id='c0000000-0000-4000-8000-000000000001'), '08:00 Pacific on both sides of DST');
select pg_temp.assert_true(private.generate_occurrences('2027-03-13',3,'c0000000-0000-4000-8000-000000000001')=0, 'generation is idempotent');

-- UC-39: Led dispatch, suggestion by distance, 2-minute ack timeout, escalation.
set local role authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002'); select public.set_shift((select id from ids where name='led'),true);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003'); select public.set_shift((select id from ids where name='led'),true); select public.update_location(33.70,-117.80);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004'); select public.set_shift((select id from ids where name='led'),true); select public.update_location(33.685,-117.827);
select pg_temp.as_user('a0000000-0000-4000-8000-000000000005');
select pg_temp.assert_true((select count(*)=0 from public.caregiver_locations), 'locations hidden from other teams');
do $$ begin
  perform public.update_location(33.0,-117.0);
  raise exception 'Off-shift location unexpectedly stored';
exception when insufficient_privilege then null; end $$;

select pg_temp.as_user('a0000000-0000-4000-8000-000000000006');
insert into ids select 'alert', (public.raise_alert('d0000000-0000-4000-8000-000000000001',(select id from ids where name='patient'),'fall','On the floor, awake')->>'alert_id')::uuid;
select pg_temp.assert_true((public.raise_alert('d0000000-0000-4000-8000-000000000001',(select id from ids where name='patient'),'fall','')->>'alert_id')::uuid=(select id from ids where name='alert'), 'double tap raises one alert');
select pg_temp.assert_true((select status='raised' and suggested_responder='a0000000-0000-4000-8000-000000000004' from public.emergency_alerts), 'nearest on-shift caregiver suggested; family sees own alert');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000007');
do $$ begin
  perform public.raise_alert(gen_random_uuid(),(select id from ids where name='patient'),'fall','');
  raise exception 'Stranger raised an alert';
exception when insufficient_privilege then null; end $$;

reset role;
select private.sweep(now()+interval '3 minutes');
select pg_temp.assert_true((select status='assigned' and responder_id='a0000000-0000-4000-8000-000000000004' from public.emergency_alerts), 'suggestion auto-assigned after lead timeout');
select private.sweep(now()+interval '6 minutes');
select pg_temp.assert_true((select status='assigned' and responder_id in ('a0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000002') from public.emergency_alerts), 'no ack: next caregiver asked');
select private.sweep(now()+interval '9 minutes');
select private.sweep(now()+interval '12 minutes');
select pg_temp.assert_true((select status='escalated' from public.emergency_alerts), 'nobody left: Escalated');
select pg_temp.assert_true((select count(*)=1 from public.reminders where kind='alert_escalated' and user_id='a0000000-0000-4000-8000-000000000006'), 'raiser told to call 911');

set local role authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000003');
select public.acknowledge_alert((select id from ids where name='alert'));
select pg_temp.assert_true((select status='acknowledged' and eta_minutes is not null and eta_approx from public.emergency_alerts), 'escalated alert can still be accepted; ETA approx');
reset role;
select private.escalate_alert((select id from ids where name='alert'));
select pg_temp.assert_true((select status='acknowledged' and responder_id='a0000000-0000-4000-8000-000000000003' from public.emergency_alerts), 'stale escalation preserves accepted responder');
set local role authenticated;
select public.arrive_alert((select id from ids where name='alert'));
do $$ begin
  perform public.resolve_alert((select id from ids where name='alert'),'no_injury','');
  raise exception 'Resolve without note unexpectedly allowed';
exception when invalid_parameter_value then null; end $$;
select public.resolve_alert((select id from ids where name='alert'),'no_injury','Helped up; no injury seen.');
select pg_temp.assert_true((select status='resolved' from public.emergency_alerts), 'alert resolved');

-- UC-38: direct messages stay between the two people; a resent op stores one message.
select public.send_message('e0000000-0000-4000-8000-000000000001',(select id from ids where name='led'),'Can you cover Rosa at 3?',null,'a0000000-0000-4000-8000-000000000004');
select public.send_message('e0000000-0000-4000-8000-000000000001',(select id from ids where name='led'),'Can you cover Rosa at 3?',null,'a0000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((select count(*)=1 from public.messages), 'resent message stored once');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select pg_temp.assert_true((select count(*)=0 from public.messages), 'lead cannot read others'' direct messages');
select pg_temp.assert_true((select count(*)=0 from public.reminders where user_id<>auth.uid()), 'reminders are private to the recipient');

-- NFR-02: ending the shift deletes the stored location.
select pg_temp.as_user('a0000000-0000-4000-8000-000000000004');
select public.set_shift((select id from ids where name='led'),false);
select pg_temp.assert_true((select count(*)=0 from public.caregiver_locations where user_id='a0000000-0000-4000-8000-000000000004'), 'location deleted at end of shift');

-- The account-review decision takes effect for existing team members immediately.
reset role;
insert into public.caregiver_applications(id,email,full_name,city,license_type,license_number,license_expires,experience_years,hourly_rate,travel_radius,bio)
values ('f0000000-0000-4000-8000-000000000001','lead@example.invalid','Lee Lead','Irvine','RN','TEST-123','2099-01-01',5,65,20,'Fictional caregiver application.');
insert into ids values ('lead_alert',gen_random_uuid());
insert into public.emergency_alerts(id,team_id,patient_id,raised_by,kind,client_op_id)
values ((select id from ids where name='lead_alert'),(select id from ids where name='led'),(select id from ids where name='patient'),'a0000000-0000-4000-8000-000000000002','fall',gen_random_uuid());
set local role authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select public.review_application('f0000000-0000-4000-8000-000000000001','approved','Approved for test');
select public.review_application('f0000000-0000-4000-8000-000000000001','suspended','Suspended for test');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select pg_temp.assert_true((select count(*)=0 from public.get_my_teams()), 'suspended caregiver has no active teams');
select pg_temp.assert_true((select count(*)=0 from public.patients), 'suspension immediately revokes patient reads');
do $$ begin
  perform public.update_team((select id from ids where name='led'),'No access','led',120);
  raise exception 'Suspended lead unexpectedly changed a team';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.update_location(33.0,-117.0);
  raise exception 'Suspended caregiver unexpectedly sent a location';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform public.cancel_alert((select id from ids where name='lead_alert'),'Unavailable for this drill');
  raise exception 'Suspended caregiver unexpectedly cancelled a team alert';
exception when insufficient_privilege then null; end $$;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000006');
insert into ids select 'family_live_alert', (public.raise_alert(gen_random_uuid(),(select id from ids where name='patient'),'fall','Fictional drill')->>'alert_id')::uuid;
select pg_temp.assert_true((select status='assigned' and lead_deadline is null from public.emergency_alerts where id=(select id from ids where name='family_live_alert')), 'dispatch skips suspended on-shift lead');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000001');
select public.review_application('f0000000-0000-4000-8000-000000000001','approved','Reapproved for test');
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select pg_temp.assert_true((select count(*)=1 from public.get_my_teams()), 'reapproval restores existing team access');

-- A team invite cannot bypass a recorded denial, including one before signup.
select pg_temp.assert_true(public.invite_team_member((select id from ids where name='led'),'denied@example.invalid')='invited', 'team invite initially pending');
reset role;
insert into public.caregiver_applications(email,full_name,city,license_type,license_number,license_expires,experience_years,hourly_rate,travel_radius,bio,status)
values ('denied@example.invalid','Denied Example','Irvine','RN','TEST-456','2099-01-01',5,65,20,'Fictional caregiver application.','rejected');
set local role authenticated;
select pg_temp.assert_true(not public.can_send_team_invite((select id from ids where name='led'),'denied@example.invalid'), 'team cannot send invite after decision');
reset role;
insert into auth.users(id,email) values ('a0000000-0000-4000-8000-000000000009','denied@example.invalid');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000009');
select pg_temp.assert_true((select approval='rejected' from public.get_my_access()), 'signup retains the prior review decision');
select pg_temp.assert_true((select count(*)=0 from public.get_my_teams()), 'denied signup cannot join from existing invitation');

-- Whole-day assignment includes an open visit continuing across midnight.
reset role;
insert into ids values ('overnight',gen_random_uuid());
insert into public.task_occurrences(id,task_id,team_id,patient_id,due_start,due_end,status)
values ((select id from ids where name='overnight'),(select id from ids where name='task'),(select id from ids where name='led'),(select id from ids where name='patient'),'2030-01-01 23:30-08','2030-01-02 01:30-08','scheduled');
set local role authenticated;
select pg_temp.as_user('a0000000-0000-4000-8000-000000000002');
select public.assign_patient_day((select id from ids where name='patient'),'2030-01-02','a0000000-0000-4000-8000-000000000004');
select pg_temp.assert_true((select assigned_to='a0000000-0000-4000-8000-000000000004' from public.task_occurrences where id=(select id from ids where name='overnight')), 'whole-day assignment includes overnight window');

reset role;
select 'All Care Rounds assertions passed; fixture changes rolled back.' as result;
rollback;
