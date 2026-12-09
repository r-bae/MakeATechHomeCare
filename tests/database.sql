-- Run on a disposable database or inside this rollback-only transaction.
begin;
create function pg_temp.assert_true(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'ASSERTION FAILED: %', label; end if; end $$;

insert into auth.users(id,email,raw_user_meta_data) values
('11111111-1111-4111-8111-111111111111','client-one@example.invalid','{"full_name":"First Client","role":"admin"}'),
('22222222-2222-4222-8222-222222222222','client-two@example.invalid','{"full_name":"Second Client"}'),
('33333333-3333-4333-8333-333333333333','applicant@example.invalid','{"full_name":"Applicant"}'),
('44444444-4444-4444-8444-444444444444','reviewer@example.invalid','{"full_name":"Reviewer"}');
insert into private.account_roles(user_id,role) values ('44444444-4444-4444-8444-444444444444','admin') on conflict(user_id) do update set role='admin';
insert into public.caregiver_applications(id,email,full_name,city,license_type,license_number,license_expires,experience_years,hourly_rate,travel_radius,bio)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','applicant@example.invalid','Applicant','Irvine','RN','TEST-123','2099-01-01',5,85,20,'Fictional test application only.');

set local role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
select pg_temp.assert_true((select role='client' from public.get_my_access()), 'metadata cannot create admin');
select pg_temp.assert_true((select count(*)=1 from public.profiles), 'client cannot read other profiles');
select pg_temp.assert_true((select count(*)=0 from public.caregiver_applications), 'client cannot read applications');
select pg_temp.assert_true((select count(*)=0 from public.caregiver_workspaces), 'client cannot read caregiver data');
do $$ begin
  perform public.review_application('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approved','Forged approval');
  raise exception 'Self approval unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.profiles set id='22222222-2222-4222-8222-222222222222' where id=auth.uid();
  raise exception 'Owner reassignment unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;

select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
-- S-03: whitespace cannot count as a reason, and failed reviews leave no audit row.
do $$
declare blank_note text;
begin
  foreach blank_note in array array['', '   ', repeat(chr(10), 3), E' \t\r\n ', repeat(chr(160), 3)] loop
    begin
      perform public.review_application('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','rejected',blank_note);
      raise exception 'A blank review reason unexpectedly succeeded: %', to_json(blank_note);
    exception when invalid_parameter_value then null;
    end;
  end loop;
end $$;
select pg_temp.assert_true((select status='pending' from public.caregiver_applications where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'invalid rejection leaves the application pending');
select pg_temp.assert_true((select count(*)=0 from public.application_reviews), 'invalid rejection creates no audit row');
select public.review_application('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approved',E'\n\tVerified for this automated test. \r\n');
select pg_temp.assert_true((select decision='approved' and note='Verified for this automated test.' and reviewer_id=auth.uid() and created_at is not null from public.application_reviews where application_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'review audit records the normalized note, reviewer, and date');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert_true((select role='caregiver' and approval='approved' from public.get_my_access()), 'approved caregiver can enter');
select pg_temp.assert_true((select count(*)=1 from public.caregiver_workspaces), 'approved caregiver sees own workspace');
select pg_temp.assert_true((select count(*)=1 from public.caregiver_applications), 'caregiver sees own application');
do $$ begin
  perform public.review_application('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','approved','Self review');
  raise exception 'Caregiver review unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',true);
select public.review_application('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','suspended','Revoked for test.');
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',true);
select pg_temp.assert_true((select count(*)=0 from public.caregiver_workspaces), 'revocation blocks existing identity immediately');

reset role;
-- Approval before account creation assigns access only to the matching email.
insert into public.caregiver_applications(id,email,full_name,city,license_type,license_number,license_expires,experience_years,hourly_rate,travel_radius,bio,status)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','invitee@example.invalid','Invited Caregiver','Irvine','RN','TEST-456','2099-01-01',5,85,20,'Fictional invited application only.','approved');
insert into auth.users(id,email,raw_user_meta_data) values ('55555555-5555-4555-8555-555555555555','invitee@example.invalid','{}');
set local role authenticated;
select set_config('request.jwt.claim.sub','55555555-5555-4555-8555-555555555555',true);
select pg_temp.assert_true((select role='caregiver' and approval='approved' from public.get_my_access()),'approved invitation creates caregiver role');
select pg_temp.assert_true((select count(*)=1 from public.caregiver_workspaces),'caregiver cannot read another workspace');
do $$ begin
  update private.account_roles set role='admin' where user_id=auth.uid();
  raise exception 'Direct role escalation unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.caregiver_applications set status='approved';
  raise exception 'Direct approval unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
reset role;
set local role anon;
do $$ begin
  perform * from public.profiles;
  raise exception 'Anonymous profile access unexpectedly succeeded';
exception when insufficient_privilege then null; end $$;
reset role;
rollback;
select 'All database authorization assertions passed; fixture changes rolled back.' as result;
